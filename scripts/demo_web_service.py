"""Lightweight zero-dependency demo web service for testing PulseDeck.

Endpoints:
  GET /        -> JSON service info
  GET /health  -> 200 OK JSON health check
  GET /crash   -> exits with code 1 to verify PulseDeck auto-restart
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=18081)
    parser.add_argument("--name", default="demo-web")
    args = parser.parse_args()

    started_at = time.time()

    class Handler(BaseHTTPRequestHandler):
        def _send_json(self, code: int, payload: dict) -> None:
            body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
            self.send_response(code)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def do_GET(self) -> None:  # noqa: N802
            if self.path == "/health":
                self._send_json(200, {"status": "ok", "name": args.name, "uptime": round(time.time() - started_at, 1)})
                return
            if self.path == "/crash":
                self._send_json(500, {"status": "crashing"})
                print(f"\x1b[31m[FATAL] [{args.name}] /crash triggered — exiting with code 1!\x1b[0m", flush=True)
                threading.Thread(target=lambda: (time.sleep(0.1), os._exit(1)), daemon=True).start()
                return
            self._send_json(200, {"service": args.name, "pid": os.getpid(), "path": self.path})

        def log_message(self, fmt: str, *msg_args) -> None:
            print(f"\x1b[36m[HTTP] [{args.name}]\x1b[0m {self.address_string()} - {fmt % msg_args}", flush=True)

    def heartbeat_printer() -> None:
        tick = 0
        while True:
            tick += 1
            print(
                f"\x1b[32m[INFO] [{args.name}]\x1b[0m heartbeat #{tick} | pid={os.getpid()} | port={args.port}",
                flush=True,
            )
            time.sleep(5)

    class ExclusiveHTTPServer(ThreadingHTTPServer):
        allow_reuse_address = False

    threading.Thread(target=heartbeat_printer, daemon=True).start()
    print(f"\x1b[1;33m[BOOT] [{args.name}]\x1b[0m listening on http://{args.host}:{args.port}", flush=True)
    server = ExclusiveHTTPServer((args.host, args.port), Handler)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
