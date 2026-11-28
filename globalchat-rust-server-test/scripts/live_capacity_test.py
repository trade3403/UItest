#!/usr/bin/env python3
"""Loopback WebSocket capacity baseline using Python's standard library."""

import asyncio
import base64
import hashlib
import json
import math
import os
from pathlib import Path
import random
import struct
import subprocess
import tempfile
import time
import urllib.parse

from multi_device_scale_test import ROOT, free_port, process_stats, request, start_server, stop_server

GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"
DEVICES = int(os.environ.get("GLOBALCHAT_LIVE_DEVICES", "1000"))
IDLE_SECONDS = float(os.environ.get("GLOBALCHAT_LIVE_IDLE_SECONDS", "20"))
WRITES = int(os.environ.get("GLOBALCHAT_LIVE_WRITES", "100"))
DEFAULT_INTERVAL = float(os.environ.get("GLOBALCHAT_LIVE_SEND_INTERVAL", "0.05"))
RATE_STEPS = [
    float(value) for value in os.environ.get("GLOBALCHAT_LIVE_RATES", str(1 / DEFAULT_INTERVAL)).split(",")
]
RECONNECT = int(os.environ.get("GLOBALCHAT_LIVE_RECONNECT", str(min(100, WRITES))))


class Device:
    def __init__(self, reader, writer):
        self.reader = reader
        self.writer = writer
        self.notify = asyncio.Event()
        self.pings = 0
        self.task = asyncio.create_task(self.listen())

    @classmethod
    async def connect(cls, port, index):
        reader, writer = await asyncio.open_connection("127.0.0.1", port)
        try:
            key = base64.b64encode(os.urandom(16)).decode()
            query = urllib.parse.urlencode(fields(index))
            writer.write((
                f"GET /test/v1/live?{query} HTTP/1.1\r\n"
                f"Host: 127.0.0.1:{port}\r\n"
                "Upgrade: websocket\r\nConnection: Upgrade\r\n"
                f"Sec-WebSocket-Key: {key}\r\nSec-WebSocket-Version: 13\r\n\r\n"
            ).encode())
            await writer.drain()
            head = (await reader.readuntil(b"\r\n\r\n")).decode().split("\r\n")
            assert head[0].split()[1] == "101", head
            headers = {name.lower(): value for name, value in
                       (line.split(": ", 1) for line in head[1:] if line)}
            accept = base64.b64encode(hashlib.sha1((key + GUID).encode()).digest()).decode()
            assert headers["sec-websocket-accept"] == accept
            opcode, payload = await cls.read_frame(reader)
            assert opcode == 1 and json.loads(payload) == {"type": "ready"}
            return cls(reader, writer)
        except BaseException:
            writer.close()
            raise

    @staticmethod
    async def read_frame(reader):
        header, length = await reader.readexactly(2)
        assert header & 0xF0 == 0x80 and length < 126
        return header & 15, await reader.readexactly(length)

    async def listen(self):
        while True:
            opcode, payload = await self.read_frame(self.reader)
            if opcode == 9:
                self.pings += 1
                mask = os.urandom(4)
                encoded = bytes(value ^ mask[i % 4] for i, value in enumerate(payload))
                self.writer.write(struct.pack("BB", 0x8A, 0x80 | len(payload)) + mask + encoded)
                await self.writer.drain()
            elif opcode == 1:
                assert json.loads(payload) == {"type": "sync_required"}
                self.notify.set()
            else:
                raise AssertionError(f"unexpected opcode: {opcode}")

    async def close(self):
        self.task.cancel()
        await asyncio.gather(self.task, return_exceptions=True)
        self.writer.close()
        await self.writer.wait_closed()


def fields(index):
    return {"recipient_id": f"live-user-{index}", "device_id": f"sim-{index}"}


def deliver(base, index, sequence):
    response, _ = request(base + "/test/v1/messages", "POST", {
        "sender_id": "live-test-sender",
        "recipient_id": fields(index)["recipient_id"],
        "client_msg_id": f"live-{sequence}",
        "body": f"test message {sequence}",
    })
    assert response["accepted"] and not response["duplicate_retry"]
    return response["server_msg_id"]


def fetch_and_ack(base, index):
    ids = []
    query = urllib.parse.urlencode({**fields(index), "limit": 2})
    while True:
        page, _ = request(base + "/test/v1/sync?" + query)
        page_ids = [message["server_msg_id"] for message in page["messages"]]
        if not page_ids:
            assert not page["has_more"]
            return ids
        assert page_ids == sorted(set(page_ids))
        assert not ids or ids[-1] < page_ids[0]
        ids.extend(page_ids)
        ack, _ = request(base + "/test/v1/acks", "POST", {
            **fields(index), "server_msg_id": ids[-1],
        })
        assert ack["ack_cursor"] == ids[-1] and not ack["duplicate_ack"]
        if not page["has_more"]:
            return ids


async def exercise(port, base, proc):
    devices = {}
    connect_limit = asyncio.Semaphore(100)

    async def connect(index):
        async with connect_limit:
            devices[index] = await asyncio.wait_for(Device.connect(port, index), timeout=15)

    def alive():
        assert len(devices) == DEVICES
        assert all(not device.task.done() for device in devices.values())

    try:
        started = time.monotonic()
        await asyncio.gather(*(connect(index) for index in range(DEVICES)))
        connect_seconds = time.monotonic() - started
        cpu_before, _ = process_stats(proc.pid)
        previous_pings = {index: device.pings for index, device in devices.items()}
        idle_start = time.monotonic()
        while (remaining := IDLE_SECONDS - (time.monotonic() - idle_start)) > 0:
            await asyncio.sleep(min(5, remaining))
            alive()
        ping_counts = [device.pings - previous_pings[index] for index, device in devices.items()]
        heartbeat_devices = sum(count > 0 for count in ping_counts)
        assert heartbeat_devices == DEVICES
        assert min(ping_counts) >= max(1, int(IDLE_SECONDS // 15) - 1)
        print(f"idle: {DEVICES} devices alive after {IDLE_SECONDS:.0f}s", flush=True)
        cpu_after, idle_peak_rss = process_stats(proc.pid)

        # Distribute traffic across devices, with at most one in-flight send per recipient.
        selected = random.Random(17).sample(range(DEVICES), WRITES)

        async def live_message(offset, sequence, index, rate):
            await asyncio.sleep(offset / rate)
            started = time.monotonic()
            sent = await asyncio.to_thread(deliver, base, index, sequence)
            await asyncio.wait_for(devices[index].notify.wait(), timeout=10)
            devices[index].notify.clear()
            received = await asyncio.to_thread(fetch_and_ack, base, index)
            assert received == [sent], (index, sent, received)
            return (time.monotonic() - started) * 1000

        stages = []
        for stage, rate in enumerate(RATE_STEPS):
            workload_started = time.monotonic()
            latencies = sorted(await asyncio.gather(*(
                live_message(offset, stage * WRITES + offset, index, rate)
                for offset, index in enumerate(selected)
            )))
            duration = time.monotonic() - workload_started
            alive()
            assert not any(device.notify.is_set() for device in devices.values())
            stages.append({
                "offered_messages_per_second": rate,
                "verified_messages": len(latencies),
                "elapsed_seconds": round(duration, 3),
                "completed_messages_per_second": round(len(latencies) / duration, 2),
                "send_to_sync_ack_p95_ms": round(latencies[math.ceil(0.95 * len(latencies)) - 1], 3),
                "send_to_sync_ack_p99_ms": round(latencies[math.ceil(0.99 * len(latencies)) - 1], 3),
            })
            print(f"online stage: {rate:g}/s, {len(latencies)} messages verified", flush=True)

        reconnect_indices = random.Random(23).sample(range(DEVICES), RECONNECT)
        await asyncio.gather(*(devices.pop(index).close() for index in reconnect_indices))

        def seed_offline(offset, index):
            sequence = len(RATE_STEPS) * WRITES + offset * 3
            return [deliver(base, index, sequence + message) for message in range(3)]

        offline_ids = await asyncio.gather(*(
            asyncio.to_thread(seed_offline, offset, index)
            for offset, index in enumerate(reconnect_indices)
        ))
        started = time.monotonic()
        await asyncio.gather(*(connect(index) for index in reconnect_indices))
        reconnect_seconds = time.monotonic() - started
        recovered = await asyncio.gather(*(
            asyncio.to_thread(fetch_and_ack, base, index) for index in reconnect_indices
        ))
        reconnect_and_catchup_seconds = time.monotonic() - started
        assert recovered == offline_ids
        empty = await asyncio.gather(*(
            asyncio.to_thread(fetch_and_ack, base, index) for index in reconnect_indices
        ))
        assert all(not page for page in empty)
        alive()
        _, final_peak_rss = process_stats(proc.pid)
        return {
            "result": "PASS",
            "simultaneous_connections": DEVICES,
            "initial_connect_seconds": round(connect_seconds, 3),
            "idle_seconds": IDLE_SECONDS,
            "heartbeat_devices": heartbeat_devices,
            "min_heartbeats_per_device": min(ping_counts),
            "unexpected_disconnects": 0,
            "idle_server_cpu_ms": None if cpu_before is None or cpu_after is None
            else round(cpu_after - cpu_before, 2),
            "server_peak_rss_idle_kib": idle_peak_rss,
            "server_peak_rss_final_kib": final_peak_rss,
            "online_stages": stages,
            "reconnect_and_catchup_seconds": round(reconnect_and_catchup_seconds, 3),
            "verified_offline_messages": sum(len(ids) for ids in recovered),
            "reconnected_devices": len(reconnect_indices),
            "reconnect_seconds": round(reconnect_seconds, 3),
            "verified_missing_messages": 0,
            "verified_duplicate_messages": 0,
        }
    finally:
        await asyncio.gather(*(device.close() for device in devices.values()), return_exceptions=True)


def main():
    if not 1 <= WRITES <= DEVICES or not 1 <= RECONNECT <= DEVICES or IDLE_SECONDS < 16:
        raise ValueError("require 1 <= messages/reconnect <= devices and at least 16s idle")
    if not RATE_STEPS or any(not math.isfinite(rate) or rate <= 0 for rate in RATE_STEPS):
        raise ValueError("all offered rates must be finite and positive")
    subprocess.run(["cargo", "build", "--quiet"], cwd=ROOT, check=True)
    with tempfile.TemporaryDirectory(prefix="globalchat-live-") as directory:
        port = free_port()
        with (Path(directory) / "server.log").open("w+") as log:
            proc, base = start_server(port, Path(directory) / "live.sqlite3", log, 1)
            try:
                print(json.dumps(asyncio.run(exercise(port, base, proc)), indent=2))
            finally:
                stop_server(proc)


if __name__ == "__main__":
    main()
