#!/usr/bin/env python3
"""Stress per-device replay cursors with concurrent devices sharing one backlog."""
import concurrent.futures
import json
import math
import os
import signal
import socket
import statistics
import subprocess
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
MESSAGE_COUNT = int(os.environ.get("GLOBALCHAT_SCALE_MESSAGES", "3000"))
DEVICE_COUNTS = [int(item) for item in os.environ.get("GLOBALCHAT_SCALE_DEVICES", "8,16").split(",")]
BATCH_SIZE = int(os.environ.get("GLOBALCHAT_SCALE_BATCH", "100"))


def request(url, method="GET", payload=None, timeout=20):
    data = None if payload is None else json.dumps(payload).encode()
    req = urllib.request.Request(url, data=data, method=method)
    if data is not None:
        req.add_header("content-type", "application/json")
    started = time.perf_counter()
    with urllib.request.urlopen(req, timeout=timeout) as response:
        result = json.loads(response.read())
    return result, (time.perf_counter() - started) * 1000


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


def start_server(port, db, log, db_connections):
    proc = subprocess.Popen(
        ["cargo", "run", "--quiet", "--", "--listen", f"127.0.0.1:{port}",
         "--db", str(db), "--db-connections", str(db_connections)],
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
            request(base + "/healthz", timeout=2)
            return proc, base
        except (OSError, urllib.error.URLError):
            time.sleep(0.2)
    stop_server(proc)
    raise TimeoutError("server did not become healthy within 180 seconds")


def process_stats(pid):
    try:
        status = Path(f"/proc/{pid}/status").read_text()
        stat = Path(f"/proc/{pid}/stat").read_text().split()
        fields = {line.split(":", 1)[0]: line.split(":", 1)[1].strip()
                  for line in status.splitlines() if ":" in line}
        cpu_ms = (int(stat[13]) + int(stat[14])) * 1000 / os.sysconf("SC_CLK_TCK")
        peak_kib = int(fields.get("VmHWM", "0 kB").split()[0])
        return round(cpu_ms, 2), peak_kib
    except (OSError, IndexError, ValueError):
        return None, None


def percentile(values, quantile):
    values = sorted(values)
    return round(values[max(0, math.ceil(quantile * len(values)) - 1)], 3)


def sync_request(base, fields, combined, ack_through=None):
    if combined:
        payload = dict(fields)
        if ack_through is not None:
            payload["ack_through"] = ack_through
        return request(base + "/test/v1/sync", "POST", payload)
    return request(base + "/test/v1/sync?" + urllib.parse.urlencode(fields))


def check_combined_replay(base, restart, recipient, expected):
    fields = {"recipient_id": recipient, "device_id": "replay-probe", "limit": 1}
    first, _ = sync_request(base, fields, True)
    assert first["ack_cursor"] == 0
    assert [row["server_msg_id"] for row in first["messages"]] == expected[:1]
    for device_fields, invalid_ack in (
        (fields, expected[-1] + 1),
        ({**fields, "device_id": "unseen-probe"}, expected[0]),
    ):
        try:
            sync_request(base, device_fields, True, invalid_ack)
        except urllib.error.HTTPError as error:
            assert error.code == 409
        else:
            raise AssertionError("undelivered ACK was accepted")
    repeated, _ = sync_request(base, fields, True)
    assert repeated == first
    # Discard the next page as if the response were lost after commit.
    sync_request(base, fields, True, expected[0])
    base = restart()
    replay, _ = sync_request(base, fields, True, expected[0])
    assert replay["ack_cursor"] == expected[0]
    assert [row["server_msg_id"] for row in replay["messages"]] == expected[1:2]
    assert sync_request(base, fields, True, expected[0])[0] == replay
    return base


def run_scenario(device_count, db_connections, combined=False):
    port = free_port()
    recipient = f"scale-recipient-{device_count}-connections-{db_connections}"
    devices = [f"scale-device-{i:02d}" for i in range(device_count)]
    with tempfile.TemporaryDirectory(prefix=f"globalchat-scale-{device_count}-") as td:
        db = Path(td) / "scale.sqlite3"
        log_path = Path(td) / "server.log"
        with log_path.open("w+") as log:
            proc, base = start_server(port, db, log, db_connections)
            try:
                health, _ = request(base + "/healthz")
                assert health["database_connections"] == db_connections
                def insert(index):
                    result, latency = request(base + "/test/v1/messages", "POST", {
                        "sender_id": "scale-load-sender",
                        "recipient_id": recipient,
                        "client_msg_id": f"scale-{device_count}-{index:07d}",
                        "body": f"scale payload {index:07d}",
                    })
                    assert result["accepted"] and not result["duplicate_retry"]
                    return result["server_msg_id"], latency

                seed_started = time.perf_counter()
                with concurrent.futures.ThreadPoolExecutor(max_workers=16) as pool:
                    inserted = list(pool.map(insert, range(MESSAGE_COUNT)))
                expected = [mid for mid, _ in sorted(inserted)]
                assert len(expected) == MESSAGE_COUNT and len(set(expected)) == MESSAGE_COUNT
                seed_seconds = time.perf_counter() - seed_started
                def restart():
                    nonlocal proc, base
                    stop_server(proc)
                    proc, base = start_server(port, db, log, db_connections)
                    return base

                if combined:
                    check_combined_replay(base, restart, recipient, expected)
                request(base + "/test/v1/diagnostics", method="POST")

                def drain(device):
                    cursor = 0
                    delivered = []
                    latencies = []
                    calls = 0
                    started = time.perf_counter()
                    while True:
                        fields = {
                            "recipient_id": recipient,
                            "device_id": device,
                            "limit": BATCH_SIZE,
                            "policy": "fixed",
                        }
                        page, latency = sync_request(base, fields, combined, cursor or None)
                        calls += 1
                        latencies.append(latency)
                        page_ids = [item["server_msg_id"] for item in page["messages"]]
                        assert page["ack_cursor"] == cursor, (device, page["ack_cursor"], cursor)
                        next_ids = expected[len(delivered):len(delivered) + BATCH_SIZE]
                        assert page_ids == next_ids, (device, page_ids[:3], next_ids[:3])
                        if not page_ids:
                            break
                        delivered.extend(page_ids)
                        cursor = page_ids[-1]
                        if combined:
                            continue
                        acked, ack_latency = request(base + "/test/v1/acks", "POST", {
                            "recipient_id": recipient,
                            "device_id": device,
                            "server_msg_id": page_ids[-1],
                        })
                        calls += 1
                        latencies.append(ack_latency)
                        assert acked["ack_cursor"] == cursor and not acked["duplicate_ack"]
                    assert delivered == expected
                    return {
                        "device_id": device,
                        "messages": len(delivered),
                        "sync_ack_calls": calls,
                        "drain_seconds": round(time.perf_counter() - started, 3),
                        "request_p95_ms": percentile(latencies, 0.95),
                        "request_p99_ms": percentile(latencies, 0.99),
                        "loss": len(set(expected) - set(delivered)),
                        "duplicates": len(delivered) - len(set(delivered)),
                        "final_ack_cursor": cursor,
                    }

                drain_started = time.perf_counter()
                with concurrent.futures.ThreadPoolExecutor(max_workers=device_count) as pool:
                    per_device = list(pool.map(drain, devices))
                concurrent_drain_seconds = round(time.perf_counter() - drain_started, 3)
                diagnostics, _ = request(base + "/test/v1/diagnostics")
                diagnostics = diagnostics["operations"]
                expected_pages = math.ceil(MESSAGE_COUNT / BATCH_SIZE)
                assert diagnostics["sync"]["calls"] == device_count * (expected_pages + 1)
                expected_ack_calls = 0 if combined else device_count * expected_pages
                assert diagnostics["ack"]["calls"] == expected_ack_calls
                cpu_ms, peak_rss_kib = process_stats(proc.pid)
                last_id = expected[-1] if expected else 0
                assert all(item["loss"] == 0 and item["duplicates"] == 0 for item in per_device)
                assert all(item["final_ack_cursor"] == last_id for item in per_device)
                restart()
                for device in devices:
                    query = urllib.parse.urlencode({
                        "recipient_id": recipient,
                        "device_id": device,
                        "limit": BATCH_SIZE,
                        "policy": "fixed",
                    })
                    page, _ = request(base + "/test/v1/sync?" + query)
                    assert page["ack_cursor"] == last_id
                    assert page["messages"] == []
            finally:
                stop_server(proc)

    return {
        "devices": device_count,
        "sync_mode": "combined" if combined else "separate",
        "database_connections": db_connections,
        "storage_mode": "single_mutex" if db_connections == 1 else f"round_robin_pool_{db_connections}",
        "preloaded_messages": MESSAGE_COUNT,
        "batch_size": BATCH_SIZE,
        "message_seed_seconds": round(seed_seconds, 3),
        "concurrent_drain_seconds": concurrent_drain_seconds,
        "server_process_cpu_ms": cpu_ms,
        "server_process_peak_rss_kib": peak_rss_kib,
        "total_device_message_deliveries": MESSAGE_COUNT * device_count,
        "all_devices_loss": sum(item["loss"] for item in per_device),
        "all_devices_duplicates": sum(item["duplicates"] for item in per_device),
        "db_lock_diagnostics": diagnostics,
        "per_device": per_device,
        "restart_cursor_check": "PASS",
        "lost_response_restart_check": "PASS" if combined else None,
    }


def main():
    if MESSAGE_COUNT < 1 or not 1 <= BATCH_SIZE <= 500 or not DEVICE_COUNTS or any(n < 2 for n in DEVICE_COUNTS):
        raise ValueError("messages/batch must be positive and each device scenario must contain at least two devices")
    subprocess.run(["cargo", "build", "--quiet"], cwd=ROOT, check=True)
    connection_counts = [int(item) for item in os.environ.get("GLOBALCHAT_DB_CONNECTIONS", "1,4").split(",")]
    if not connection_counts or any(count < 1 or count > 64 for count in connection_counts):
        raise ValueError("database connection counts must be between 1 and 64")
    scenarios = [run_scenario(devices, connections)
                 for devices in DEVICE_COUNTS for connections in connection_counts]
    failures = [scenario for scenario in scenarios
                if scenario["all_devices_loss"] or scenario["all_devices_duplicates"]
                or scenario["restart_cursor_check"] != "PASS"]
    paired_comparisons = []
    if 1 in connection_counts:
        baseline_by_devices = {scenario["devices"]: scenario for scenario in scenarios
                               if scenario["database_connections"] == 1}
        for scenario in scenarios:
            if scenario["database_connections"] == 1:
                continue
            baseline = baseline_by_devices[scenario["devices"]]
            baseline_p95 = statistics.median(item["request_p95_ms"] for item in baseline["per_device"])
            pool_p95 = statistics.median(item["request_p95_ms"] for item in scenario["per_device"])
            baseline_p99 = statistics.median(item["request_p99_ms"] for item in baseline["per_device"])
            pool_p99 = statistics.median(item["request_p99_ms"] for item in scenario["per_device"])
            baseline_wait = sum(baseline["db_lock_diagnostics"][op]["lock_wait_total_us"]
                                for op in ("sync", "ack"))
            pool_wait = sum(scenario["db_lock_diagnostics"][op]["lock_wait_total_us"]
                            for op in ("sync", "ack"))
            paired_comparisons.append({
                "devices": scenario["devices"],
                "baseline_connections": 1,
                "pool_connections": scenario["database_connections"],
                "baseline_drain_seconds": baseline["concurrent_drain_seconds"],
                "pool_drain_seconds": scenario["concurrent_drain_seconds"],
                "drain_speedup": round(baseline["concurrent_drain_seconds"] /
                                        max(scenario["concurrent_drain_seconds"], 1e-9), 3),
                "median_device_p95_baseline_ms": baseline_p95,
                "median_device_p95_pool_ms": pool_p95,
                "median_device_p99_baseline_ms": baseline_p99,
                "median_device_p99_pool_ms": pool_p99,
                "mutex_wait_total_baseline_us": baseline_wait,
                "mutex_wait_total_pool_us": pool_wait,
                "baseline_loss_duplicates": [baseline["all_devices_loss"], baseline["all_devices_duplicates"]],
                "pool_loss_duplicates": [scenario["all_devices_loss"], scenario["all_devices_duplicates"]],
            })
    repeats = int(os.environ.get("GLOBALCHAT_SYNC_AB_REPEATS", "3"))
    if repeats < 1:
        raise ValueError("GLOBALCHAT_SYNC_AB_REPEATS must be positive")
    sync_ab = []
    for devices in DEVICE_COUNTS:
        for trial in range(repeats):
            order = (False, True) if trial % 2 == 0 else (True, False)
            pair = [run_scenario(devices, 1, combined) for combined in order]
            sync_ab.append({"devices": devices, "trial": trial + 1, "scenarios": pair})
    sync_summary = []
    for devices in DEVICE_COUNTS:
        for mode in ("separate", "combined"):
            runs = [case for pair in sync_ab if pair["devices"] == devices
                    for case in pair["scenarios"] if case["sync_mode"] == mode]
            sync_summary.append({
                "devices": devices,
                "mode": mode,
                "median_drain_seconds": statistics.median(case["concurrent_drain_seconds"] for case in runs),
                "median_device_p95_ms": statistics.median(
                    statistics.median(device["request_p95_ms"] for device in case["per_device"])
                    for case in runs
                ),
                "requests_per_device": runs[0]["per_device"][0]["sync_ack_calls"],
                "loss": sum(case["all_devices_loss"] for case in runs),
                "duplicates": sum(case["all_devices_duplicates"] for case in runs),
            })
    print(json.dumps({
        "result": "FAIL" if failures else "PASS",
        "test_scope": "paired single-connection versus SQLite connection-pool replay with independent ACK cursors",
        "scenarios": scenarios,
        "paired_comparisons": paired_comparisons,
        "sync_ack_ab_summary": sync_summary,
        "sync_ack_ab_trials": sync_ab,
        "scope_note": "Loopback single-process SQLite test; timing and resource values are runner-specific, not production or multi-node claims.",
    }, indent=2))
    if failures:
        raise SystemExit(1)


if __name__ == "__main__":
    main()
