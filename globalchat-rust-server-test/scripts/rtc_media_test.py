#!/usr/bin/env python3
"""Verify that two WebRTC peers exchange decoded media via the Rust call API."""

import asyncio
import json
import time

from aioice import TransportPolicy
from aiortc import AudioStreamTrack, RTCConfiguration, RTCPeerConnection
from aiortc import RTCBundlePolicy, RTCSessionDescription, VideoStreamTrack

from account_smoke_test import account_server, http_client


async def receive_frames(track, frame_count, started_at):
    timestamps = []
    arrival_times = []
    dimensions = {}
    for _ in range(frame_count):
        frame = await track.recv()
        arrival_times.append(time.monotonic())
        assert frame.pts is not None, track.kind
        timestamps.append(frame.pts)
        if track.kind == "audio":
            assert frame.samples > 0 and frame.sample_rate > 0
            dimensions = {"sample_rate": frame.sample_rate, "samples_per_frame": frame.samples}
        else:
            assert (frame.width, frame.height) == (640, 480)
            dimensions = {"width": frame.width, "height": frame.height}
    assert all(a < b for a, b in zip(timestamps, timestamps[1:])), timestamps
    return {
        "decoded_frames": len(timestamps),
        "offer_to_first_frame_ms": round((arrival_times[0] - started_at) * 1000, 1),
        "max_frame_gap_ms": round(max(b - a for a, b in zip(arrival_times, arrival_times[1:])) * 1000, 1),
        **dimensions,
    }


async def exchange_media(call, caller_token, callee_token, media, *,
                         scenario="direct", ice_servers=None, frame_counts=None):
    relay_only = ice_servers is not None
    frame_counts = frame_counts or {"audio": 6, "video": 6}
    ringing = call("/api/v1/calls", token=caller_token, body={
        "callee": "bob", "media": media, "request_id": f"rtc-media-{scenario}-{media}",
    })
    assert ringing["state"] == "ringing", ringing
    path = f"/api/v1/calls/{ringing['id']}"
    accepted = call(f"{path}/actions", token=callee_token, body={"action": "accept"})
    assert accepted["state"] == "accepted", accepted

    signal_path = f"{path}/signals"

    def exchange_sdp(kind, sdp, sender_token, receiver_token):
        candidates = [line.split()[7] for line in sdp.splitlines() if line.startswith("a=candidate:")]
        expected_type = "relay" if relay_only else "host"
        assert candidates and set(candidates) == {expected_type}, (kind, candidates)
        call(signal_path, token=sender_token, body={
            "kind": kind, "request_id": kind, "payload": {"sdp": sdp},
        })
        signals = call(f"{signal_path}?after=0", token=receiver_token)["signals"]
        assert [entry["kind"] for entry in signals] == [kind], signals
        return RTCSessionDescription(sdp=signals[0]["payload"]["sdp"], type=kind)

    tracks = {"audio": AudioStreamTrack}
    if media == "video":
        tracks["video"] = VideoStreamTrack
    peers = {}
    received = {}
    frame_tasks = []
    ice_connections = {}

    def attach_peer(name):
        servers = [ice_servers[name]] if relay_only else []
        peer = RTCPeerConnection(RTCConfiguration(iceServers=servers, bundlePolicy=RTCBundlePolicy.MAX_BUNDLE))
        peers[name] = peer
        received[name] = {}

        @peer.on("track")
        def on_track(track):
            assert track.kind not in received[name], (name, track.kind)
            received[name][track.kind] = track

        for factory in tracks.values():
            peer.addTrack(factory())
        # aiortc has no public relay-only switch or selected-candidate report.
        # The test pins aiortc and aioice to keep this adapter reproducible.
        connections = {}
        for transceiver in peer.getTransceivers():
            ice = transceiver.sender.transport.transport
            connection = ice.iceGatherer._connection
            if relay_only:
                connection._transport_policy = TransportPolicy.RELAY
                connection._use_ipv4 = False
                connection._use_ipv6 = False
            connections[transceiver.kind] = connection
        ice_connections[name] = connections
        return peer

    try:
        caller = attach_peer("caller")
        callee = attach_peer("callee")
        started_at = time.monotonic()
        await caller.setLocalDescription(await caller.createOffer())
        offer = exchange_sdp("offer", caller.localDescription.sdp, caller_token, callee_token)
        await callee.setRemoteDescription(offer)
        await callee.setLocalDescription(await callee.createAnswer())
        answer = exchange_sdp("answer", callee.localDescription.sdp, callee_token, caller_token)
        await caller.setRemoteDescription(answer)

        receivers = []
        for name, incoming in received.items():
            assert incoming.keys() == tracks.keys(), (name, list(incoming), list(tracks))
            for kind, track in incoming.items():
                receivers.append((name, kind))
                frame_tasks.append(asyncio.create_task(
                    receive_frames(track, frame_counts[kind], started_at), name=f"{name}-{kind}",
                ))
        try:
            results = await asyncio.wait_for(asyncio.gather(*frame_tasks), timeout=20)
        except TimeoutError as error:
            states = {name: peer.iceConnectionState for name, peer in peers.items()}
            raise AssertionError(f"{media} media timed out, ICE states: {states}") from error

        report = {"caller": {}, "callee": {}}
        for (name, kind), result in zip(receivers, results):
            report[name][kind] = result
        outbound = {}
        for name, peer in peers.items():
            outbound[name] = {
                item.kind: item for item in (await peer.getStats()).values()
                if item.type == "outbound-rtp"
            }

        for name, peer in peers.items():
            assert peer.connectionState == "connected", (name, peer.connectionState)
            pair = ice_connections[name]["audio"]._nominated[1]
            candidate_types = [pair.local_candidate.type, pair.remote_candidate.type]
            expected_type = "relay" if relay_only else "host"
            assert candidate_types == [expected_type, expected_type], (name, candidate_types)
            report[name]["selected_ice"] = candidate_types
            remote_name = "callee" if name == "caller" else "caller"
            for transceiver in peer.getTransceivers():
                kind = transceiver.kind
                sent = outbound[name][kind].packetsSent
                remote_ssrc = outbound[remote_name][kind].ssrc
                # aiortc 1.14 shares one public inbound stats ID between primary
                # and RTX SSRCs. Read the primary stream so RTX cannot overwrite it.
                stream = transceiver.receiver._RTCRtpReceiver__remote_streams[remote_ssrc]
                assert min(sent, stream.packets_received) >= frame_counts[kind], (name, kind)
                report[name][kind].update(
                    packets_sent=sent, packets_received=stream.packets_received,
                    packets_lost=stream.packets_lost,
                )

        ended = call(f"{path}/actions", token=caller_token, body={"action": "hangup"})
        assert ended["state"] == "ended", ended
        call(f"{signal_path}?after=0", token=callee_token, status=409)
        print(f"PASS: WebRTC {scenario} {media} {json.dumps(report, sort_keys=True)}", flush=True)
        return report
    finally:
        for task in frame_tasks:
            task.cancel()
        await asyncio.gather(*frame_tasks, return_exceptions=True)
        await asyncio.gather(*(peer.close() for peer in peers.values()))


def test_accounts(base):
    call = http_client(base)
    tokens = []
    for username in ("alice", "bob"):
        credentials = {"username": username, "password": "Functional-test-password"}
        call("/api/v1/register", body=credentials, status=201)
        tokens.append(call("/api/v1/login", body=credentials)["access_token"])
    return call, tokens


async def run(base):
    call, tokens = test_accounts(base)
    for media in ("voice", "video"):
        await exchange_media(call, *tokens, media)


if __name__ == "__main__":
    with account_server() as (base, _):
        asyncio.run(run(base))
