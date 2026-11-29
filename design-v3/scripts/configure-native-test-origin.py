#!/usr/bin/env python3
"""Set an exact loopback origin only in the disposable generated Android QA tree."""
import os
from pathlib import Path
assert os.environ.get("VITE_GLOBALCHAT_ISOLATED_RUNNER") == "1"
assert os.environ.get("VITE_GLOBALCHAT_API_ORIGIN") == "http://127.0.0.1:8788"
p = Path("design-v3/.app/src/services/social-client.ts")
s = p.read_text()
old = "export const socialApiOrigin = validOrigin(rawOrigin)"
assert s.count(old) == 1
# Native JS engines need not implement the browser WHATWG URL API or Vite
# environment globals in the same way as H5. Exact CI-only constant, no user input.
s = s.replace(old, "export const socialApiOrigin = 'http://127.0.0.1:8788'")
p.write_text(s)
print("PASS: generated Android test client configured to exact loopback Rust backend")
