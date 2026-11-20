import hmac
import json
import os
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from app_monitor import probe


class Relay(BaseHTTPRequestHandler):
    def do_POST(self):
        if self.path != "/probe":
            self.send_error(404)
            return
        supplied = self.headers.get("Authorization", "").encode()
        expected = ("Bearer " + os.environ["MONITOR_RELAY_TOKEN"]).encode()
        if not hmac.compare_digest(supplied, expected):
            self.send_error(401)
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if not 0 < length <= 256:
                raise ValueError
            url = json.loads(self.rfile.read(length))["url"]
            if not isinstance(url, str):
                raise ValueError
            data = json.dumps(probe(url)).encode()
        except (ValueError, KeyError, TypeError):
            self.send_error(422)
            return
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def setup(self):
        self.request.settimeout(3)
        super().setup()

    def log_message(self, format, *args):
        pass


if __name__ == "__main__":
    settings = dict(line.split("=", 1) for line in Path(__file__).with_name(".env").read_text().splitlines()
                    if "=" in line and not line.lstrip().startswith("#"))
    for name in ("MONITOR_LAN_CIDR", "MONITOR_RELAY_TOKEN"):
        os.environ[name] = settings.get(name, "").strip()
        if not os.environ[name]:
            raise SystemExit(f"Set {name} in .env before starting the Windows relay.")
    with ThreadingHTTPServer(("127.0.0.1", 8788), Relay) as server:
        print("Gitmas Windows health relay is running on loopback.", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
