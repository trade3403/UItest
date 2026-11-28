#!/usr/bin/env python3
"""Repeated, randomized same-runner comparison of offline replay batch policies."""
import concurrent.futures
import json
import math
import os
import random
import socket
import statistics
import subprocess
import tempfile
import time
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
COUNT = int(os.environ.get("GLOBALCHAT_SCHEDULER_MESSAGES", "6000"))
DEVICES = int(os.environ.get("GLOBALCHAT_SCHEDULER_DEVICES", "12"))
WRITERS = int(os.environ.get("GLOBALCHAT_SCHEDULER_WRITERS", "16"))
REPEATS = int(os.environ.get("GLOBALCHAT_SCHEDULER_REPEATS", "3"))
POLICIES = [
    ("fixed_100", "fixed", 100),
    ("adaptive_128", "adaptive", 128),
    ("adaptive_256", "adaptive", 256),
    ("adaptive_500", "adaptive", 500),
]


def call(url, method="GET", payload=None):
    data = None if payload is None else json.dumps(payload).encode()
    req = urllib.request.Request(url, data=data, method=method)
    if data is not None:
        req.add_header("content-type", "application/json")
    with urllib.request.urlopen(req, timeout=15) as response:
        return json.loads(response.read())


def port_free():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


def process_stats(pid):
    """Return process CPU time and high-water RSS from Linux /proc."""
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


def recipient_index(index, distribution):
    if distribution == "skewed_80_20" and DEVICES > 1:
        return 0 if index % 5 != 0 else 1 + (index % (DEVICES - 1))
    return index % DEVICES


def run_policy(label, policy, cap, repetition, distribution):
    port = port_free()
    with tempfile.TemporaryDirectory(prefix=f"globalchat-scheduler-{label}-") as td:
        log_path = Path(td) / "server.log"
        db = Path(td) / "messages.sqlite3"
        with log_path.open("w+") as log:
            proc = subprocess.Popen(
                [str(ROOT / "target/debug/globalchat-server-test"), "--listen",
                 f"127.0.0.1:{port}", "--db", str(db)],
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

                expected_by_device = {device: set() for device in range(DEVICES)}
                payloads = [{
                    "sender_id": f"scheduler-sender-{i % 8}",
                    "recipient_id": f"scheduler-recipient-{recipient_index(i, distribution)}",
                    "client_msg_id": f"{distribution}-{label}-r{repetition}-{i:08d}",
                    "body": "same-sized offline replay test payload",
                } for i in range(COUNT)]
                enqueue_started = time.perf_counter()
                with concurrent.futures.ThreadPoolExecutor(max_workers=WRITERS) as pool:
                    results = list(pool.map(
                        lambda p: call(base + "/test/v1/messages", "POST", p), payloads
                    ))
                enqueue_s = time.perf_counter() - enqueue_started
                for payload, result in zip(payloads, results):
                    assert result["accepted"] and not result["duplicate_retry"]
                    device = int(payload["recipient_id"].rsplit("-", 1)[1])
                    expected_by_device[device].add(result["server_msg_id"])
                cpu_before_drain, _ = process_stats(proc.pid)

                drain_started = time.perf_counter()
                pending = set(range(DEVICES))
                calls_ms = []
                received_by_device = {device: [] for device in range(DEVICES)}
                device_finish_ms = [0.0] * DEVICES
                rounds = 0
                while pending:
                    rounds += 1
                    for device in sorted(pending.copy()):
                        url = (base + "/test/v1/sync?recipient_id=scheduler-recipient-"
                               + str(device) + "&device_id=device-0&limit=" + str(cap)
                               + "&policy=" + policy)
                        t0 = time.perf_counter()
                        page = call(url)
                        calls_ms.append((time.perf_counter() - t0) * 1000)
                        assert page["policy"] == policy
                        batch = page["messages"]
                        if batch:
                            ids = [item["server_msg_id"] for item in batch]
                            received_by_device[device].extend(ids)
                            ack_started = time.perf_counter()
                            call(base + "/test/v1/acks", "POST", {
                                "recipient_id": f"scheduler-recipient-{device}",
                                "device_id": "device-0",
                                "server_msg_id": ids[-1],
                            })
                            calls_ms.append((time.perf_counter() - ack_started) * 1000)
                        else:
                            pending.remove(device)
                            device_finish_ms[device] = (time.perf_counter() - drain_started) * 1000
                drain_s = time.perf_counter() - drain_started
                cpu_after_drain, peak_rss_kib = process_stats(proc.pid)

                loss = sum(len(expected_by_device[d] - set(received_by_device[d])) for d in range(DEVICES))
                duplicate_deliveries = sum(
                    len(ids) - len(set(ids)) for ids in received_by_device.values()
                )
                assert loss == 0, f"{label}: {loss} messages not delivered"
                assert duplicate_deliveries == 0, f"{label}: {duplicate_deliveries} duplicate deliveries"
                assert all(set(expected_by_device[d]) == set(received_by_device[d]) for d in range(DEVICES))
                calls_ms.sort()
                return {
                    "policy": label,
                    "distribution": distribution,
                    "repetition": repetition,
                    "messages": COUNT,
                    "devices": DEVICES,
                    "configured_batch_cap": cap,
                    "enqueue_seconds_excluded_from_drain": round(enqueue_s, 3),
                    "drain_seconds": round(drain_s, 3),
                    "sync_and_ack_calls": len(calls_ms),
                    "page_rounds": rounds,
                    "sync_ack_latency_p50_ms": round(statistics.median(calls_ms), 3),
                    "sync_ack_latency_p95_ms": round(calls_ms[math.ceil(.95 * len(calls_ms)) - 1], 3),
                    "device_finish_spread_ms": round(max(device_finish_ms) - min(device_finish_ms), 3),
                    "message_loss": loss,
                    "duplicate_deliveries": duplicate_deliveries,
                    "server_process_drain_cpu_ms": (
                        round(cpu_after_drain - cpu_before_drain, 2)
                        if cpu_before_drain is not None and cpu_after_drain is not None else None
                    ),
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
    if COUNT < DEVICES or DEVICES < 2 or REPEATS < 1:
        raise ValueError("require messages >= devices >= 2 and repeats >= 1")
    subprocess.run(["cargo", "build", "--quiet"], cwd=ROOT, check=True)
    rng = random.Random(20261122)
    trials = []
    for distribution in ("uniform", "skewed_80_20"):
        for repetition in range(1, REPEATS + 1):
            order = POLICIES.copy()
            rng.shuffle(order)
            for label, policy, cap in order:
                trials.append(run_policy(label, policy, cap, repetition, distribution))
    summaries = []
    for distribution in ("uniform", "skewed_80_20"):
        for label, _, _ in POLICIES:
            group = [row for row in trials if row["policy"] == label and row["distribution"] == distribution]
            summaries.append({
                "distribution": distribution,
                "policy": label,
                "repetitions": len(group),
                "median_drain_seconds": round(statistics.median(x["drain_seconds"] for x in group), 3),
                "median_sync_ack_p95_ms": round(statistics.median(x["sync_ack_latency_p95_ms"] for x in group), 3),
                "median_sync_ack_calls": round(statistics.median(x["sync_and_ack_calls"] for x in group), 1),
                "median_device_finish_spread_ms": round(statistics.median(x["device_finish_spread_ms"] for x in group), 3),
                "median_drain_cpu_ms": round(statistics.median(x["server_process_drain_cpu_ms"] for x in group), 2),
                "median_peak_rss_kib": round(statistics.median(x["server_process_peak_rss_kib"] for x in group), 1),
            })
    failures = [x for x in trials if x["message_loss"] or x["duplicate_deliveries"]]
    result = {
        "result": "PASS" if not failures else "FAIL",
        "workload": {"messages_per_trial": COUNT, "devices": DEVICES, "repetitions_per_distribution": REPEATS,
                     "distributions": ["uniform", "skewed_80_20"],
                     "total_trials": len(trials), "total_writes": COUNT * len(trials)},
        "summary_medians": summaries,
        "trials": trials,
        "interpretation": "Repeated randomized same-runner experiment; medians reduce noise but do not establish general superiority or novelty.",
    }
    print(json.dumps(result, indent=2))
    if failures:
        raise SystemExit(1)


if __name__ == "__main__":
    main()
