"use strict";
// Turns Intervals.icu's rows into what the Weekly page says. No network, no screen, no clock of its own: today is passed in.
// The cleaning and recovery rules are the desktop Training widget's (toolbox native/src/cyc.rs). Keep the two the same.
// Days are whole numbers, counted from the wall-clock dates Intervals stores. They are never moved between time zones.
const Week = (() => {
  const RIDES = ["Ride", "VirtualRide", "GravelRide", "Cyclocross", "MountainBikeRide"];
  const WD = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
  const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const SLEEP_GOAL = "7:30";

  // ---- days ----
  const time = t => { const p = /^(\d{4})-(\d\d)-(\d\d)(?:T(\d\d):(\d\d)(?::(\d\d))?)?/.exec(t || ""); return p ? Date.UTC(p[1], p[2] - 1, p[3], p[4] || 0, p[5] || 0, p[6] || 0) / 1000 : NaN; };
  const num = t => Math.floor(time(t) / 86400);
  const iso = n => new Date(n * 86400000).toISOString().slice(0, 10);
  const wd = n => (((n + 3) % 7) + 7) % 7;                   // Monday is 0
  const monday = n => n - wd(n);
  const short = n => { const d = new Date(n * 86400000); return `${MON[d.getUTCMonth()]} ${d.getUTCDate()}`; };
  const dayName = n => `${WD[wd(n)]} ${new Date(n * 86400000).getUTCDate()}`;
  const day = r => num(r.start_date_local || r.id);

  // ---- numbers: missing is null, and these are never really zero ----
  const number = v => (typeof v === "number" && Number.isFinite(v) ? v : null);
  const some = v => number(v) || null;
  const mean = v => v.reduce((a, b) => a + b, 0) / v.length;
  const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
  const hours = sec => (sec / 3600).toFixed(1).replace(/\.0$/, "");
  const clock = sec => { const m = Math.round(sec / 60); return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")}`; };
  const length = sec => { const m = Math.round(sec / 60); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ""}`; };
  const join = list => list.filter(Boolean).join(", ");
  const ago = (then, now) => { const m = Math.max(0, (now - then) / 60000); return m < 2 ? "just now" : m < 60 ? `${Math.round(m)} min ago` : m < 2160 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`; };

  // ---- rides, each recording once ----
  const isRide = r => RIDES.includes(r.type);
  function rides(activities) {
    const list = activities.filter(a => !a._note && a.source !== "STRAVA" && isRide(a) && a.start_date_local).sort((a, b) => time(a.start_date_local) - time(b.start_date_local));
    const groups = [];
    for (const a of list) {
      const g = groups.slice(-4).reverse().find(g => g.some(b => same(a, b)));
      if (g) g.push(a); else groups.push([a]);
    }
    return groups.map(merge);
  }
  /** Started within ten minutes of each other, and one was still running when the other began. */
  function same(a, b) {
    const [x, y] = time(b.start_date_local) < time(a.start_date_local) ? [b, a] : [a, b];
    const gap = time(y.start_date_local) - time(x.start_date_local);
    return gap <= 600 && gap < Math.max(number(x.elapsed_time) || 0, number(x.moving_time) || 0, 60);
  }
  /** The Edge's copy wins, because its power is from the crank. The name comes from whichever copy has a real one. */
  function merge(group) {
    const rank = a => [a.source === "GARMIN_CONNECT" ? 1 : 0, number(a.icu_average_watts) !== null ? 1 : 0, number(a.moving_time) || 0];
    const above = (a, b) => { const x = rank(a), y = rank(b), i = x.findIndex((v, k) => v !== y[k]); return i >= 0 && x[i] > y[i]; };
    const best = group.reduce((b, a) => (above(a, b) ? a : b));
    const others = group.filter(a => a !== best);
    const name = others.reduce((n, a) => (generic(n) && !generic(a.name || "") ? a.name : n), best.name || "");
    return { ...best, name: title(name) || "Ride", copies: others };
  }
  /** "MyWhoosh - Hill Reps 2" is Hill Reps 2. */
  const title = n => { n = n.trim(); const m = /^mywhoosh\s*[-\u2013]\s*(.+)$/i.exec(n); return m ? m[1].trim() : n; };
  /** A name the watch or app made up: "Indoor Cycling", "Morning Ride", "Mokena Road Cycling". */
  const PLAIN = "morning lunch afternoon evening night early late midday indoor outdoor virtual road gravel mountain bike biking ride cycling workout activity mywhoosh zwift cyclocross trainer".split(" ");
  const generic = n => { const w = title(n).toLowerCase().split(/\s+/).filter(Boolean); return !w.length || ["cycling", "biking"].includes(w[w.length - 1]) || w.every(x => PLAIN.includes(x)); };

  // ---- recovery: 7 days against the 42 before them ----
  function readings(wellness) {
    const rows = wellness.filter(w => w.id);
    // rMSSD and SDNN are different measures: use the one this person has, never a mix
    const kind = rows.some(w => some(w.hrv)) ? "hrv" : "hrvSDNN";
    return new Map(rows.map(w => [num(w.id), [some(w[kind]), w.tempRestingHR ? null : some(w.restingHR), some(w.sleepSecs)]]));
  }
  function part(days, i, at) {
    const pick = (a, b) => { const v = []; for (let n = a; n < b; n++) { const x = days.get(at - n)?.[i]; if (x != null) v.push(i === 0 ? Math.log(x) : x); } return v; };
    const back = i === 0 ? Math.exp : x => x;                 // HRV spreads in proportion, so it is judged on a log scale
    const now = pick(0, 7), base = pick(7, 49);
    const out = { now: now.length ? back(mean(now)) : null, usual: null, enough: false };
    if (base.length < 14) return out;
    const mid = mean(base), sd = Math.sqrt(base.reduce((a, v) => a + (v - mid) ** 2, 0) / (base.length - 1));
    out.usual = [back(mid - sd / 2), back(mid + sd / 2)];
    out.enough = now.length >= 3;
    return out;
  }
  /** The headline, and 0 for normal, 1 and 2 for below, null for neither. */
  function verdict([hrv, rhr]) {
    if (!hrv.usual || !hrv.enough) return ["Not enough data yet", null];
    if (hrv.now >= hrv.usual[0]) return ["Normal for you", 0];
    return rhr.enough && rhr.now > rhr.usual[1] ? ["Well below your normal", 2] : ["Below your normal", 1];
  }

  // ---- the calendar ----
  /** First day, and the day after the last. Intervals ends a whole-day entry at the next midnight. */
  function span(e) { const a = day(e), t = time(e.end_date_local); return [a, Math.max(Number.isNaN(t) ? a + 1 : Math.ceil(t / 86400), a + 1)]; }
  const on = (events, category, n) => events.find(e => e.category === category && span(e)[0] <= n && n < span(e)[1]);
  const marked = (events, n) => [["SICK", "Sick"], ["INJURED", "Injured"], ["HOLIDAY", "Holiday"]].find(([c]) => on(events, c, n))?.[1];
  const inWeek = (r, first) => day(r) >= first && day(r) < first + 7;
  /** Away today; or, for any other week, away for most of it. */
  function away(events, first, today) {
    if (monday(today) === first) return !!on(events, "HOLIDAY", today);
    return [0, 1, 2, 3, 4, 5, 6].filter(n => on(events, "HOLIDAY", first + n)).length >= 4;
  }
  /** The week's hours, in seconds. */
  const target = (events, first) => events.filter(e => e.category === "TARGET" && inWeek(e, first) && (!e.type || isRide(e))).reduce((a, e) => a + (some(e.time_target) || 0), 0) || null;

  // ---- what was logged, in words ----
  const FELT = [["soreness", "Soreness", ["low", "average", "high", "extreme"]], ["fatigue", "Fatigue", ["low", "average", "high", "extreme"]], ["injury", "Injury", ["none", "niggle", "poor", "injured"]]];
  function logged(wellness, first, last) {
    const rows = wellness.filter(w => w.id && num(w.id) >= first && num(w.id) <= last), out = [];
    for (const [field, name, words] of FELT) {
      const count = [4, 3, 2, 1].map(v => [words[v - 1], rows.filter(w => w[field] === v).length]).filter(x => x[1]);
      if (count.length) { const t = count.map(([w, n], i) => `${w} on ${i ? n : plural(n, "day")}`).join(", "); out.push({ name, text: t[0].toUpperCase() + t.slice(1) }); }
    }
    const hurt = rows.map(w => w.injury).filter(v => v >= 2);
    const note = hurt.length >= 2 ? `You logged ${hurt.every(v => v === 2) ? "a niggle" : "an injury"} on ${hurt.length} days. Worth mentioning to your coach.` : "";
    return { logged: out, note };
  }

  // ---- Intervals' own fatigue check ----
  const VERDICT = { GREEN: ["Green", 0], AMBER: ["Amber", 1], RED: ["Red", 2], WITHIN_NOISE: ["Within the usual variation", null] };
  function check(done) {
    const found = done.flatMap(r => [r, ...r.copies].filter(a => { const t = a.submax_fatigue_test; return t && !t.ignore && t.type !== "NONE"; }).slice(0, 1));
    const a = found[found.length - 1];
    if (!a) return null;
    const [word, level] = VERDICT[a.submax_fatigue_test.status] || ["Not enough checks to compare yet", null];
    return { word, level, date: `${WD[wd(day(a))]} ${short(day(a))}` };
  }

  // ---- next week ----
  function ahead(events, first, today) {
    const off = away(events, first, today), t = target(events, first);
    const plan = events.filter(e => e.category === "WORKOUT" && e.start_date_local && inWeek(e, first)).sort((a, b) => (a.start_date_local < b.start_date_local ? -1 : a.start_date_local > b.start_date_local ? 1 : 0));
    const phase = on(events, "PLAN", today) || events.filter(e => e.category === "PLAN" && span(e)[0] < first + 7 && span(e)[1] > first).sort((a, b) => day(a) - day(b))[0];
    const race = events.filter(e => /^RACE_/.test(e.category) && day(e) >= today).sort((a, b) => day(a) - day(b))[0];
    const weeks = race ? (monday(day(race)) - monday(today)) / 7 : 0;
    return {
      off, target: off || !t ? "" : `${hours(t)} h`, phase: off || !phase ? "" : phase.name || "",
      workouts: off ? [] : plan.map(e => { const s = some(e.moving_time) || some(e.time_target); return { day: dayName(day(e)), name: e.name || "Workout", detail: join([s && length(s), e.indoor === true ? "indoors" : e.indoor === false ? "outdoors" : ""]) }; }),
      race: race ? { name: race.name || "Race", when: `${short(day(race))}, ${weeks === 0 ? "this week" : weeks === 1 ? "next week" : `${weeks} weeks to go`}` } : null,
    };
  }

  // ---- fitness, as Intervals worked it out ----
  function fitness(raw, done, today) {
    const rows = new Map(raw.wellness.filter(w => w.id && number(w.ctl) !== null).map(w => [num(w.id), w.ctl]));
    // today's can already count a workout that hasn't been ridden, so use yesterday's until there is a ride
    const from = done.some(r => day(r) === today) ? today : today - 1;
    const last = [0, 1, 2, 3].map(n => from - n).find(n => rows.has(n));
    if (last === undefined) return null;
    const races = raw.events.filter(e => /^RACE_/.test(e.category) && day(e) > last && day(e) <= today + 180).sort((a, b) => day(a) - day(b));
    const end = races.length ? day(races[races.length - 1]) + 7 : today + 42;
    const line = (a, b) => [...rows].filter(([n]) => n >= a && n <= b).sort((x, y) => x[0] - y[0]);
    const dashed = line(last, end);
    return { solid: line(last - 83, last), dashed: dashed.length > 1 ? dashed : [], races: dashed.length > 1 ? races.map(e => ({ day: day(e), date: short(day(e)), name: e.name || "Race" })) : [], now: Math.round(rows.get(last)), when: last === today ? "today" : last === today - 1 ? "yesterday" : short(last) };
  }

  // ---- everything the page says about the week that starts on Monday `first` ----
  const SAYS = { "Normal for you": "Recovery looks normal for you.", "Below your normal": "Recovery is below your normal.", "Well below your normal": "Recovery is well below your normal.", Sick: "Marked as sick.", Injured: "Marked as injured.", Holiday: "On holiday." };
  function view(raw, first, today) {
    const current = first === monday(today), at = current ? today : first + 6;
    const all = rides(raw.activities), done = all.filter(r => inWeek(r, first) && day(r) <= at), days = readings(raw.wellness);
    const parts = [0, 1, 2].map(i => part(days, i, at)), off = away(raw.events, first, today);
    const set = marked(raw.events, at), [word, level] = set ? [set, null] : verdict(parts);
    const seconds = done.reduce((a, r) => a + (number(r.moving_time) || 0), 0), t = target(raw.events, first);
    const show = [v => v.toFixed(0), v => v.toFixed(0), clock];
    const h = hours(seconds);
    const rode = done.length ? `${h} ${h === "1" ? "hour" : "hours"} over ${plural(done.length, "ride")}.` : current ? "No rides yet this week." : "No rides that week.";
    return {
      title: current ? "This week" : first === monday(today) - 7 ? "Last week" : "Week of " + short(first),
      range: `${short(first)} to ${short(first + 6)}`, current, off,
      sentence: `${rode} ${SAYS[word] || "Not enough data to judge recovery yet."}`,
      hours: h, target: off || !t ? "" : `target ${hours(t)} h`,
      rides: done.map(r => ({ day: dayName(day(r)), name: r.name, url: `https://intervals.icu/activities/${encodeURIComponent(r.id)}`,
        detail: join([some(r.moving_time) && length(r.moving_time), some(r.icu_average_watts) && `${Math.round(r.icu_average_watts)} W`, !off && some(r.icu_training_load) && `load ${Math.round(r.icu_training_load)}`]) })),
      recovery: { word, level, signs: parts.map((p, i) => ({ name: ["HRV", "Resting HR", "Sleep"][i], value: p.now === null ? null : show[i](p.now), missing: p.now === null ? "not synced yet" : "",
        usual: i === 2 ? `goal ${SLEEP_GOAL}` : p.usual ? `usual ${show[i](p.usual[0])} to ${show[i](p.usual[1])}` : "learning your usual" })), ...logged(raw.wellness, first, at) },
      check: off ? null : check(done),
      // only from the current week: an older week's plan would read as a list of what wasn't done
      next: current && !off ? ahead(raw.events, first + 7, today) : null,
      fitness: current && !off ? fitness(raw, all, today) : null,
    };
  }
  return { view, rides, num, iso, monday, short, ago };
})();
if (typeof module !== "undefined") module.exports = Week;
