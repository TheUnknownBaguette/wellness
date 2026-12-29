"""What the server refuses. Run: python tests/server.test.py (starts its own copy; needs Node)"""
import http.client, json, pathlib, subprocess, sys
HERE = pathlib.Path(__file__).resolve().parent
p = subprocess.Popen([sys.executable, "-B", str(HERE / "fake_intervals.py")], stdout=subprocess.PIPE)
bad = 0


def ask(method, path, body=None, cookie=None, port=8765, **headers):
    c = http.client.HTTPConnection("127.0.0.1", port, timeout=20)
    h = {"Host": f"localhost:{port}", **({"Cookie": cookie} if cookie else {})}
    if method != "GET":
        h |= {"Origin": "http://localhost:8765", "Content-Type": "application/json"}
    h |= {k.replace("_", "-"): v for k, v in headers.items()}
    c.request(method, path, None if body is None else body if isinstance(body, str) else json.dumps(body), {k: v for k, v in h.items() if v is not None})
    r = c.getresponse()
    text = r.read().decode("utf-8", "replace")
    return r.status, text, r.headers


def check(name, got, want):
    global bad
    if got != want:
        bad += 1
        print(f"FAIL {name}: {got!r}, wanted {want!r}")


try:
    assert p.stdout.readline(), "server did not start"
    import datetime
    today = str(datetime.date.today())
    week, day = f"/api/week?today={today}&weeks=12", f"/api/day?date={today}"
    save = {"date": today, "fields": {"fatigue": 2}}
    log = lambda: json.loads(ask("GET", "/_log", port=8766)[1])
    for m, u, b in (("GET", week, None), ("GET", day, None), ("PUT", "/api/day", save), ("GET", "/api/anything", None)):
        s, t, _ = ask(m, u, b)
        check(f"signed out {m} {u}", (s, t), (401, "{}"))
        check(f"made-up cookie {m} {u}", ask(m, u, b, cookie="__Host-wellness=" + "a" * 64)[0], 401)
    check("nothing reached Intervals", log(), [])
    check("wrong passcode", ask("POST", "/api/sign-in", {"passcode": "nope"})[0], 401)
    check("passcode from another site", ask("POST", "/api/sign-in", {"passcode": "fake"}, Origin="https://evil.example")[0], 403)
    s, t, h = ask("POST", "/api/sign-in", {"passcode": " FA-KE "})
    check("sign in, dashes and capitals don't matter", (s, t), (200, "{}"))
    set_cookie = h["Set-Cookie"]
    for part in ("HttpOnly", "Secure", "SameSite=Strict", "Path=/", "Max-Age=7776000"):
        check("cookie " + part, part in set_cookie, True)
    me = set_cookie.split(";")[0]
    s, t, h = ask("GET", week, cookie=me)
    check("week", (s, sorted(json.loads(t))), (200, ["about", "activities", "events", "last", "notes", "wellness"]))
    check("not kept by anything between", h["Cache-Control"], "no-store")
    check("no key and no single-ride heart rate in it", ("fake" in t.lower().replace("made-up", ""), "heartrate" in t), (False, False))
    s, t, _ = ask("PUT", "/api/day", save, cookie=me)
    check("daily save", (s, json.loads(t)), (200, {"id": today, "fatigue": 2}))
    n = len(log())
    for name, args, want in [
        ("another site", dict(body=save, Origin="https://evil.example"), 403), ("no origin", dict(body=save, Origin=None), 403), ("a plain form", dict(body="x=1", Content_Type="application/x-www-form-urlencoded"), 403),
        ("another field", dict(body={"date": today, "fields": {"weight": 60}}), 400), ("a field beside a good one", dict(body={"date": today, "fields": {"fatigue": 2, "ctl": 1}}), 400), ("out of range", dict(body={"date": today, "fields": {"fatigue": 5}}), 400),
        ("nothing", dict(body={"date": today, "fields": {}}), 400), ("a path for a date", dict(body={"date": "../events/1", "fields": {"fatigue": 1}}), 400), ("a day that isn't", dict(body={"date": "2026-02-31", "fields": {"fatigue": 1}}), 400),
        ("next year", dict(body={"date": "2099-01-01", "fields": {"fatigue": 1}}), 400), ("not json", dict(body="{"), 400), ("null", dict(body="null"), 400), ("far too much", dict(body=" " * 30000), 413)]:
        check("save from " + name, ask("PUT", "/api/day", cookie=me, **args)[0], want)
    for m, u in (("GET", "/api/week?today=2020-01-01&weeks=12"), ("GET", f"/api/week?today={today}&weeks=9999"), ("GET", f"/api/week?today={today}&weeks=1.5"), ("GET", "/api/day?date=x"), ("GET", "/api/day")):
        check(u, ask(m, u, cookie=me)[0], 400)
    for m, u in (("PUT", "/api/week"), ("DELETE", "/api/day"), ("POST", "/api/events"), ("GET", "/api/events"), ("GET", "/api/constructor"), ("GET", "/api/wellness")):
        check(f"no such thing {m} {u}", ask(m, u, None if m == "GET" else {}, cookie=me)[0], 404)
    check("none of those reached Intervals", len(log()), n)
    ask("GET", "/_mode/500", port=8766)
    check("Intervals down", ask("GET", week, cookie=me)[:2], (502, "{}"))
    ask("GET", "/_mode/ok", port=8766)
    s, t, h = ask("GET", "/")
    check("page", (s, "noindex" in h["X-Robots-Tag"], "frame-ancestors 'none'" in h["Content-Security-Policy"]), (200, True, True))
    for u in ("/server/worker.js", "/wrangler.json", "/env", "/_headers", "/tests/fake_intervals.py"):
        check("not served " + u, ask("GET", u)[0], 404)
    check("sign out", ask("POST", "/api/sign-out", {}, cookie=me)[0], 200)
    check("the old cookie is dead", ask("GET", day, cookie=me)[0], 401)
    codes = [ask("POST", "/api/sign-in", {"passcode": "guess"})[0] for _ in range(10)]
    check("guessing", (codes[0], codes[-1], 429 in codes), (401, 429, True))
    check("even the right one waits", ask("POST", "/api/sign-in", {"passcode": "fake"})[0], 429)
    print(f"{bad} failed" if bad else "server: all passed")
finally:
    subprocess.run(["taskkill", "/T", "/F", "/PID", str(p.pid)] if sys.platform == "win32" else ["kill", str(p.pid)], capture_output=True)
sys.exit(bool(bad))
