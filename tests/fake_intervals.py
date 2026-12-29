"""Run the real server on :8765 against a made-up Intervals on :8766.

python tests/fake_intervals.py   then open http://localhost:8765 and use the passcode "fake"
Control: GET :8766/_mode/<ok|500|drop|slow|ignore>, /_log, /_data, /_reset
"""
import base64, datetime, hashlib, json, os, pathlib, shutil, subprocess, sys, tempfile, threading, time, urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

ROOT = pathlib.Path(__file__).resolve().parent.parent
S = {}


def reset():
    d = datetime.date.today()
    at = lambda n, t="00:00:00": f"{d + datetime.timedelta(n)}T{t}"
    mon = -d.weekday()
    ride = lambda n, t, i, **k: {"id": i, "type": "Ride", "source": "GARMIN_CONNECT", "start_date_local": at(n, t), "moving_time": 5400, "elapsed_time": 5600, "name": "Made-up tempo", "icu_average_watts": 180, "icu_training_load": 75, "average_heartrate": 199, **k}
    event = lambda c, n, m=None, **k: {"id": f"{c}{n}", "category": c, "start_date_local": at(n), "end_date_local": at(n + 1 if m is None else m), **k}
    S["activities"] = [ride(mon - 7 * w + n, "10:00:00", f"i{w}{n}", moving_time=3600 + 900 * n) for w in range(1, 30) for n in (1, 3, 5)] + [
        ride(mon, "10:00:00", "now1", name="Indoor Cycling", submax_fatigue_test={"type": "POWER", "status": "GREEN"}), ride(mon, "10:02:00", "now2", source="OAUTH_CLIENT", name="MyWhoosh - Made-up hills")]
    S["events"] = [event("TARGET", mon + 7 * w, type="Ride", time_target=25200) for w in range(-9, 9)] + [event("WORKOUT", mon + 7 + n, name=f"Made-up workout {n}", type="Ride", moving_time=4500, indoor=n < 5) for n in (1, 2, 5)] + [
        event("PLAN", -20, 40, name="Base: made up"), event("RACE_B", 60, name="Made-up race"), event("RACE_A", 67, name="Made-up big race (date TBC)")]
    S["events"] += [event("WORKOUT", mon + 14 + n, name=t, type="Ride", moving_time=60 * m, start_date_local=at(mon + 14 + n, c)) for n, t, m, c in ((1, "Sweet Spot made up", 75, "00:00:00"), (2, "Z2 made up", 90, "00:00:00"), (3, "Club Fast Ride", 100, "17:10:00"), (5, "Long Ride made up", 150, "00:00:00"), (6, "Z2 short made up", 60, "00:00:00"))]
    S["events"].append(event("NOTE", -1, name="Weekly check-in", description="## Made-up week\n\nYou rode **6 h**. <b onclick=x>hm</b>\n\n- Keep easy easy\n\n| Day | Ride |\n|---|---|\n| Tue | **Sweet Spot** |"))
    for n, e in enumerate(S["events"]):
        e["id"] = 1000 + n
        if e["category"] == "WORKOUT":
            e.update(description="- 10m 55%\n- 40m 90%", icu_training_load=70, workout_doc={"steps": [{"duration": 600, "power": 55}, {"duration": 2400, "power": 90}]}, color="blue")
    S.update(fail=None, next=5000)
    S.update(mode="ok", log=[], data={
        str(d - datetime.timedelta(5)): {"injury": 3, "mood": 1},
        str(d - datetime.timedelta(3)): {"fatigue": 1, "soreness": 2, "stress": 3, "mood": 4, "motivation": 1, "injury": 2},
    })
    for n in range(-300, 190):
        S["data"].setdefault(str(d + datetime.timedelta(n)), {}).update({"ctl": 45 + (n % 40) / 8 + n / 40, **({"hrv": 80 + n % 5 * 3, "restingHR": 50 + n % 3, "sleepSecs": 26000} if n <= 0 else {})})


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
            if what[0] == "fail": S["fail"] = what[1]                                   # Intervals refuses changes to this one
            if what[0] == "lose": S["lose"] = what[1]                                   # it changes, but the answer is lost
            if what[0] == "rename": next(e for e in S["events"] if e["id"] == int(what[1])).update(name=what[2].replace("%20", " "))
            if what[0] == "elsewhere": next(e for e in S["events"] if e["id"] == int(what[1])).update(start_date_local=what[2] + "T00:00:00")
            return self.out(200, S.get(what[0]))
        if p.path == "/v1/forecast":
            d, n = datetime.date.today() - datetime.timedelta(2), 24 * 18
            return self.out(200, {"hourly": {"time": [f"{d + datetime.timedelta(i // 24)}T{i % 24:02}:00" for i in range(n)], "temperature_2m": [30 + i // 24 for i in range(n)], "wind_speed_10m": [12] * n, "wind_gusts_10m": [20] * n,
                "precipitation": [0] * n, "snowfall": [0] * n, "precipitation_probability": [5] * n, "weather_code": [1] * n}})
        if self.blocked(): return
        if "/events/" in p.path:
            return self.one(lambda e: self.out(200, e))
        q = parse_qs(p.query)
        lo, hi = q["oldest"][0], q["newest"][0]
        what = p.path.rsplit("/", 1)[1]
        if what != "wellness":
            keep = q["fields"][0].split(",") if "fields" in q else [k for r in S[what] for k in r]
            return self.out(200, [{k: v for k, v in r.items() if k in keep} for r in S[what] if lo <= r["start_date_local"][:10] <= hi and r.get("category") in q.get("category", [r.get("category")])])
        self.out(200, [{"id": d, "restingHR": 50, **v} for d, v in sorted(S["data"].items()) if lo <= d <= hi])

    def one(self, then):
        e = next((e for e in S["events"] if str(e["id"]) == self.path.rsplit("/", 1)[1]), None)
        if not e: return self.out(404, {})
        if self.command != "GET" and S["fail"] == str(e["id"]): return self.out(500, {})
        if self.command != "GET" and S.get("lose") == str(e["id"]):
            S["lose"] = None
            keep, self.out = self.out, lambda *a: None
            then(e)
            self.out = keep
            return self.out(500, {})
        then(e)

    def do_DELETE(self):
        if self.blocked(): return
        self.one(lambda e: (S["events"].remove(e), self.out(200, {})))

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        if self.blocked(): return
        S["log"][-1] += " " + json.dumps(body)
        S["next"] += 1
        S["events"].append({**body, "id": S["next"]})
        if S.get("lose") == "new":
            S["lose"] = None
            return self.out(500, {})
        self.out(200, S["events"][-1])

    def do_PUT(self):
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        if self.blocked(): return
        S["log"][-1] += " " + json.dumps(body)
        if "/events/" in self.path:
            return self.one(lambda e: (e.update(body), self.out(200, e)))
        d = self.path.rsplit("/", 1)[1]
        rec = S["data"].setdefault(d, {})
        if S["mode"] != "ignore": rec.update(body)
        self.out(200, {"id": d, **rec})

    def log_message(self, *a): pass


reset()


def server():
    """Wrangler runs a copy, so nothing lands in this folder and the forecast can be made up too."""
    d = pathlib.Path(tempfile.mkdtemp(prefix="wellness-"))
    for name in ("app", "server"):
        shutil.copytree(ROOT / name, d / name)
    shutil.copy(ROOT / "wrangler.json", d)
    for f in [*(d / "app").glob("*.js"), d / "app/index.html", d / "app/_headers"]:
        f.write_bytes(f.read_bytes().replace(b"https://api.open-meteo.com", b"http://localhost:8766"))
    salt = b"0123456789abcdef"
    (d / "env").write_text(f"INTERVALS=http://127.0.0.1:8766\nINTERVALS_KEY=fake\nSAVING={os.environ.get('SAVING', 'on')}\nPERSONAL={{\"places\":{{\"Hometown\":[1,2],\"Lakeside\":[3,4]}},\"times\":[840,600,840,600,840,660,660],\"fixed\":[\"Road trip\"]}}\nPASSCODE_HASH={salt.hex()}.{hashlib.pbkdf2_hmac('sha256', b'fake', salt, 10000).hex()}\n")
    env = {**os.environ, "PATH": r"C:\Program Files\nodejs;" + os.environ["PATH"], "CI": "1", "WRANGLER_SEND_METRICS": "false"}
    return subprocess.Popen("npx --yes wrangler@4 dev --port 8765 --ip 127.0.0.1 --env-file env", cwd=d, env=env, shell=True, stdin=subprocess.DEVNULL, stdout=open(d / "log", "w"), stderr=subprocess.STDOUT), d


if __name__ == "__main__":
    threading.Thread(target=ThreadingHTTPServer(("127.0.0.1", 8766), Api).serve_forever, daemon=True).start()
    p, d = server()
    for _ in range(120):
        try:
            urllib.request.urlopen("http://127.0.0.1:8765/", timeout=2)
            break
        except OSError:
            time.sleep(.5)
    else:
        sys.exit((d / "log").read_text())
    print("http://localhost:8765", flush=True)
    p.wait()
