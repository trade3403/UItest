#!/usr/bin/env python3
"""Exercise relay-only WebRTC with a private TURN fixture and UDP impairment."""

import argparse
import asyncio
from collections import Counter
import json
import os
import secrets

from aiortc import RTCIceServer

from account_smoke_test import account_server
from rtc_media_test import exchange_media, test_accounts


class TurnLink(asyncio.DatagramProtocol):
    """Forward one peer's TURN traffic and impair only RTP in ChannelData."""

    def __init__(self, server, delay_ms, drop_every):
        self.server = server
        self.delay = delay_ms / 1000
        self.drop_every = drop_every
        self.client = None
        self.media = Counter()
        self.dropped = Counter()
        self.delayed = Counter()
        self.pending = set()
        self.unexpected_sources = 0

    def connection_made(self, transport):
        self.transport = transport

    def datagram_received(self, data, address):
        if address == self.server:
            direction, target = "download", self.client
        else:
            if self.client is None:
                self.client = address
            if address != self.client:
                self.unexpected_sources += 1
                return
            direction, target = "upload", self.server

        if target is None:
            return
        # TURN ChannelData carries a four-byte header. The encrypted RTP header
        # remains visible; RTCP and connection-control traffic pass untouched.
        is_rtp = (len(data) >= 16 and data[0] >> 6 == 1 and data[4] >> 6 == 2
                  and not 192 <= data[5] <= 223)
        if is_rtp:
            self.media[direction] += 1
            if self.drop_every and self.media[direction] % self.drop_every == 0:
                self.dropped[direction] += 1
                return
            if self.delay:
                self.delayed[direction] += 1

                def forward():
                    self.pending.discard(handle)
                    self.transport.sendto(data, target)

                handle = asyncio.get_running_loop().call_later(self.delay, forward)
                self.pending.add(handle)
                return
        self.transport.sendto(data, target)

    def close(self):
        for handle in self.pending:
            handle.cancel()
        self.pending.clear()
        self.transport.close()


async def run_profile(call, tokens, server, user, password, name, delay_ms=0, drop_every=0):
    links = {}
    ice_servers = {}
    try:
        for peer in ("caller", "callee"):
            transport, link = await asyncio.get_running_loop().create_datagram_endpoint(
                lambda: TurnLink(server, delay_ms, drop_every), local_addr=("127.0.0.1", 0),
            )
            links[peer] = link
            host, port = transport.get_extra_info("sockname")
            ice_servers[peer] = RTCIceServer(
                urls=f"turn:{host}:{port}?transport=udp", username=user, credential=password,
            )

        await exchange_media(call, *tokens, "video", scenario=name, ice_servers=ice_servers,
                             frame_counts={"audio": 72, "video": 36})
        counters = {}
        for peer, link in links.items():
            assert not link.unexpected_sources, (peer, link.unexpected_sources)
            for direction in ("upload", "download"):
                assert link.media[direction] >= 36, (peer, direction, link.media)
                if drop_every:
                    assert link.dropped[direction] > 0, (peer, direction, link.dropped)
                if delay_ms:
                    assert link.delayed[direction] > 0, (peer, direction, link.delayed)
            counters[peer] = {
                "rtp_datagrams": dict(link.media),
                "dropped_datagrams": dict(link.dropped),
                "delayed_datagrams": dict(link.delayed),
            }
        print(f"PASS: TURN links {name} {json.dumps(counters, sort_keys=True)}", flush=True)
    finally:
        for link in links.values():
            link.close()


async def run(base, turn_binary):
    call, tokens = test_accounts(base)
    user, password = "globalchat-ci", secrets.token_hex(16)
    proc = await asyncio.create_subprocess_exec(
        turn_binary, stdout=asyncio.subprocess.PIPE,
        env={**os.environ, "GLOBALCHAT_TURN_USER": user, "GLOBALCHAT_TURN_PASSWORD": password},
    )
    try:
        endpoint = (await asyncio.wait_for(proc.stdout.readline(), timeout=5)).decode().strip()
        host, _, port = endpoint.rpartition(":")
        assert host == "127.0.0.1" and port.isdecimal(), f"Invalid TURN endpoint: {endpoint!r}"
        server = (host, int(port))
        await run_profile(call, tokens, server, user, password, "turn")
        await run_profile(call, tokens, server, user, password, "turn-impaired",
                          delay_ms=80, drop_every=20)
    finally:
        if proc.returncode is None:
            proc.terminate()
            try:
                await asyncio.wait_for(proc.wait(), timeout=5)
            except TimeoutError:
                proc.kill()
                await proc.wait()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--turn-binary", required=True)
    args = parser.parse_args()
    with account_server() as (base, _):
        asyncio.run(run(base, args.turn_binary))
