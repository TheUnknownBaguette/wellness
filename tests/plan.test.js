// Rules of the Plan page, on made-up data. Run: node tests/plan.test.js
"use strict";
const assert = require("assert"), Week = require("../app/week.js"), Plan = require("../app/plan.js");
const MON = Week.num("2027-01-25"), TODAY = MON - 1;                       // planning on the Sunday before
const d = k => Week.iso(MON + k);
let ids = 0;
const event = (category, k, name, more = {}) => ({ id: ++ids, category, name, type: "Ride", start_date_local: d(k) + "T00:00:00", end_date_local: d(k + 1) + "T00:00:00", ...more });
const work = (k, name, mins, more) => event("WORKOUT", k, name, { moving_time: mins * 60, ...more });
/** Tue hard, Wed and Thu easy, Sat long, Sun easy. */
const usual = () => [work(1, "Sweet Spot 3x12", 75), work(2, "Z2 1h30", 90), work(3, "Z2 1h", 60), work(5, "Long Ride 2h30", 150), work(6, "Z2 1h15", 75)];
const see = (events, draft = {}, today = TODAY, activities = []) => Plan.week({ events, activities, wellness: [], about: { fixed: ["Road Trip"] } }, MON, today, { ...Plan.empty(), ...draft });
/** The week after taking the suggestion, as "Tue Sweet Spot 3x12". */
function after(events, busy = [], outside = {}, draft = {}) {
  const full = { ...Plan.empty(), ...draft, busy: busy.map(k => MON + k) }, w = see(events, full), s = Plan.suggest(w, Object.fromEntries(Object.entries(outside).map(([k, v]) => [MON + Number(k), v])));
  if (!s) return null;
  const n = see(events, { ...full, moves: { ...full.moves, ...s.moves }, drop: [...full.drop, ...s.drop] });
  return { on: n.days.flatMap(x => x.items.map(i => `${Plan.wd3(x.n)} ${i.name}`)), dropped: n.items.filter(i => i.dropped).map(i => i.name), notes: Plan.notes(n), changed: s.changed, week: n };
}
const tests = {
  "hard and easy by name, and your own say"() {
    for (const n of ["Sweet Spot 3x12", "Threshold 4x10", "Climbing Efforts 4x8", "VO2 5x3", "Surges", "FTP Test 20 min", "IC Fast Ride", "Wild Card WNR"]) assert.ok(Plan.isHard(n), n);
    for (const n of ["Z2 1h30", "Long Ride 3h", "IC Fast Ride (hold back)", "IC Social Ride", "Easy Spin 45m"]) assert.ok(!Plan.isHard(n), n);
    const e = work(1, "Sweet Spot", 60); assert.strictEqual(see([e], { hard: { [e.id]: false } }).items[0].hard, false);
  },
  "a good week is left alone"() { const a = after(usual()); assert.strictEqual(a.changed, false); assert.deepStrictEqual(a.notes, []); },
  "one busy day moves one ride"() {
    const a = after(usual(), [2]); assert.deepStrictEqual(a.dropped, []); assert.ok(!a.on.some(x => x.startsWith("Wed"))); assert.deepStrictEqual(a.notes, []);
    assert.strictEqual(a.on.filter(x => !usual().some((u, i) => x === ["Tue", "Wed", "Thu", "Sat", "Sun"][i] + " " + u.name)).length, 1);
  },
  "three busy days drop the shortest easy ride, never the hard or long one"() {
    const a = after(usual(), [1, 2, 3]); assert.deepStrictEqual(a.dropped, ["Z2 1h"]); assert.ok(a.on.includes("Sat Long Ride 2h30") && a.on.some(x => x.endsWith("Sweet Spot 3x12"))); assert.deepStrictEqual(a.notes, []);
  },
  "a club ride on a busy day is pointed out and left"() {
    const e = [...usual().slice(0, 2), work(3, "IC Fast Ride", 100, { start_date_local: d(3) + "T17:10:00" }), work(5, "Long Ride", 150)], a = after(e, [3]);
    assert.ok(a.on.includes("Thu IC Fast Ride")); assert.deepStrictEqual(a.notes, ["IC Fast Ride is on Thursday, a busy day. It has a set time, so that one is up to you."]);
  },
  "two club rides back to back are fine as planned, but nothing hard is put beside them"() {
    const club = (k, n) => work(k, n, 90, { start_date_local: d(k) + "T17:30:00" }), e = [club(2, "Wild Card WNR"), club(3, "IC Fast Ride"), work(6, "Z2 1h40", 100)];
    assert.deepStrictEqual(Plan.notes(see(e)), []); assert.deepStrictEqual(after([...e, work(1, "Threshold", 75)]).dropped, ["Threshold"]);
  },
  "rides alone may move whatever their start time, others with a time never do"() {
    const at = (k, n, t) => work(k, n, 60, { start_date_local: d(k) + `T${t}:00` });
    for (const n of ["Endurance Z2: Outdoor 2h", "Sweet Spot 3x10", "Easy Spin + Openers", "Recovery: Z2 + Openers", "Long Ride + Tempo", "FTP Test: 20 min"]) assert.strictEqual(see([at(2, n, "10:00")]).items[0].fixed, "", n);
    for (const n of ["IC Fast Ride (hold back)", "IC Social Ride + Openers", "Wild Card WNR", "IC FD Ride", "New Year Fun Ride", "Easy Group Spin", "Town to Town Tempo Pulls"]) assert.strictEqual(see([at(2, n, "10:00")]).items[0].fixed, "time", n);
    const a = after([at(2, "Endurance Z2: Outdoor 2h", "12:00"), at(4, "New Year Fun Ride", "09:30")], [2, 4]);
    assert.ok(!a.on.some(x => x.startsWith("Wed")) && a.on.includes("Fri New Year Fun Ride")); assert.strictEqual(a.notes.length, 1);
    assert.strictEqual(a.week.items[0].start, 720);                                                                                         // it keeps its time
  },
  "a trip never moves"() { const a = after([work(5, "Road trip day 1 (dates TBC)", 180), work(1, "Z2", 60)], [5]); assert.ok(a.on.some(x => x === "Sat Road trip day 1 (dates TBC)")); assert.strictEqual(a.notes.length, 1); },
  "a week with a race: the day before is easy or off"() {
    const e = [work(2, "Z2 1h", 60), work(4, "Threshold 3x10", 75), event("RACE_B", 5, "Rough one 100K")]; assert.deepStrictEqual(Plan.notes(see(e)), ["Hard ride the day before Rough one 100K"]);
    const a = after(e); assert.deepStrictEqual(a.notes, []); assert.deepStrictEqual(a.dropped, []); assert.ok(!a.on.some(x => x.startsWith("Fri T") || x.startsWith("Sat")));
  },
  "a week with an FTP test"() {
    const e = [work(1, "Z2 1h", 60), work(4, "Sweet Spot 2x12", 60), work(5, "FTP Test 20 min", 60), work(6, "Z2 2h", 120)]; assert.deepStrictEqual(Plan.notes(see(e)), ["Two hard days in a row"]);
    const a = after(e); assert.deepStrictEqual(a.notes, []); assert.deepStrictEqual(a.dropped, []);
  },
  "never more than two hard rides"() { const e = [work(0, "Threshold", 75), work(2, "Sweet Spot", 60), work(4, "VO2", 70), work(5, "Long Ride", 150)]; assert.deepStrictEqual(Plan.notes(see(e)), ["Three hard rides this week"]); const a = after(e); assert.deepStrictEqual(a.dropped, ["Sweet Spot"]); assert.deepStrictEqual(a.notes, []); },
  "always a day off"() { const e = [0, 1, 2, 3, 4, 5, 6].map(k => work(k, "Z2 " + (60 + k), 60 + k)); assert.deepStrictEqual(Plan.notes(see(e)), ["No day off this week"]); assert.deepStrictEqual(after(e).dropped, ["Z2 60"]); },
  "the long ride: Saturday, or Sunday when that's busy or much better"() {
    const e = [work(2, "Long Ride", 180)]; assert.deepStrictEqual(after(e).on, ["Sat Long Ride"]); assert.deepStrictEqual(after(e, [5]).on, ["Sun Long Ride"]);
    assert.deepStrictEqual(after(e, [], { 5: false, 6: true }).on, ["Sun Long Ride"]); assert.deepStrictEqual(after(e, [], { 5: true, 6: true }).on, ["Sat Long Ride"]); assert.deepStrictEqual(after(e, [], { 5: false }).on, ["Sat Long Ride"]);
  },
  "easy rides go to good days, hard and indoor ones don't mind"() {
    const o = { 0: true, 1: false, 2: false, 3: true, 4: true, 5: true, 6: true };
    assert.ok(!after([work(2, "Z2 1h", 60)], [], o).on.includes("Wed Z2 1h")); assert.strictEqual(after([work(2, "Threshold", 60)], [], o).changed, false); assert.strictEqual(after([work(2, "Z2 1h", 60, { indoor: true })], [], o).changed, false);
  },
  "nothing lands in the past, and a ride already done holds its day"() {
    const e = [work(0, "Z2 old", 60), work(2, "Z2 1h", 60), work(3, "Z2 1h30", 90)], done = [{ id: "r", type: "Ride", source: "GARMIN_CONNECT", name: "Done", start_date_local: d(2) + "T08:00:00", moving_time: 3600 }];
    const w = see(e, { busy: [MON + 3] }, MON + 2, done); assert.deepStrictEqual(w.items.map(i => i.name), ["Z2 1h30"]);                    // Monday's isn't mentioned, today's is ridden
    const s = Plan.suggest(w); assert.ok(Object.values(s.moves).every(n => n > MON + 2)); assert.strictEqual(w.minutes, 150);
  },
  "a holiday week has no target and no suggestions"() {
    const e = [...usual(), event("HOLIDAY", 0, "Away", { end_date_local: d(7) + "T00:00:00" }), event("TARGET", 0, "Weekly", { time_target: 28800 })], w = see(e);
    assert.deepStrictEqual([w.away, w.target, Plan.suggest(w), w.items.length], [true, null, null, 0]); assert.ok(w.days.every(x => x.off === "Holiday"));
    const part = see([...usual(), event("SICK", 0, "Sick", { end_date_local: d(2) + "T00:00:00" })]); assert.deepStrictEqual([part.days[1].off, part.items.length], ["Sick", 4]);
    assert.ok(Object.values(Plan.suggest(part).moves).every(n => n >= MON + 2));
  },
  "a week with no plan"() { const w = see([]); assert.deepStrictEqual([w.minutes, w.target, Plan.notes(w), Plan.changes(w), Plan.suggest(w).changed], [0, null, [], [], false]); },
  "target and total"() { const w = see([...usual(), event("TARGET", 0, "Weekly", { time_target: 28800 })]); assert.deepStrictEqual([w.minutes, w.target], [450, 480]); },
  "what will change, in words"() {
    const e = usual(), id = k => String(e[k].id);
    assert.deepStrictEqual(Plan.changes(see(e, { moves: { [id(0)]: MON + 2 }, drop: [id(2)], indoor: { [id(3)]: true } })).map(c => c.text), ["Sweet Spot 3x12: Tue to Wed.", "Z2 1h: dropped.", "Long Ride 2h30: indoors."]);
    assert.deepStrictEqual(Plan.changes(see(e, { moves: { [id(0)]: MON + 1 }, busy: [MON], hard: { [id(1)]: true } })), []);                 // back where it was, and what stays on the phone
  },
  "breaking a rule by hand gives one calm line"() { const e = usual(); assert.deepStrictEqual(Plan.notes(see([...e, work(0, "Threshold", 60)])), ["Two hard days in a row"]); assert.ok(Plan.notes(see(e, { moves: { [e[0].id]: MON + 2 } })).includes("Two rides on Wednesday")); },
  "a plan changed somewhere else lets go of only what it touched"() {
    const e = usual(), [a, b, c] = e.map(x => String(x.id)), draft = { ...Plan.empty(), busy: [MON], moves: { [a]: MON + 3, [b]: MON + 4 }, drop: [c], base: { [a]: e[0].start_date_local, [b]: e[1].start_date_local, [c]: e[2].start_date_local } };
    assert.deepStrictEqual(Plan.settle(draft, { events: e }, MON, TODAY), { draft, lost: 0 });
    const now = e.map(x => (String(x.id) === a ? { ...x, start_date_local: d(4) + "T00:00:00" } : x)).filter(x => String(x.id) !== c), s = Plan.settle(draft, { events: now }, MON, TODAY);
    assert.deepStrictEqual([s.lost, s.draft.moves, s.draft.drop, s.draft.busy], [2, { [b]: MON + 4 }, [], [MON]]);
    assert.strictEqual(Plan.settle(draft, { events: e }, MON, MON + 4).lost, 3);                                                              // too late now
  },
  "the forecast at ride time"() {
    const time = [], n = 24 * 5; for (let i = 0; i < n; i++) time.push(`${d(-2 + Math.floor(i / 24))}T${String(i % 24).padStart(2, "0")}:00`);
    const go = (f, day = MON, start = 840, len = 90) => { const h = { time, temperature_2m: Array(n).fill(50), wind_speed_10m: Array(n).fill(10), wind_gusts_10m: Array(n).fill(18), precipitation: Array(n).fill(0), snowfall: Array(n).fill(0), precipitation_probability: Array(n).fill(5), weather_code: Array(n).fill(1) }; f && f(h, 48 + 14); return Plan.weather({ hourly: h }, day, start, len); };
    assert.deepStrictEqual(go(), { good: true, at: "2 PM", text: "50°F, wind 10 mph", verdict: "good outside", ice: "" });
    assert.strictEqual(go((h, i) => { h.temperature_2m[i + 1] = 35; }).good, true); assert.strictEqual(go((h, i) => { h.temperature_2m[i + 1] = 34; }).good, false);
    assert.strictEqual(go((h, i) => { h.wind_speed_10m[i] = 20; }).verdict, "ride inside"); assert.strictEqual(go((h, i) => { h.wind_gusts_10m[i] = 31; }).text, "50°F, wind 10 mph, gusts 31");
    assert.deepStrictEqual([go((h, i) => { h.weather_code[i] = 66; }).text, go((h, i) => { h.weather_code[i] = 73; }).good, go((h, i) => { h.precipitation_probability[i] = 60; }).text], ["50°F, wind 10 mph, freezing rain", false, "50°F, wind 10 mph, rain 60%"]);
    assert.deepStrictEqual([go((h, i) => { h.snowfall[i - 30] = 1; }).ice, go((h, i) => { h.precipitation[i - 20] = .1; h.temperature_2m[i - 8] = 30; }).ice, go((h, i) => { h.precipitation[i - 8] = .1; h.temperature_2m[i - 20] = 30; }).ice], ["check for ice", "check for ice", ""]);
    assert.strictEqual(go(null, MON + 9), null); assert.strictEqual(go((h, i) => { h.temperature_2m.fill(null); }), null); assert.strictEqual(go((h, i) => { h.temperature_2m[i + 9] = 10; }).good, true);
  },
  "the check-in is text, whatever is in it"() {
    const note = (k, name, description) => ({ id: ++ids, category: "NOTE", name, description, start_date_local: d(k) + "T00:00:00" });
    const b = Plan.checkin([note(-1, "Weekly check-in", "## Good week\n\nYou rode **6 h**.\nNice.\n- one\n- <img src=x onerror=alert(1)>\n\n| Day | Ride |\n|---|---|\n| Tue | **SS** |"), note(-3, "Weekly check-in", "older"), note(-1, "Other", "no")], TODAY).blocks;
    assert.deepStrictEqual(b.map(x => x.kind), ["h", "p", "li", "li", "table"]); assert.deepStrictEqual(b[1].words, [["You rode ", false], ["6 h", true], [".", false], [" ", false], ["Nice.", false]]);
    assert.deepStrictEqual(b[3].words, [["<img src=x onerror=alert(1)>", false]]); assert.strictEqual(b[4].rows.length, 2);
    assert.strictEqual(Plan.checkin([note(-8, "Weekly check-in", "old")], TODAY), null);
  },
  "weekends open on the coming week"() { assert.deepStrictEqual([MON + 4, MON + 5, MON + 6, MON + 7].map(Plan.opensOn), [MON, MON + 7, MON + 7, MON + 7]); },
};
let bad = 0;
for (const [name, run] of Object.entries(tests)) { try { run(); } catch (e) { bad++; console.log("FAIL " + name + "\n" + e.stack.split("\n").slice(0, 25).join("\n")); } }
console.log(bad ? `${bad} failed` : `all ${Object.keys(tests).length} passed`); process.exitCode = bad ? 1 : 0;
