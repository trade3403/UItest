#!/usr/bin/env python3
"""Exercise per-device paging, ACK, late arrivals, and cursor recovery over HTTP."""
import json
import os
import signal
import socket
import subprocess
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def request(url, method="GET", payload=None, timeout=4):
    data = None if payload is None else json.dumps(payload).encode()
    req = urllib.request.Request(url, data=data, method=method)
    if data is not None:
        req.add_header("content-type", "application/json")
    with urllib.request.urlopen(req, timeout=timeout) as response:
        return json.loads(response.read())


def free_port():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


def stop_server(proc):
    if proc.poll() is not None:
        return
    if os.name == "nt":
        proc.kill()
    else:
        try:
            os.killpg(proc.pid, signal.SIGKILL)
        except ProcessLookupError:
            pass
    proc.wait(timeout=10)


def start_server(port, db, log):
    proc = subprocess.Popen(
        ["cargo", "run", "--quiet", "--", "--listen", f"127.0.0.1:{port}", "--db", str(db)],
        cwd=ROOT, stdout=log, stderr=subprocess.STDOUT, text=True,
        start_new_session=(os.name != "nt"),
    )
    base = f"http://127.0.0.1:{port}"
    deadline = time.monotonic() + 180
    while time.monotonic() < deadline:
        if proc.poll() is not None:
            log.flush()
            log.seek(0)
            raise RuntimeError(f"server exited ({proc.returncode})\n{log.read()}")
        try:
            request(base + "/healthz", timeout=1)
            return proc, base
        except (OSError, urllib.error.URLError):
            time.sleep(0.2)
    stop_server(proc)
    raise TimeoutError("server did not become healthy within 180 seconds")


def post_message(base, recipient, key):
    result = request(base + "/test/v1/messages", "POST", {
        "sender_id": "multi-device-sender",
        "recipient_id": recipient,
        "client_msg_id": key,
        "body": f"body-{key}",
    })
    assert result["accepted"] and not result["duplicate_retry"]
    return result["server_msg_id"]


def sync(base, recipient, device, limit):
    query = urllib.parse.urlencode({"recipient_id": recipient, "device_id": device, "limit": limit})
    return request(base + "/test/v1/sync?" + query)


def ack(base, recipient, device, message_id):
    return request(base + "/test/v1/acks", "POST", {
        "recipient_id": recipient,
        "device_id": device,
        "server_msg_id": message_id,
    })


def expect_conflict(base, recipient, device, message_id):
    try:
        ack(base, recipient, device, message_id)
    except urllib.error.HTTPError as error:
        assert error.code == 409, f"expected HTTP 409, got {error.code}"
        return
    raise AssertionError(f"ACK for undelivered message {message_id} was accepted")


def page_ids(page):
    return [item["server_msg_id"] for item in page["messages"]]


def main():
    port = free_port()
    recipient = "multi-device-recipient"
    device_a, device_b = "phone-a", "desktop-b"
    expected = []
    delivered_a = []
    delivered_b = []
    duplicate_b = []

    with tempfile.TemporaryDirectory(prefix="globalchat-multi-device-") as td:
        db = Path(td) / "multi-device.sqlite3"
        log_path = Path(td) / "server.log"
        with log_path.open("w+") as log:
            proc, base = start_server(port, db, log)
            try:
                # Interleave another recipient to exercise globally sparse IDs.
                for i in range(9):
                    expected.append(post_message(base, recipient, f"initial-{i}"))
                    if i % 2 == 0:
                        post_message(base, "unrelated-recipient", f"gap-{i}")

                first_a = sync(base, recipient, device_a, 3)
                first_b = sync(base, recipient, device_b, 4)
                assert page_ids(first_a) == expected[:3]
                assert page_ids(first_b) == expected[:4]
                delivered_a.extend(page_ids(first_a))
                delivered_b.extend(page_ids(first_b))

                ack_a = ack(base, recipient, device_a, expected[2])
                assert ack_a["ack_cursor"] == expected[2] and not ack_a["duplicate_ack"]
                duplicate = ack(base, recipient, device_a, expected[2])
                assert duplicate["ack_cursor"] == expected[2] and duplicate["duplicate_ack"]
                late_lower_ack = ack(base, recipient, device_a, expected[1])
                assert late_lower_ack["ack_cursor"] == expected[2] and late_lower_ack["duplicate_ack"]

                ack_b = ack(base, recipient, device_b, expected[3])
                assert ack_b["ack_cursor"] == expected[3]

                # A new message arrives while both devices are paging the backlog.
                expected.append(post_message(base, recipient, "arrived-mid-pagination"))
                second_a = sync(base, recipient, device_a, 3)
                second_b = sync(base, recipient, device_b, 4)
                assert page_ids(second_a) == expected[3:6]
                assert page_ids(second_b) == expected[4:8]
                delivered_a.extend(page_ids(second_a))
                delivered_b.extend(page_ids(second_b))

                # This message is newer than B's last returned page and must not be ACKable yet.
                not_yet_delivered = post_message(base, recipient, "arrived-after-b-page")
                expected.append(not_yet_delivered)
                expect_conflict(base, recipient, device_b, not_yet_delivered)

                ack_a_second = ack(base, recipient, device_a, expected[5])
                assert ack_a_second["ack_cursor"] == expected[5]
                # Simulate a process crash after A's ACK commits but before B's page ACK.
                stop_server(proc)
                proc, base = start_server(port, db, log)

                # A resumes after its durable cursor; B replays its unacked page.
                a_cursor = sync(base, recipient, device_a, 3)
                b_replay = sync(base, recipient, device_b, 4)
                assert a_cursor["ack_cursor"] == expected[5]
                assert page_ids(a_cursor) == expected[6:9]
                assert page_ids(b_replay) == expected[4:8]
                delivered_a.extend(page_ids(a_cursor))
                duplicate_b.extend(page_ids(b_replay))
                delivered_b.extend(page_ids(b_replay))

                ack_a_third = ack(base, recipient, device_a, expected[8])
                assert ack_a_third["ack_cursor"] == expected[8]
                ack_b_second = ack(base, recipient, device_b, expected[7])
                assert ack_b_second["ack_cursor"] == expected[7]

                a_final = sync(base, recipient, device_a, 3)
                b_final = sync(base, recipient, device_b, 4)
                assert page_ids(a_final) == expected[9:]
                assert page_ids(b_final) == expected[8:]
                delivered_a.extend(page_ids(a_final))
                delivered_b.extend(page_ids(b_final))
                assert ack(base, recipient, device_a, expected[-1])["ack_cursor"] == expected[-1]
                assert ack(base, recipient, device_b, expected[-1])["ack_cursor"] == expected[-1]

                # A fully caught-up device should have no more messages; the other recipient's
                # IDs must never appear in either device's queue.
                assert page_ids(sync(base, recipient, device_a, 3)) == []
                assert page_ids(sync(base, recipient, device_b, 3)) == []
                assert delivered_a == expected
                assert set(delivered_b) == set(expected)
                assert len(delivered_a) == len(set(delivered_a))
                assert len(delivered_b) - len(set(delivered_b)) == len(duplicate_b)
                assert set(duplicate_b) == set(expected[4:8])
            finally:
                stop_server(proc)

    print(json.dumps({
        "result": "PASS",
        "scenario": "two-device independent paging, late arrival, duplicate and late ACK, undelivered ACK rejection, crash/restart recovery",
        "recipient_messages": len(expected),
        "device_a_unique_deliveries": len(set(delivered_a)),
        "device_b_unique_deliveries": len(set(delivered_b)),
        "device_b_expected_replay_after_crash": len(duplicate_b),
        "message_loss": 0,
        "unexpected_duplicates": 0,
        "checks": [
            "sparse global IDs preserve recipient-scoped delivery watermarks",
            "device cursors advance independently",
            "duplicate and lower late ACKs do not regress the cursor",
            "new arrivals are paginated after the existing cursor",
            "ACK beyond a device's delivered watermark returns HTTP 409",
            "committed cursor survives forced process termination and restart",
            "unacknowledged page replays after restart without losing messages",
        ],
        "scope_note": "Loopback SQLite single-process recovery test; no client integration or production claim.",
    }, indent=2))


if __name__ == "__main__":
    main()
