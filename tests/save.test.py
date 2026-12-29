"""Saving and Undo against the made-up Intervals. Run: python tests/save.test.py"""
import copy, datetime, http.client, json, os, pathlib, subprocess, sys
HERE = pathlib.Path(__file__).resolve().parent
EPOCH = datetime.date(1970, 1, 1)
today = datetime.date.today()
MON = (today - EPOCH).days - today.weekday() + 14
bad = 0


def ask(method, path, body=None, port=8765):
    c = http.client.HTTPConnection("127.0.0.1", port, timeout=60)
    c.request(method, path, None if body is None else json.dumps(body), {"Host": f"localhost:{port}", "Cookie": me, "Origin": "http://localhost:8765", "Content-Type": "application/json"})
    r = c.getresponse()
    return r.status, json.loads(r.read() or "null"), r.headers


def check(name, got, want):
    global bad
    if got != want:
        bad += 1
        print(f"FAIL {name}:\n   {got!r}\n   wanted {want!r}")


ctl = lambda p: ask("GET", "/_" + p, port=8766)[1]
iso = lambda n: str(EPOCH + datetime.timedelta(n))
events = lambda: {e["id"]: e for e in ctl("events")}
def seen():
    ev = [e for e in ctl("events") if iso(MON) <= e["start_date_local"][:10] <= iso(MON + 6)]
    return [json.dumps([str(e["id"]), e["category"], e["start_date_local"], e.get("name"), e.get("indoor"), e.get("moving_time"), e.get("time_target")], separators=(",", ":")) for e in ev]
save = lambda changes, first=None, **k: ask("POST", "/api/plan/save", {"today": str(today), "first": MON if first is None else first, "changes": changes, "seen": seen(), **k})
undo = lambda i: ask("POST", "/api/plan/undo", {"today": str(today), "id": i})
writes = lambda: [l for l in ctl("log") if l.split()[0] != "GET"]
states = lambda r: [(i["name"], i["did"], i["state"], i["why"], i["altered"]) for i in r[1]["items"]]


def run(mode):
    global me
    me = ""
    p = subprocess.Popen([sys.executable, "-B", str(HERE / "fake_intervals.py")], stdout=subprocess.PIPE, env={**os.environ, "SAVING": mode})
    try:
        assert p.stdout.readline(), "server did not start"
        s, r, _ = ask("POST", "/api/plan/save", {})
        check("signed out", s, 401)
        me = ask("POST", "/api/sign-in", {"passcode": "fake"})[2]["Set-Cookie"].split(";")[0]
        (everything if mode == "on" else only_test)(mode)
        check("the lock is let go", save([])[0], 400 if mode == "on" else 400 if mode == "test" else 403)
    finally:
        subprocess.run(["taskkill", "/T", "/F", "/PID", str(p.pid)], capture_output=True)


def only_test(mode):
    ids = {e["name"]: i for i, e in events().items() if e.get("name")}
    r = save([{"id": ids["Z2 made up"], "drop": True}])
    check(mode + " refuses", (r[0], r[1], writes()), (403, {"why": mode}, []))
    if mode == "test":
        ctl(f"rename/{ids['Sweet Spot made up']}/Plan%20test")
        t, z = ids["Sweet Spot made up"], ids["Z2 made up"]
        r = save([{"id": t, "day": MON}, {"id": z, "day": MON + 1}])
        check("the test workout and a real ride together", (r[0], r[1], writes()), (403, {"why": "test"}, []))
        before = copy.deepcopy(events())
        r = save([{"id": t, "day": MON}])
        check("the test workout alone", (r[0], states(r)[0][2]), (200, "saved"))
        undo(r[1]["id"])
        r = save([{"id": t, "drop": True}])
        undo(r[1]["id"])
        after = events()
        check("no other event touched by move, undo, drop, undo", {i: e for i, e in after.items() if i in before and i != t}, {i: e for i, e in before.items() if i != t})
        check("every write named the test workout", [l for l in writes() if f"/events/{t}" not in l and not (l.startswith("POST /events ") and "Plan test" in l)], [])


def everything(_):
    start = copy.deepcopy(events())
    ids = {e["name"]: i for i, e in start.items() if e.get("name")}
    ss, z2, club, long, short = (ids[n] for n in ("Sweet Spot made up", "Z2 made up", "Club Fast Ride", "Long Ride made up", "Z2 short made up"))
    # refused, with nothing written
    for name, args, want in [
        ("nothing", ([],), 400), ("another field", ([{"id": ss, "moving_time": 60}],), 400), ("drop and move", ([{"id": ss, "drop": True, "day": MON}],), 400), ("outside the week", ([{"id": ss, "day": MON + 7}],), 400),
        ("same workout twice", ([{"id": ss, "day": MON}, {"id": ss, "drop": True}],), 400), ("a path for an id", ([{"id": "../wellness", "drop": True}],), 400), ("not a Monday", ([{"id": ss, "day": MON + 3}], MON + 1), 400), ("a past week", ([{"id": ss, "day": MON - 28}], MON - 28), 400),
        ("a target", ([{"id": next(i for i, e in start.items() if e["category"] == "TARGET" and e["start_date_local"][:10] == iso(MON)), "drop": True}],), 400),
        ("a workout from another week", ([{"id": ids["Made-up workout 1"], "drop": True}],), 400), ("a race", ([{"id": ids["Made-up race"], "drop": True}],), 400), ("text for indoor", ([{"id": ss, "indoor": "yes"}],), 400)]:
        check("refuses " + name, save(*args)[0], want)
    check("nothing written", (writes(), events() == start), ([], True))
    old = seen()
    ctl(f"elsewhere/{z2}/{iso(MON + 4)}")
    r = save([{"id": ss, "day": MON}], seen=old)
    check("changed somewhere else", (r[0], r[1], writes()), (409, {"why": "changed"}, []))
    ctl(f"elsewhere/{z2}/{iso(MON + 2)}")
    # a move, a drop, indoors and a club ride that keeps its time
    r = save([{"id": ss, "day": MON}, {"id": short, "drop": True}, {"id": long, "indoor": True}, {"id": club, "day": MON + 4}])
    check("saves", (r[0], r[1]["checked"], states(r)), (200, True, [("Sweet Spot made up", "Tue to Mon", "saved", "", []), ("Z2 short made up", "dropped", "saved", "", []), ("Long Ride made up", "indoors", "saved", "", []), ("Club Fast Ride", "Thu to Fri", "saved", "", [])]))
    want = copy.deepcopy(start)
    del want[short]
    want[ss].update(start_date_local=iso(MON) + "T00:00:00", end_date_local=iso(MON + 1) + "T00:00:00")
    want[long]["indoor"] = True
    want[club].update(start_date_local=iso(MON + 4) + "T17:10:00", end_date_local=iso(MON + 5) + "T00:00:00")
    check("only that changed, steps and load kept", events(), want)
    check("moves update, never remake", sorted(l.split()[0] for l in writes()), ["DELETE", "PUT", "PUT", "PUT"])
    last = ask("GET", f"/api/week?today={today}&weeks=12")[1]["last"]
    check("remembered for later", (last["undo"], len(last["items"]), "description" in json.dumps(last)), (True, 4, False))
    check("undo of the wrong one", undo(last["id"] + 1)[0], 409)
    r = undo(last["id"])
    check("undo", [i[2] for i in states(r)], ["undone"] * 4)
    got, new = events(), max(events())
    back = got.pop(new)
    want = copy.deepcopy(start)
    gone = want.pop(short)
    want[long]["indoor"] = None
    check("undo puts all of it back", (got, {**back, "id": 0}), (want, {**gone, "id": 0}))
    n = len(writes())
    check("undo twice does nothing", (undo(last["id"])[0], len(writes())), (200, n))
    # half fails
    ctl(f"fail/{z2}")
    r = save([{"id": ss, "day": MON}, {"id": z2, "day": MON + 1}])
    check("half fails", [(i[0], i[2]) for i in states(r)], [("Sweet Spot made up", "saved"), ("Z2 made up", "failed")])
    ctl("fail/none")
    check("undo of the half", [(i[0], i[2]) for i in states(undo(r[1]["id"]))], [("Sweet Spot made up", "undone"), ("Z2 made up", "failed")])
    check("back again", events()[ss], start[ss])
    # the answer is lost but it worked
    ctl(f"lose/{ss}")
    check("a lost answer is checked", states(save([{"id": ss, "day": MON}]))[0][2], "saved")
    # changed since: leave it alone
    i = ask("GET", f"/api/week?today={today}&weeks=12")[1]["last"]["id"]
    ctl(f"elsewhere/{ss}/{iso(MON + 3)}")
    check("undo leaves what changed since", (states(undo(i))[0][3], events()[ss]["start_date_local"][:10]), ("changed", iso(MON + 3)))
    # remaking a dropped one: a lost answer must not make two
    i = save([{"id": z2, "drop": True}])[1]["id"]
    ctl("lose/new")
    undo(i)
    undo(i)
    check("never made twice", len([e for e in events().values() if e.get("name") == "Z2 made up"]), 1)
    ctl("mode/500")
    n = len(writes())
    check("Intervals down", (save([{"id": ss, "day": MON}], seen=[])[0], len(writes())), (502, n))
    ctl("mode/ok")


for m in sys.argv[1:] or ["on", "test", "off"]:
    run(m)
print(f"{bad} failed" if bad else "saving: all passed")
sys.exit(bool(bad))
