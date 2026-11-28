#!/usr/bin/env python3
"""Run the dual-NAT WebRTC tests against a fresh loopback Rust server."""

import argparse
import os
import subprocess

from account_smoke_test import account_server


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--fixture", required=True)
    args = parser.parse_args()
    with account_server() as (base, _):
        subprocess.run(
            [args.fixture, "-test.v", "-test.timeout=60s"],
            env={**os.environ, "GLOBALCHAT_NAT_API": base},
            timeout=70, check=True,
        )


if __name__ == "__main__":
    main()
