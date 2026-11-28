#!/usr/bin/env python3
"""Run the real phase-five 73-screen H5 test under local HTTPS against Rust SQLite."""
from pathlib import Path
import os
import runpy
import subprocess
import sys

APP=Path(__file__).resolve().parents[1]
ROOT=APP.parents[1]
sys.path.insert(0,str(ROOT/"globalchat-rust-server-test"/"scripts"))
helper=runpy.run_path(str(APP/"scripts"/"run-media-browser-e2e.py"))
account_server=helper["account_server"]
test_proxy=helper["test_proxy"]
OUTPUT=APP/"test-results"/"recordings"

def main():
    OUTPUT.mkdir(parents=True,exist_ok=True)
    with account_server() as (rust_base,_):
        with test_proxy(rust_base) as https:
            env={**os.environ,"TEST_ORIGIN":https,"TEST_RUST_BASE":rust_base}
            result=subprocess.run(["node","scripts/record-account-phase5-e2e.mjs"],
                cwd=APP,env=env,text=True,capture_output=True,timeout=240)
            (OUTPUT/"account-phase5-e2e-run.log").write_text(
                result.stdout+"\n"+result.stderr,encoding="utf-8")
            print(result.stdout,end="")
            print(result.stderr,end="",file=sys.stderr)
            if result.returncode: raise SystemExit(result.returncode)
if __name__=="__main__": main()
