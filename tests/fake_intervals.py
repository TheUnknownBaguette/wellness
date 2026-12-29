"""Serve the page on :8765 against a made-up Intervals on :8766 (a separate port, so CORS is really used).

python tests/fake_intervals.py   then open http://localhost:8765 and use the key "fake"
Control: GET :8766/_mode/<ok|500|drop|slow|ignore>, /_log, /_data, /_reset
"""
import base64, datetime, json, pathlib, threading, time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

ROOT = pathlib.Path(__file__).resolve().parent.parent
TYPES = {".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".png": "image/png", ".webmanifest": "application/manifest+json"}
S = {}


def reset():
    d = datetime.date.today()
    S.update(mode="ok", log=[], data={
        str(d - datetime.timedelta(5)): {"injury": 3, "mood": 1},
        str(d - datetime.timedelta(3)): {"fatigue": 1, "soreness": 2, "stress": 3, "mood": 4, "motivation": 1, "injury": 2},
    })


class Page(BaseHTTPRequestHandler):
    def do_GET(self):
        name = urlparse(self.path).path.lstrip("/") or "index.html"
        f = ROOT / name
        if not f.is_file():
            return self.send_error(404)
        body = f.read_bytes()
        if f.suffix in (".html", ".js"):
            body = body.replace(b"connect-src 'self' https://intervals.icu", b"connect-src 'self' http://localhost:8766").replace(b'API = "https://intervals.icu', b'API = "http://localhost:8766')
        self.send_response(200)
        self.send_header("Content-Type", TYPES.get(f.suffix, "text/plain"))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *a): pass


class Api(BaseHTTPRequestHandler):
    def out(self, code, obj=None):
        self.send_response(code)
        self.send_header("Access-Control-Allow-Origin", self.headers.get("Origin", "*"))
        self.send_header("Access-Control-Allow-Methods", "GET, PUT, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "origin, authorization, accept, content-type, x-requested-with")
        self.send_header("Content-Type", "application/json")
        self.end_headers()
        self.wfile.write(json.dumps(obj).encode())

    def do_OPTIONS(self): self.out(200)

    def blocked(self):
        S["log"].append(f"{self.command} {self.path.replace('/api/v1/athlete/0', '')}")
        if S["mode"] == "drop":
            self.close_connection = True
            self.connection.close()
            return True
        if S["mode"] == "slow":
            time.sleep(1.5)
        if S["mode"] == "500":
            self.out(500, {})
            return True
        if self.headers.get("Authorization") != "Basic " + base64.b64encode(b"API_KEY:fake").decode():
            self.out(401, {"status": 401})
            return True

    def do_GET(self):
        p = urlparse(self.path)
        if p.path.startswith("/_"):
            what = p.path[2:].split("/")
            if what[0] == "mode": S["mode"] = what[1]
            if what[0] == "reset": reset()
            return self.out(200, S.get(what[0]))
        if self.blocked(): return
        q = parse_qs(p.query)
        lo, hi = q["oldest"][0], q["newest"][0]
        self.out(200, [{"id": d, "restingHR": 50, **v} for d, v in sorted(S["data"].items()) if lo <= d <= hi])

    def do_PUT(self):
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        if self.blocked(): return
        S["log"][-1] += " " + json.dumps(body)
        d = self.path.rsplit("/", 1)[1]
        rec = S["data"].setdefault(d, {})
        if S["mode"] != "ignore": rec.update(body)
        self.out(200, {"id": d, **rec})

    def log_message(self, *a): pass


reset()
if __name__ == "__main__":
    threading.Thread(target=ThreadingHTTPServer(("127.0.0.1", 8766), Api).serve_forever, daemon=True).start()
    print("http://localhost:8765", flush=True)
    ThreadingHTTPServer(("127.0.0.1", 8765), Page).serve_forever()
