#!/usr/bin/env python3
"""Measure durable live-message ACK latency while one device drains offline backlog."""
import concurrent.futures
import json
import math
import os
import random
import socket
import statistics
import subprocess
import tempfile
import threading
import time
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OFFLINE_MESSAGES = int(os.environ.get("GLOBALCHAT_CONTENTION_OFFLINE", "3000"))
REALTIME_MESSAGES = int(os.environ.get("GLOBALCHAT_CONTENTION_REALTIME", "400"))
REALTIME_WORKERS = int(os.environ.get("GLOBALCHAT_CONTENTION_WORKERS", "4"))
REPEATS = int(os.environ.get("GLOBALCHAT_CONTENTION_REPEATS", "3"))
POLICIES = [("fixed_100", "fixed", 100), ("adaptive_128", "adaptive", 128), ("adaptive_256", "adaptive", 256)]
RECEIPT_MODES = ["legacy", "watermark"]


def call(url, method="GET", payload=None, timeout=15):
    data = None if payload is None else json.dumps(payload).encode()
    req = urllib.request.Request(url, data=data, method=method)
    if data is not None:
        req.add_header("content-type", "application/json")
    with urllib.request.urlopen(req, timeout=timeout) as response:
        return json.loads(response.read())


def timed_send(base, payload):
    started = time.perf_counter()
    result = call(base + "/test/v1/messages", "POST", payload)
    return result, (time.perf_counter() - started) * 1000


def port_free():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


def process_stats(pid):
    try:
        status = Path(f"/proc/{pid}/status").read_text()
        stat = Path(f"/proc/{pid}/stat").read_text().split()
        fields = {line.split(":", 1)[0]: line.split(":", 1)[1].strip()
                  for line in status.splitlines() if ":" in line}
        ticks = os.sysconf("SC_CLK_TCK")
        cpu_ms = (int(stat[13]) + int(stat[14])) * 1000 / ticks
        peak_kib = int(fields.get("VmHWM", "0 kB").split()[0])
        return cpu_ms, peak_kib
    except (OSError, IndexError, ValueError):
        return None, None


def collect_recipient_ids(base, recipient):
    found = []
    after = 0
    while True:
        page = call(base + f"/test/v1/messages?recipient_id={recipient}&after={after}&limit=500")
        messages = page["messages"]
        found.extend(message["server_msg_id"] for message in messages)
        if len(messages) < 500:
            return found
        after = page["next_after"]


def run_trial(receipt_mode, label, policy, cap, repetition):
    port = port_free()
    with tempfile.TemporaryDirectory(prefix=f"globalchat-contention-{receipt_mode}-{label}-") as td:
        db = Path(td) / "contention.sqlite3"
        log_path = Path(td) / "server.log"
        with log_path.open("w+") as log:
            proc = subprocess.Popen(
                [str(ROOT / "target/debug/globalchat-server-test"), "--listen",
                 f"127.0.0.1:{port}", "--db", str(db),
                 "--receipt-mode", receipt_mode],
                cwd=ROOT, stdout=log, stderr=subprocess.STDOUT, text=True,
                start_new_session=True,
            )
            base = f"http://127.0.0.1:{port}"
            try:
                deadline = time.monotonic() + 30
                while True:
                    if proc.poll() is not None:
                        raise RuntimeError(f"server exited early ({proc.returncode})")
                    try:
                        call(base + "/healthz")
                        break
                    except (OSError, urllib.error.URLError):
                        if time.monotonic() >= deadline:
                            raise TimeoutError("server did not start")
                        time.sleep(0.1)

                offline_recipient = "contention-offline"
                realtime_recipient = "contention-live"
                offline_payloads = [{
                    "sender_id": f"offline-sender-{i % 8}",
                    "recipient_id": offline_recipient,
                    "client_msg_id": f"{label}-r{repetition}-offline-{i:07d}",
                    "body": "offline backfill payload for contention test",
                } for i in range(OFFLINE_MESSAGES)]
                with concurrent.futures.ThreadPoolExecutor(max_workers=16) as pool:
                    offline_results = list(pool.map(
                        lambda p: call(base + "/test/v1/messages", "POST", p), offline_payloads
                    ))
                assert all(x["accepted"] and not x["duplicate_retry"] for x in offline_results)
                offline_expected = {x["server_msg_id"] for x in offline_results}
                offline_sync = (base + f"/test/v1/sync?recipient_id={offline_recipient}"
                                f"&device_id=device-0&limit={cap}&policy={policy}")
                barrier = threading.Barrier(REALTIME_WORKERS + 1)

                def inject(worker):
                    barrier.wait(timeout=30)
                    live_started = time.perf_counter()
                    latencies = []
                    expected = []
                    for j in range((REALTIME_MESSAGES + REALTIME_WORKERS - 1) // REALTIME_WORKERS):
                        index = worker + j * REALTIME_WORKERS
                        if index >= REALTIME_MESSAGES:
                            break
                        payload = {
                            "sender_id": f"live-sender-{worker}",
                            "recipient_id": realtime_recipient,
                            "client_msg_id": f"{label}-r{repetition}-live-{index:07d}",
                            "body": "live message during offline replay",
                        }
                        result, latency = timed_send(base, payload)
                        assert result["accepted"] and not result["duplicate_retry"]
                        latencies.append(latency)
                        expected.append(result["server_msg_id"])
                    return latencies, expected, live_started, time.perf_counter()

                def drain_offline():
                    barrier.wait(timeout=30)
                    delivered = []
                    calls = 0
                    started = time.perf_counter()
                    while True:
                        page = call(offline_sync)
                        calls += 1
                        batch = page["messages"]
                        if not batch:
                            break
                        ids = [item["server_msg_id"] for item in batch]
                        delivered.extend(ids)
                        call(base + "/test/v1/acks", "POST", {
                            "recipient_id": offline_recipient,
                            "device_id": "device-0",
                            "server_msg_id": ids[-1],
                        })
                        calls += 1
                    return delivered, calls, time.perf_counter() - started, started, time.perf_counter()

                with concurrent.futures.ThreadPoolExecutor(max_workers=REALTIME_WORKERS + 1) as pool:
                    realtime_futures = [pool.submit(inject, worker) for worker in range(REALTIME_WORKERS)]
                    drain_future = pool.submit(drain_offline)
                    live_results = [future.result() for future in realtime_futures]
                    offline_delivered, replay_calls, drain_seconds, drain_started, drain_finished = drain_future.result()

                live_latencies = sorted(latency for values, _, _, _ in live_results for latency in values)
                live_expected = {mid for _, ids, _, _ in live_results for mid in ids}
                live_started = min(start for _, _, start, _ in live_results)
                live_finished = max(finish for _, _, _, finish in live_results)
                overlap_seconds = max(0.0, min(drain_finished, live_finished) - max(drain_started, live_started))
                assert overlap_seconds > 0, "live sends did not overlap offline replay"
                live_actual = set(collect_recipient_ids(base, realtime_recipient))
                offline_actual = set(offline_delivered)
                assert len(live_latencies) == REALTIME_MESSAGES
                assert len(offline_delivered) == len(set(offline_delivered))
                assert offline_actual == offline_expected, "offline delivery set mismatch"
                assert live_actual == live_expected, "live storage set mismatch"
                cpu_ms, peak_rss_kib = process_stats(proc.pid)

                def percentile(values, q):
                    return round(values[math.ceil(q * len(values)) - 1], 3)

                return {
                    "receipt_mode": receipt_mode,
                    "policy": label,
                    "repetition": repetition,
                    "offline_messages": OFFLINE_MESSAGES,
                    "live_messages": REALTIME_MESSAGES,
                    "live_workers": REALTIME_WORKERS,
                    "offline_drain_seconds": round(drain_seconds, 3),
                    "live_offline_overlap_seconds": round(overlap_seconds, 3),
                    "offline_sync_ack_calls": replay_calls,
                    "live_ack_p50_ms": percentile(live_latencies, 0.50),
                    "live_ack_p95_ms": percentile(live_latencies, 0.95),
                    "live_ack_p99_ms": percentile(live_latencies, 0.99),
                    "live_message_loss": len(live_expected - live_actual),
                    "offline_message_loss": len(offline_expected - offline_actual),
                    "duplicate_offline_deliveries": len(offline_delivered) - len(offline_actual),
                    "server_process_cpu_ms": round(cpu_ms, 2) if cpu_ms is not None else None,
                    "server_process_peak_rss_kib": peak_rss_kib,
                }
            finally:
                proc.terminate()
                try:
                    proc.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    proc.kill()
                    proc.wait()


def main():
    if min(OFFLINE_MESSAGES, REALTIME_MESSAGES, REALTIME_WORKERS, REPEATS) < 1:
        raise ValueError("all workload sizes, workers, and repetitions must be positive")
    subprocess.run(["cargo", "build", "--quiet"], cwd=ROOT, check=True)
    rng = random.Random(20261123)
    trials = []
    schedule = [(mode, label, policy, cap, repetition)
                for repetition in range(1, REPEATS + 1)
                for mode in RECEIPT_MODES
                for label, policy, cap in POLICIES]
    rng.shuffle(schedule)
    for mode, label, policy, cap, repetition in schedule:
        trials.append(run_trial(mode, label, policy, cap, repetition))
    summaries = []
    for mode in RECEIPT_MODES:
        for label, _, _ in POLICIES:
            group = [x for x in trials if x["receipt_mode"] == mode and x["policy"] == label]
            summaries.append({
                "receipt_mode": mode,
                "policy": label,
                "repetitions": len(group),
                "median_offline_drain_seconds": round(statistics.median(x["offline_drain_seconds"] for x in group), 3),
                "median_live_ack_p95_ms": round(statistics.median(x["live_ack_p95_ms"] for x in group), 3),
                "median_live_ack_p99_ms": round(statistics.median(x["live_ack_p99_ms"] for x in group), 3),
                "median_replay_calls": round(statistics.median(x["offline_sync_ack_calls"] for x in group), 1),
                "median_server_peak_rss_kib": round(statistics.median(x["server_process_peak_rss_kib"] for x in group), 1),
            })
    paired_deltas = []
    for label, _, _ in POLICIES:
        for repetition in range(1, REPEATS + 1):
            old = next(x for x in trials if x["receipt_mode"] == "legacy" and x["policy"] == label and x["repetition"] == repetition)
            new = next(x for x in trials if x["receipt_mode"] == "watermark" and x["policy"] == label and x["repetition"] == repetition)
            paired_deltas.append({
                "policy": label,
                "repetition": repetition,
                "watermark_minus_legacy_drain_seconds": round(new["offline_drain_seconds"] - old["offline_drain_seconds"], 3),
                "watermark_minus_legacy_live_ack_p95_ms": round(new["live_ack_p95_ms"] - old["live_ack_p95_ms"], 3),
                "watermark_minus_legacy_live_ack_p99_ms": round(new["live_ack_p99_ms"] - old["live_ack_p99_ms"], 3),
                "watermark_minus_legacy_cpu_ms": round(new["server_process_cpu_ms"] - old["server_process_cpu_ms"], 2),
                "watermark_minus_legacy_peak_rss_kib": new["server_process_peak_rss_kib"] - old["server_process_peak_rss_kib"],
            })
    failures = [x for x in trials if x["live_message_loss"] or x["offline_message_loss"] or x["duplicate_offline_deliveries"]]
    result = {
        "result": "PASS" if not failures else "FAIL",
        "workload": {
            "offline_messages_per_trial": OFFLINE_MESSAGES,
            "live_messages_per_trial": REALTIME_MESSAGES,
            "live_workers": REALTIME_WORKERS,
            "repetitions_per_policy_and_receipt_mode": REPEATS,
            "receipt_modes": RECEIPT_MODES,
            "trials": len(trials),
            "live_service_mode": "concurrent HTTP POST while one device drains persisted offline pages",
        },
        "summary_medians": summaries,
        "paired_deltas_watermark_minus_legacy": paired_deltas,
        "trials": trials,
        "interpretation": "Randomized paired loopback single-process experiment with an independent SQLite DB per trial; not a production or general performance claim.",
    }
    print(json.dumps(result, indent=2))
    if failures:
        raise SystemExit(1)


if __name__ == "__main__":
    main()
