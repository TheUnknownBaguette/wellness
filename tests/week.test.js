// Rules of the Weekly page, on made-up data. Run: node tests/week.test.js
"use strict";
const assert = require("assert"), Week = require("../app/week.js");
const TODAY = Week.num("2027-01-28"), MON = Week.monday(TODAY);           // a Thursday; its Monday is Jan 25
const d = n => Week.iso(TODAY + n);
/** 42 nights around 80 and 50, then this week's. */
const nights = (hrv = 80, rhr = 50, n = 7, before = 42, end = 0) => Array.from({ length: 7 + before }, (_, i) => i).filter(i => i >= 7 || i < n)
  .map(i => ({ id: d(end - i), hrv: i < 7 ? hrv : 80 + (i % 3 - 1) * 8, restingHR: i < 7 ? rhr : 50 + (i % 3 - 1) * 2, sleepSecs: 25000 }));
const ride = (id, at, more = {}) => ({ id, type: "Ride", source: "GARMIN_CONNECT", start_date_local: at, moving_time: 3600, elapsed_time: 3700, name: "Tempo", icu_average_watts: 180, icu_training_load: 60, ...more });
const event = (category, a, b, more = {}) => ({ id: category + a, category, start_date_local: a + "T00:00:00", end_date_local: b && b + "T00:00:00", ...more });
const see = (raw, first = MON, today = TODAY) => Week.view({ wellness: [], activities: [], events: [], ...raw }, first, today);
const coming = raw => Week.ahead(raw.events || [], Week.monday(TODAY) + 7, TODAY);                    // what Plan shows about next week
const tests = {
  "a ride with two copies counts once, with the Edge's numbers and the real name"() {
    const v = see({ activities: [ride("a", d(-1) + "T11:01:00", { source: "OAUTH_CLIENT", type: "VirtualRide", name: "MyWhoosh - Hill Reps 2", icu_average_watts: 200, icu_training_load: 80, moving_time: 3700 }), ride("b", d(-1) + "T10:59:00", { name: "Indoor Cycling" })] });
    assert.strictEqual(v.sentence.split(".")[0], "1 hour over 1 ride");
    assert.deepStrictEqual(v.rides, [{ day: "Wed 27", name: "Hill Reps 2", detail: "1 h, 180 W, load 60", url: "https://intervals.icu/activities/b" }]);
  },
  "two real rides on a day stay two"() { assert.strictEqual(see({ activities: [ride("a", d(-1) + "T08:00:00"), ride("b", d(-1) + "T17:00:00")] }).rides.length, 2); },
  "Strava copies and other sports are left out"() {
    assert.strictEqual(see({ activities: [ride("a", d(-1) + "T08:00:00", { source: "STRAVA" }), ride("b", d(-1) + "T08:00:00", { _note: "x" }), ride("c", d(-1) + "T08:00:00", { type: "Run" })] }).rides.length, 0);
  },
  "names the watch made up"() {
    for (const [x, y, want] of [["Springfield Road Cycling", "MyWhoosh - Tempo", "Tempo"], ["Morning Ride", "", "Morning Ride"], ["Ride to school", "Evening Ride", "Ride to school"], ["My Own Title", "Other Title", "My Own Title"], ["Indoor Cycling", "Virtual Ride", "Indoor Cycling"], ["Lunch Ride", "MyWhoosh \u2013 Hills", "Hills"]])
      assert.strictEqual(Week.rides([ride("1", "2027-01-27T10:00:00", { name: x }), ride("2", "2027-01-27T10:00:00", { name: y, source: "OAUTH_CLIENT" })])[0].name, want);
  },
  "late rides stay on their own day, and weeks run Monday to Sunday"() {
    const a = [ride("sun", d(-4) + "T23:50:00"), ride("mon", d(-3) + "T00:10:00")];
    assert.deepStrictEqual(see({ activities: a }).rides.map(r => r.day), ["Mon 25"]); assert.deepStrictEqual(see({ activities: a }, MON - 7).rides.map(r => r.day), ["Sun 24"]);
  },
  "missing numbers are left out, never zero"() { assert.strictEqual(see({ activities: [ride("a", d(-1) + "T08:00:00", { icu_average_watts: null, icu_training_load: undefined })] }).rides[0].detail, "1 h"); },
  "recovery headlines"() {
    const word = (h, r) => { const x = see({ wellness: nights(h, r) }).recovery; return [x.word, x.level]; };
    for (const [h, r, want] of [[80, 50, ["Normal for you", 0]], [110, 40, ["Normal for you", 0]], [80, 60, ["Normal for you", 0]], [70, 50, ["Below your normal", 1]], [70, 40, ["Below your normal", 1]], [70, 60, ["Well below your normal", 2]]]) assert.deepStrictEqual(word(h, r), want, `${h} ${r}`);
  },
  "too few days"() {
    const word = (n, before) => see({ wellness: nights(80, 50, n, before) }).recovery.word;
    assert.deepStrictEqual([word(2, 42), word(3, 42), word(7, 13), word(7, 14)], ["Not enough data yet", "Normal for you", "Not enough data yet", "Normal for you"]);
    assert.strictEqual(see({}).recovery.word, "Not enough data yet"); assert.strictEqual(see({}).recovery.signs[0].missing, "not synced yet"); assert.strictEqual(see({}).recovery.signs[0].value, null);
  },
  "a missing reading today changes nothing"() {
    const full = see({ wellness: nights(82) }).recovery;
    for (const row of [{ id: d(0) }, { id: d(0), hrv: 0, restingHR: 0, sleepSecs: 0 }, { id: d(0), hrv: null, restingHR: 50 }, { id: d(0), hrv: null, restingHR: 90, tempRestingHR: true }]) { const w = nights(82); w[0] = row; assert.deepStrictEqual(see({ wellness: w }).recovery, full); }
  },
  "two kinds of HRV never mix"() { const w = nights(); w[0] = { id: d(0), hrvSDNN: 20 }; assert.strictEqual(see({ wellness: w }).recovery.signs[0].value, "80"); },
  "sick, injured and holiday beat the numbers, on the day that counts"() {
    const go = (list, first) => see({ wellness: nights(70, 60), events: list }, first).recovery;
    for (const [list, want] of [[[event("HOLIDAY", d(-3), d(4)), event("SICK", d(0), d(1))], "Sick"], [[event("INJURED", d(-8), d(1))], "Injured"], [[event("HOLIDAY", d(0), d(1))], "Holiday"], [[event("SICK", d(-8), d(0))], "Well below your normal"]]) assert.strictEqual(go(list).word, want);
    assert.strictEqual(see({ events: [event("SICK", d(-4), d(-3))] }, MON - 7).recovery.word, "Sick");             // that week's Sunday
    assert.ok(see({ events: [event("SICK", d(0), d(1))] }).sentence.endsWith("Marked as sick."));
  },
  "a holiday week hides the target, the plan, load and the chart"() {
    const raw = { wellness: nights().map(w => ({ ...w, ctl: 40 })), activities: [ride("a", d(-1) + "T08:00:00", { submax_fatigue_test: { type: "POWER", status: "GREEN" } })],
      events: [event("HOLIDAY", d(-3), d(4)), event("TARGET", d(-3), d(-2), { time_target: 25200, type: "Ride" }), event("WORKOUT", d(5), null, { name: "Secret plan" })] };
    const v = see(raw); assert.deepStrictEqual([v.off, v.target, v.next ?? null, v.fitness, v.check, v.rides[0].detail], [true, "", null, null, null, "1 h, 180 W"]); assert.ok(!JSON.stringify(v).includes("Secret"));
    const n = coming({ ...raw, events: [event("HOLIDAY", d(4), d(11)), event("WORKOUT", d(5), null, { name: "Secret plan" }), event("TARGET", d(4), d(5), { time_target: 25200 })] });
    assert.deepStrictEqual([n.off, n.target, n.workouts], [true, "", []]);                                          // away next week
    assert.strictEqual(see({ events: [event("HOLIDAY", d(1), d(4))] }).off, false);                                 // not away yet
    assert.strictEqual(see({ events: [event("HOLIDAY", d(-10), d(-7))] }, MON - 7).off, false);                     // home for most of it
  },
  "a week with no rides"() { assert.strictEqual(see({ wellness: nights() }).sentence, "No rides yet this week. Recovery looks normal for you."); assert.ok(see({}, MON - 7).sentence.startsWith("No rides that week.")); assert.strictEqual(see({}).hours, "0"); },
  "a week with no plan"() { const n = coming({}); assert.deepStrictEqual(n, { off: false, target: "", phase: "", workouts: [], race: null }); assert.strictEqual(see({}).target, ""); },
  "next week"() {
    const n = coming({ events: [event("TARGET", d(4), d(5), { time_target: 27000, type: "Ride" }), event("TARGET", d(4), d(5), { time_target: 3600, type: "Run" }), event("WORKOUT", d(6), null, { name: "Long", moving_time: 9000, indoor: false }), event("WORKOUT", d(5), null, { name: "Sweet spot", moving_time: 4500, indoor: true }), event("WORKOUT", d(9), null, { name: "Gym" }),
      event("WORKOUT", d(12), null, { name: "Too far" }), event("PLAN", d(-20), d(10), { name: "Base: easy hours" }), event("RACE_A", d(72), null, { name: "Road Race (date TBC)" }), event("RACE_B", d(-9), null, { name: "Over" })] });
    assert.deepStrictEqual(n, { off: false, target: "7.5 h", phase: "Base: easy hours", race: { name: "Road Race (date TBC)", when: "Apr 10, 10 weeks to go" },
      workouts: [{ day: "Tue 2", name: "Sweet spot", detail: "1 h 15 min, indoors" }, { day: "Wed 3", name: "Long", detail: "2 h 30 min, outdoors" }, { day: "Sat 6", name: "Gym", detail: "" }] });
  },
  "an old week never lists what was planned"() { const v = see({ wellness: nights().map(w => ({ ...w, ctl: 40 })), events: [event("WORKOUT", d(-9), null, { name: "Skipped" }), event("WORKOUT", d(-2), null, { name: "Skipped" })] }, MON - 7); assert.ok(!JSON.stringify(v).includes("Skipped")); assert.strictEqual(v.fitness, null); assert.ok(!JSON.stringify(see({ events: [event("WORKOUT", d(-2), null, { name: "Skipped" })] })).includes("Skipped")); },
  "what was logged, in words"() {
    const felt = list => see({ wellness: list.map((x, i) => ({ id: d(-i), ...x })) }).recovery;
    const r = felt([{ soreness: 3, injury: 2 }, { soreness: 3, injury: 2 }, { soreness: 1, fatigue: 4, injury: 2 }]);
    assert.deepStrictEqual(r.logged, [{ name: "Soreness", text: "High on 2 days, low on 1" }, { name: "Fatigue", text: "Extreme on 1 day" }, { name: "Injury", text: "Niggle on 3 days" }]);
    assert.deepStrictEqual(felt([{}, {}, {}, {}, { injury: 2 }, { injury: 2 }]).logged, []);                        // last week's don't count
    assert.ok(!JSON.stringify(r).includes("coach"));                                                                  // just the facts, no advice
  },
  "the fatigue check is Intervals' own, from whichever copy has it"() {
    const go = (t, more = []) => see({ activities: [ride("a", d(-1) + "T10:59:00"), ride("b", d(-1) + "T11:00:00", { source: "OAUTH_CLIENT", submax_fatigue_test: t }), ...more] }).check;
    assert.deepStrictEqual(go({ type: "POWER", status: "AMBER", final_bpm: 171 }), { word: "Amber", level: 1, date: "Wed Jan 27" });
    for (const s of ["INSUFFICIENT_DATA", null, "SOMETHING_NEW"]) assert.strictEqual(go({ type: "POWER", status: s }).word, "Not enough checks to compare yet");
    for (const t of [null, { type: "NONE" }, { type: "POWER", status: "GREEN", ignore: true }]) assert.strictEqual(go(t), null);
  },
  "fitness uses yesterday until there is a ride, then the projection"() {
    const wellness = Array.from({ length: 200 }, (_, i) => ({ id: d(i - 100), ctl: i })), events = [event("RACE_B", d(30), null, { name: "B" }), event("RACE_A", d(40), null, { name: "A (TBC)" })];
    const f = see({ wellness, events }).fitness; assert.deepStrictEqual([f.now, f.when, f.solid.length, f.solid[83][1], f.dashed[0][1], f.dashed[f.dashed.length - 1][1]], [99, "yesterday", 84, 99, 99, 147]); assert.deepStrictEqual(f.races.map(r => r.name), ["B", "A (TBC)"]);
    assert.strictEqual(see({ wellness, activities: [ride("a", d(0) + "T08:00:00")] }).fitness.when, "today");
    const past = see({ wellness: wellness.slice(0, 101), events }).fitness; assert.strictEqual(past.now, 99);
    const none = see({ wellness: wellness.slice(0, 100), events }).fitness; assert.deepStrictEqual([none.dashed, none.races], [[], []]);   // no projection given: none drawn
  },
  "nothing from a single ride's heart rate gets through"() { assert.ok(!/19[12]|171/.test(JSON.stringify(see({ activities: [ride("a", d(-1) + "T08:00:00", { average_heartrate: 191, max_heartrate: 192, submax_fatigue_test: { type: "POWER", status: "RED", final_bpm: 171 } })] })))); },
  "titles over New Year"() { const t = Week.num("2026-12-29"), v = see({}, Week.monday(t), t); assert.deepStrictEqual([v.title, v.range], ["This week", "Dec 28 to Jan 3"]); assert.strictEqual(see({}, Week.monday(t) - 7, t).title, "Last week"); assert.strictEqual(see({}, Week.monday(t) - 14, t).title, "Week of Dec 14"); },
};
let bad = 0;
for (const [name, run] of Object.entries(tests)) { try { run(); console.log("ok   " + name); } catch (e) { bad++; console.log("FAIL " + name + "\n" + e.message); } }
console.log(bad ? `${bad} failed` : `all ${Object.keys(tests).length} passed`); process.exitCode = bad ? 1 : 0;
