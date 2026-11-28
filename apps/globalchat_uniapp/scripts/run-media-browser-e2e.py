#!/usr/bin/env python3
"""Run real Chromium media actions against Rust account API through loopback HTTPS.

Produces a video, screenshots and JSON; no mock REST responses or external deployment.
The self-signed certificate and database are temporary and never shipped to devices.
"""
from contextlib import contextmanager
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import json
import os
import ssl
import subprocess
import sys
import tempfile
import threading
import urllib.error
import urllib.request

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / "globalchat-rust-server-test" / "scripts"))
from account_smoke_test import account_server  # noqa: E402

APP = ROOT / "apps" / "globalchat_uniapp"
OUTPUT = APP / "test-results" / "recordings"
PORT = 41927


@contextmanager
def test_proxy(rust_base: str):
    with tempfile.TemporaryDirectory(prefix="globalchat-media-ssl-") as root:
        root = Path(root)
        certificate, key = root / "tls.crt", root / "tls.key"
        subprocess.run([
            "openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes",
            "-keyout", str(key), "-out", str(certificate), "-days", "1",
            "-subj", "/CN=127.0.0.1",
            "-addext", "subjectAltName=IP:127.0.0.1",
        ], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=True)

        class Proxy(SimpleHTTPRequestHandler):
            def __init__(self, *args, **kwargs):
                super().__init__(*args, directory=str(APP / "dist" / "build" / "h5"), **kwargs)

            def log_message(self, message, *args):
                # Never print authorization tokens or request payloads.
                pass

            def do_POST(self):
                self.dispatch()

            def do_DELETE(self):
                self.dispatch()

            def do_GET(self):
                if self.path.startswith("/api/v1/"):
                    self.dispatch()
                else:
                    super().do_GET()

            def dispatch(self):
                if not self.path.startswith("/api/v1/"):
                    self.send_error(404)
                    return
                length = int(self.headers.get("Content-Length", "0"))
                if length > 6 * 1024 * 1024:
                    self.send_error(413)
                    return
                body = self.rfile.read(length) if length else None
                headers = {}
                for header in ("Authorization", "Content-Type", "Accept"):
                    if self.headers.get(header):
                        headers[header] = self.headers[header]
                request = urllib.request.Request(
                    rust_base + self.path, headers=headers,
                    data=body, method=self.command,
                )
                try:
                    response = urllib.request.urlopen(request, timeout=30)
                except urllib.error.HTTPError as error:
                    response = error
                except Exception:
                    self.send_error(502)
                    return
                with response:
                    raw = response.read()
                    self.send_response(response.status)
                    self.send_header("Content-Length", str(len(raw)))
                    self.send_header("Content-Type",
                                     response.headers.get("Content-Type", "application/json"))
                    self.send_header("Cache-Control", "no-store")
                    self.end_headers()
                    try:
                        self.wfile.write(raw)
                    except BrokenPipeError:
                        pass

        httpd = ThreadingHTTPServer(("127.0.0.1", PORT), Proxy)
        context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        context.load_cert_chain(certfile=str(certificate), keyfile=str(key))
        httpd.socket = context.wrap_socket(httpd.socket, server_side=True)
        thread = threading.Thread(target=httpd.serve_forever, daemon=True)
        thread.start()
        try:
            yield f"https://127.0.0.1:{PORT}"
        finally:
            httpd.shutdown()
            httpd.server_close()
            thread.join(timeout=5)


def main():
    OUTPUT.mkdir(parents=True, exist_ok=True)
    with account_server() as (rust_base, _database):
        with test_proxy(rust_base) as https_origin:
            env = {
                **os.environ,
                "TEST_ORIGIN": https_origin,
                "TEST_RUST_BASE": rust_base,
            }
            result = subprocess.run(
                ["node", "scripts/record-media-e2e.mjs"],
                cwd=APP, env=env, text=True, capture_output=True, timeout=240,
            )
            (OUTPUT / "media-e2e-run.log").write_text(
                result.stdout + "\n" + result.stderr, encoding="utf-8",
            )
            print(result.stdout, end="")
            print(result.stderr, file=sys.stderr, end="")
            if result.returncode != 0:
                raise SystemExit(result.returncode)


if __name__ == "__main__":
    main()
