"""Serve one local render at a time. Never expose the worker to the network."""

import hmac
import json
import os
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
import subprocess
import sys

token = os.environ["LOCAL_PAINTER_TOKEN"]
if len(token) < 32:
    raise ValueError("Set a random local painter token of at least 32 characters.")


class Worker(BaseHTTPRequestHandler):
    def do_POST(self):
        if self.path != "/paint" or not hmac.compare_digest(
            self.headers.get("Authorization", ""), "Bearer " + token
        ):
            return self.send_error(403)
        length = int(self.headers.get("Content-Length", "0"))
        if not 0 < length < 10_000_000:
            return self.send_error(413)
        cmd = [sys.executable, str(Path(__file__).with_name("render.py"))]
        if os.environ.get("PAINTER_RUNNER"):
            cmd.insert(0, os.environ["PAINTER_RUNNER"])
        child = subprocess.run(
            cmd, input=self.rfile.read(length), stdout=subprocess.PIPE
        )
        if child.returncode:
            return self.send_error(503)
        result = json.loads(child.stdout)
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.end_headers()
        self.wfile.write(json.dumps(result).encode())


if __name__ == "__main__":
    HTTPServer(("127.0.0.1", 19432), Worker).serve_forever()
