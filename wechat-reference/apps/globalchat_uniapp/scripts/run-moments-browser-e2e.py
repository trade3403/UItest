#!/usr/bin/env python3
"""Real Rust HTTPS + Chromium Moments recording; reuses reviewed isolated gateway."""
from pathlib import Path
import os
import runpy
import subprocess
import sys

APP = Path(__file__).resolve().parents[1]
ROOT = APP.parents[1]
sys.path.insert(0, str(ROOT / "globalchat-rust-server-test" / "scripts"))
helper = runpy.run_path(str(APP / "scripts" / "run-media-browser-e2e.py"))
account_server = helper["account_server"]
test_proxy = helper["test_proxy"]
OUTPUT = APP / "test-results" / "recordings"


def main():
    OUTPUT.mkdir(parents=True, exist_ok=True)
    with account_server() as (rust_base, _):
        with test_proxy(rust_base) as https:
            process = subprocess.run(["node", "scripts/record-moments-e2e.mjs"],
                                     cwd=APP, env={**os.environ, "TEST_ORIGIN": https,
                                                   "TEST_RUST_BASE": rust_base},
                                     text=True, capture_output=True, timeout=240)
            (OUTPUT / "moments-e2e-run.log").write_text(
                process.stdout + "\n" + process.stderr, encoding="utf-8")
            print(process.stdout, end="")
            print(process.stderr, end="", file=sys.stderr)
            if process.returncode != 0:
                raise SystemExit(process.returncode)


if __name__ == "__main__":
    main()
