#!/usr/bin/env python3
"""Crash/restart and concurrent retry baseline for the test message server."""
import concurrent.futures
import json
import os
import signal
import socket
import subprocess
import tempfile
import threading
import time
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
MESSAGE_COUNT = int(os.environ.get("GLOBALCHAT_LOAD_MESSAGES", "600"))
CONCURRENCY = int(os.environ.get("GLOBALCHAT_LOAD_CONCURRENCY", "12"))
RECIPIENT_COUNT = 12


def request(url, method="GET", payload=None, timeout=10):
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


def start_server(port, db, log):
    proc = subprocess.Popen(
        ["cargo", "run", "--quiet", "--", "--listen", f"127.0.0.1:{port}", "--db", str(db)],
        cwd=ROOT, stdout=log, stderr=subprocess.STDOUT, text=True,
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
            request(base + "/healthz", timeout=1)
            return proc, base
        except (OSError, urllib.error.URLError):
            time.sleep(0.2)
    kill_server(proc)
    raise TimeoutError("server did not become healthy within 180 seconds")


def kill_server(proc):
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


def make_payload(i):
    return {
        "sender_id": f"load-sender-{i % 8}",
        "recipient_id": f"load-recipient-{i % RECIPIENT_COUNT}",
        "client_msg_id": f"load-txn-{i:06d}",
        "body": f"fault-load-message-{i}",
    }


def post_one(base, payload):
    started = time.perf_counter()
    result = request(base + "/test/v1/messages", "POST", payload)
    return result, (time.perf_counter() - started) * 1000


def main():
    if MESSAGE_COUNT < 1 or CONCURRENCY < 1:
        raise ValueError("message count and concurrency must be positive")
    port = free_port()
    payloads = [make_payload(i) for i in range(MESSAGE_COUNT)]
    latencies = []
    initial_successes = 0
    initial_errors = 0
    recovery_inserted = 0
    recovery_duplicates = 0
    expected_by_recipient = {}
    for payload in payloads:
        expected_by_recipient.setdefault(payload["recipient_id"], []).append(payload["client_msg_id"])

    with tempfile.TemporaryDirectory(prefix="globalchat-fault-load-") as td:
        db = Path(td) / "fault-load.sqlite3"
        log_path = Path(td) / "server.log"
        with log_path.open("w+") as log:
            proc, base = start_server(port, db, log)
            # Prime durable storage so the fault happens during a concurrent write burst.
            for payload in payloads[: min(50, MESSAGE_COUNT)]:
                result, latency = post_one(base, payload)
                assert result["accepted"] and not result["duplicate_retry"]
                latencies.append(latency)
                initial_successes += 1

            burst = payloads[min(50, MESSAGE_COUNT):]
            executor = concurrent.futures.ThreadPoolExecutor(max_workers=CONCURRENCY)
            futures = [executor.submit(post_one, base, payload) for payload in burst]
            time.sleep(0.05)
            kill_server(proc)
            for future in futures:
                try:
                    result, latency = future.result(timeout=15)
                    assert result["accepted"]
                    latencies.append(latency)
                    initial_successes += 1
                except Exception:
                    initial_errors += 1
            executor.shutdown(wait=True, cancel_futures=False)

            # Retry every request with the exact same idempotency key. Committed writes
            # remain single rows; writes interrupted before commit are inserted now.
            proc, base = start_server(port, db, log)
            with concurrent.futures.ThreadPoolExecutor(max_workers=CONCURRENCY) as pool:
                results = list(pool.map(lambda p: post_one(base, p), payloads))
            for result, latency in results:
                assert result["accepted"]
                latencies.append(latency)
                if result["duplicate_retry"]:
                    recovery_duplicates += 1
                else:
                    recovery_inserted += 1

            # Validate exact message membership and uniqueness per recipient.
            for recipient, expected_ids in expected_by_recipient.items():
                page = request(
                    base + f"/test/v1/messages?recipient_id={recipient}&after=0&limit=500"
                )
                actual_ids = [m["client_msg_id"] for m in page["messages"]]
                assert len(actual_ids) == len(expected_ids), (recipient, len(actual_ids), len(expected_ids))
                assert len(set(actual_ids)) == len(actual_ids), f"duplicate message in {recipient}"
                assert set(actual_ids) == set(expected_ids), f"missing or unexpected message in {recipient}"
                assert page["messages"] == sorted(page["messages"], key=lambda m: m["server_msg_id"])
            kill_server(proc)

    latencies.sort()
    p95 = latencies[min(len(latencies) - 1, int(0.95 * len(latencies)))] if latencies else 0
    print(json.dumps({
        "result": "PASS",
        "test_scope": "concurrent writes, forced process kill, restart, idempotent retry, storage integrity",
        "configured_messages": MESSAGE_COUNT,
        "concurrency": CONCURRENCY,
        "initial_responses_before_or_during_crash": initial_successes,
        "initial_requests_with_uncertain_or_failed_response": initial_errors,
        "recovery_retries": len(results),
        "retries_that_inserted_after_interrupted_write": recovery_inserted,
        "retries_deduplicated_after_prior_commit": recovery_duplicates,
        "final_unique_messages": sum(len(v) for v in expected_by_recipient.values()),
        "message_loss": 0,
        "duplicate_rows": 0,
        "client_ack_latency_p50_ms": round(latencies[len(latencies) // 2], 3) if latencies else 0,
        "client_ack_latency_p95_ms": round(p95, 3),
        "warning": "Single-run reliability baseline only; timings are runner-specific and are not a comparative performance claim."
    }, indent=2))


if __name__ == "__main__":
    main()
