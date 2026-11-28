#!/usr/bin/env python3
"""Build, launch, and test durable per-device offline sync over HTTP."""
import json
import os
import signal
import socket
import subprocess
import tempfile
import time
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def request(url, method="GET", payload=None):
    data = None if payload is None else json.dumps(payload).encode()
    req = urllib.request.Request(url, data=data, method=method)
    if data is not None:
        req.add_header("content-type", "application/json")
    with urllib.request.urlopen(req, timeout=2) as response:
        return json.loads(response.read())


def free_port():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


def start_server(port, db, log):
    proc = subprocess.Popen(
        ["cargo", "run", "--quiet", "--", "--listen", f"127.0.0.1:{port}", "--db", str(db)],
        cwd=ROOT,
        stdout=log,
        stderr=subprocess.STDOUT,
        text=True,
        start_new_session=(os.name != "nt"),
    )
    base = f"http://127.0.0.1:{port}"
    deadline = time.time() + 180
    while time.time() < deadline:
        if proc.poll() is not None:
            log.flush()
            log.seek(0)
            raise RuntimeError(f"server exited ({proc.returncode})\n{log.read()}")
        try:
            health = request(base + "/healthz")
            return proc, base, health
        except (OSError, urllib.error.URLError):
            time.sleep(0.25)
    stop_server(proc)
    raise TimeoutError("server did not become healthy within 180 seconds")


def stop_server(proc):
    if proc.poll() is not None:
        return
    if os.name == "nt":
        proc.terminate()
    else:
        try:
            os.killpg(proc.pid, signal.SIGTERM)
        except ProcessLookupError:
            pass
    try:
        proc.wait(timeout=10)
    except subprocess.TimeoutExpired:
        if os.name == "nt":
            proc.kill()
        else:
            try:
                os.killpg(proc.pid, signal.SIGKILL)
            except ProcessLookupError:
                pass
        proc.wait()


def expect_http_error(url, payload, code, method="POST"):
    try:
        request(url, method, payload)
    except urllib.error.HTTPError as error:
        assert error.code == code, f"expected HTTP {code}, got {error.code}"
        return
    raise AssertionError(f"expected HTTP {code}")


def main():
    port = free_port()
    base = f"http://127.0.0.1:{port}"
    with tempfile.TemporaryDirectory(prefix="globalchat-server-smoke-") as td:
        db = Path(td) / "smoke.sqlite3"
        log_path = Path(td) / "server.log"
        with log_path.open("w+") as log:
            proc, base, health = start_server(port, db, log)
            try:
                assert health["status"] == "ok"
                assert health["client_integrated"] is False
                assert health["client_integration_status"] == "not_connected"
                assert health["protocol_stable"] is False

                message = {"sender_id": "alice-test", "recipient_id": "bob-test",
                           "client_msg_id": "smoke-1", "body": "local test message"}
                first = request(base + "/test/v1/messages", "POST", message)
                retry = request(base + "/test/v1/messages", "POST", message)
                assert first["accepted"] and not first["duplicate_retry"]
                assert retry["accepted"] and retry["duplicate_retry"]
                assert first["server_msg_id"] == retry["server_msg_id"]
                expect_http_error(
                    base + "/test/v1/messages",
                    dict(message, body="different payload with same id"),
                    409,
                )

                sync_url = base + "/test/v1/sync?recipient_id=bob-test&device_id=device-a&limit=10"
                first_sync = request(sync_url)
                replay = request(sync_url)
                message_id = first["server_msg_id"]
                assert first_sync["ack_cursor"] == 0
                assert first_sync["messages"][0]["server_msg_id"] == message_id
                assert replay["messages"][0]["server_msg_id"] == message_id

                ack_url = base + "/test/v1/acks"
                ack = {"recipient_id": "bob-test", "device_id": "device-a", "server_msg_id": message_id}
                ack_result = request(ack_url, "POST", ack)
                duplicate_ack = request(ack_url, "POST", ack)
                assert ack_result["ack_cursor"] == message_id
                assert ack_result["duplicate_ack"] is False
                assert duplicate_ack["duplicate_ack"] is True
                assert request(sync_url)["messages"] == []

                device_b_url = base + "/test/v1/sync?recipient_id=bob-test&device_id=device-b&limit=10"
                device_b_sync = request(device_b_url)
                assert device_b_sync["ack_cursor"] == 0
                assert len(device_b_sync["messages"]) == 1
                expect_http_error(ack_url, {
                    "recipient_id": "bob-test", "device_id": "device-never-synced",
                    "server_msg_id": message_id,
                }, 409)
                adaptive_url = base + "/test/v1/sync?recipient_id=bob-test&device_id=device-adaptive&limit=500&policy=adaptive"
                adaptive_page = request(adaptive_url)
                assert adaptive_page["policy"] == "adaptive"
                assert adaptive_page["batch_limit"] >= 1
                assert len(adaptive_page["messages"]) == 1
                expect_http_error(
                    base + "/test/v1/sync?recipient_id=bob-test&device_id=x&policy=unknown",
                    None,
                    400,
                    method="GET",
                )
            finally:
                stop_server(proc)

            # The device cursor and pending-delivery marker must survive a server restart.
            proc, base, health = start_server(port, db, log)
            try:
                assert request(base + "/test/v1/sync?recipient_id=bob-test&device_id=device-a&limit=10")["messages"] == []
                pending = request(base + "/test/v1/sync?recipient_id=bob-test&device_id=device-b&limit=10")
                assert len(pending["messages"]) == 1
                persisted_ack = request(ack_url, "POST", {
                    "recipient_id": "bob-test", "device_id": "device-b",
                    "server_msg_id": message_id,
                })
                assert persisted_ack["ack_cursor"] == message_id
                assert request(device_b_url)["messages"] == []
            finally:
                stop_server(proc)

    print("PASS: idempotent send; per-device replay until ACK; independent device cursors; undelivered ACK rejected; cursor and delivery survive restart")


if __name__ == "__main__":
    main()
