"use strict";
// The rules of the Plan page: what a week holds, how to rearrange it, what to say about it. No network, no screen, no clock.
// Days are whole numbers, as in week.js. A draft is what you've changed but not saved:
// {busy: [day], moves: {id: day}, indoor: {id: bool}, drop: [id], hard: {id: bool}, base: {id: "day it was on"}}
const Plan = (() => {
  const W = typeof Week !== "undefined" ? Week : require("./week.js");
  const LONG_DAY = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
  const HARD = /sweet spot|threshold|climbing|vo2|surges|ftp test|fast ride|\bwnr\b/i;
  const SAT = 5, SUN = 6, BIG = 1e9;
  // Your places, usual times and trips that never move come from the server after sign-in (raw.about). None are in this file.
  const TIMES = Array(7).fill(660);                          // until then: 11 AM
  const WARMEST_NO = 35, WINDIEST_YES = 20, GUSTY = 30;
  const empty = () => ({ busy: [], moves: {}, indoor: {}, drop: [], hard: {}, base: {} });
  // A ride on your own may move even if it has a start time: its name begins with the kind of ride. Anything else with a time stays put.
  const ALONE = /^\s*(recovery|easy|endurance|z2|sweet spot|threshold|vo2|climbing|tempo|long ride|surges|ftp test)\b/i, TOGETHER = /club|group|social|fast ride|\bwnr\b/i;
  const alone = name => ALONE.test(name || "") && !TOGETHER.test(name || "");
  const isHard = name => HARD.test(name || "") && !/hold back/i.test(name || "");
  const weekday = n => LONG_DAY[W.wd(n)];
  const wd3 = n => weekday(n).slice(0, 3);

  // ---- a week as it stands, with the draft on top ----
  function week(raw, first, today, draft = empty()) {
    const done = W.rides(raw.activities).filter(r => W.day(r) >= first && W.day(r) < first + 7);
    const ridden = new Set(done.map(W.day)), paired = new Set(W.rides(raw.activities).flatMap(r => [r, ...r.copies]).map(r => r.paired_event_id).filter(Boolean).map(String));
    const inside = e => W.day(e) >= first && W.day(e) < first + 7, off = n => W.marked(raw.events, n) || "";
    const items = raw.events.filter(e => e.category === "WORKOUT" && e.start_date_local && inside(e)).map(e => {
      const id = String(e.id), was = W.day(e), clock = (W.time(e.start_date_local) / 60) % 1440, ride = W.isRide(e);
      return { id, name: e.name || "Workout", ride, was, day: draft.moves[id] ?? was, mins: Math.round((e.moving_time || e.time_target || 0) / 60), start: clock || null,
        hard: ride && (draft.hard[id] ?? isHard(e.name)), indoor: draft.indoor[id] ?? (typeof e.indoor === "boolean" ? e.indoor : null), wasIndoor: typeof e.indoor === "boolean" ? e.indoor : null,
        fixed: (raw.about?.fixed || []).some(w => (e.name || "").toLowerCase().includes(w.toLowerCase())) ? "trip" : clock && !alone(e.name) ? "time" : "", dropped: draft.drop.includes(id) };
    }).filter(i => i.was >= today && !paired.has(i.id) && !(i.was === today && i.ride && ridden.has(today)) && !off(i.was));
    // the long ride: the one called that, or the longest easy one if it is long enough
    const easy = items.filter(i => i.ride && !i.dropped && !i.hard).sort((a, b) => b.mins - a.mins);
    const long = easy.find(i => /\blong\b/i.test(i.name)) || (easy[0]?.mins >= 100 ? easy[0] : null);
    if (long) long.long = true;
    const races = raw.events.filter(e => /^RACE_/.test(e.category) && W.day(e) >= first && W.day(e) <= first + 7).map(e => ({ name: e.name || "Race", day: W.day(e) }));
    const days = [0, 1, 2, 3, 4, 5, 6].map(k => {
      const n = first + k;
      return { n, past: n < today, off: off(n), busy: draft.busy.includes(n), items: items.filter(i => i.day === n && !i.dropped), races: races.filter(r => r.day === n),
        done: done.filter(r => W.day(r) === n).map(r => ({ name: r.name, mins: Math.round((r.moving_time || 0) / 60), hard: isHard(r.name) })) };
    });
    const minutes = days.reduce((a, d) => a + d.items.filter(i => i.ride).reduce((b, i) => b + i.mins, 0) + d.done.reduce((b, r) => b + r.mins, 0), 0);
    const away = W.away(raw.events, first, today), target = away ? null : W.target(raw.events, first);
    return { first, today, days, items, races, away, minutes, target: target ? target / 60 : null };
  }

  // ---- calm lines about it. None of them stops you saving ----
  const taken = d => d.items.filter(i => i.ride).length + d.done.length + d.races.length;
  function notes(w) {
    const out = [], hard = w.days.map(d => [...d.items.filter(i => i.hard), ...d.done.filter(r => r.hard)]);
    for (const d of w.days) for (const i of d.items) if (d.busy) out.push(i.fixed === "time" ? `${i.name} is on ${weekday(d.n)}, a busy day. It has a set time, so that one is up to you.` : i.fixed ? `${i.name} is on ${weekday(d.n)}, a busy day. That one is up to you.` : `${i.name} needs a new day`);
    for (const d of w.days) for (const r of d.races) if (d.busy) out.push(`${r.name} is on ${weekday(d.n)}, a busy day. That one is up to you.`);
    // two club rides already planned back to back are fine
    if (hard.some((h, k) => k && h.length && hard[k - 1].length && ![...h, ...hard[k - 1]].every(i => i.fixed && i.day === i.was))) out.push("Two hard days in a row");
    const count = hard.flat().length;
    if (count > 2 && !hard.flat().every(i => i.fixed)) out.push(`${count === 3 ? "Three" : count} hard rides this week`);
    for (const r of w.races) if (w.days.find(d => d.n === r.day - 1)?.items.some(i => i.hard)) out.push(`Hard ride the day before ${r.name}`);
    for (const d of w.days) if (d.items.filter(i => i.ride).length > 1) out.push(`Two rides on ${weekday(d.n)}`);
    if (w.days.every(d => taken(d) || d.off) && !w.days.some(d => d.off)) out.push("No day off this week");
    return out;
  }

  // ---- suggest a week ----
  /** outside: day -> true good, false not, undefined when there's no forecast. Gives {moves: {id: day}, drop: [id]} on top of where things are now. */
  function suggest(w, outside = {}) {
    if (w.away) return null;
    const fixed = i => i.fixed || !i.ride, all = w.days.flatMap(d => d.items), move = all.filter(i => !fixed(i));
    const still = w.days.filter(d => d.items.some(i => i.ride && fixed(i)) || d.done.length || d.races.length).map(d => d.n);
    const open = w.days.filter(d => !d.past && !d.off && !d.busy && !still.includes(d.n)).map(d => d.n);
    const stillHard = w.days.filter(d => d.done.some(r => r.hard) || d.items.some(i => i.hard && fixed(i))).map(d => d.n);
    const tests = all.filter(i => fixed(i) && /ftp test/i.test(i.name)).map(i => i.day), eves = [...w.races.map(r => r.day - 1), ...tests.map(n => n - 1)];
    const sat = w.first + SAT, sun = w.first + SUN;
    const best = open.includes(sat) && !(open.includes(sun) && outside[sat] === false && outside[sun] === true) ? sat : open.includes(sun) ? sun : null;
    /** What a finished arrangement costs, most important first; null if it breaks a rule. */
    function cost(keep, at) {
      const hard = keep.filter(i => i.hard).map(i => at[i.id]);
      if (hard.length && hard.length + stillHard.length > 2) return null;
      if (hard.some(n => eves.includes(n) || stillHard.some(m => Math.abs(m - n) === 1) || hard.some(m => Math.abs(m - n) === 1))) return null;
      const test = keep.find(i => /ftp test/i.test(i.name));
      if (test && stillHard.includes(at[test.id] - 1)) return null;
      if (new Set([...still, ...Object.values(at)]).size > 6) return null;
      const long = keep.find(i => i.long);
      return [!long || best === null || at[long.id] === best ? 0 : at[long.id] === sat || at[long.id] === sun ? 1 : 2, keep.filter(i => !i.hard && i.indoor !== true && outside[at[i.id]] === false).length,
        keep.filter(i => at[i.id] !== i.day).length, keep.reduce((a, i) => a + Math.abs(at[i.id] - i.day), 0)];
    }
    const less = (a, b) => { const k = a.findIndex((v, i) => v !== b[i]); return k >= 0 && a[k] < b[k]; };
    function arrange(keep) {
      let win = null;
      const at = {}, used = new Set();
      (function next(k) {
        if (k === keep.length) { const c = cost(keep, at); if (c && (!win || less(c, win.cost))) win = { cost: c, at: { ...at } }; return; }
        for (const n of open) if (!used.has(n)) { used.add(n); at[keep[k].id] = n; next(k + 1); used.delete(n); delete at[keep[k].id]; }
      })(0);
      return win;
    }
    // everything if it fits; otherwise let go of as little as possible: easy before hard, never the long ride if it can be helped, shortest first
    const ways = [];
    for (let m = 0; m < 1 << move.length; m++) { const gone = move.filter((_, k) => m >> k & 1); ways.push([[gone.filter(i => i.long).length, gone.filter(i => i.hard).length, gone.length, gone.reduce((a, i) => a + i.mins, 0)], gone]); }
    ways.sort((a, b) => (less(a[0], b[0]) ? -1 : less(b[0], a[0]) ? 1 : 0));
    for (const [, gone] of ways) {
      const keep = move.filter(i => !gone.includes(i));
      if (keep.length > open.length) continue;
      const win = arrange(keep);
      if (win) return { moves: win.at, drop: gone.map(i => i.id), changed: gone.length > 0 || keep.some(i => win.at[i.id] !== i.day) };
    }
    return null;
  }

  // ---- what would change on the calendar ----
  function changes(w) {
    return w.items.map(i => {
      const bits = i.dropped ? ["dropped"] : [i.day !== i.was && `${wd3(i.was)} to ${wd3(i.day)}`, i.indoor !== i.wasIndoor && (i.indoor ? "indoors" : "outdoors")].filter(Boolean);
      return bits.length ? { id: i.id, name: i.name, what: bits.join(", "), text: `${i.name}: ${bits.join(", ")}.` } : null;
    }).filter(Boolean);
  }
  /** The same changes as the server wants them: which workout, and which of the three things. */
  const orders = w => changes(w).map(c => { const i = w.items.find(i => i.id === c.id); return i.dropped ? { id: i.id, drop: true } : { id: i.id, ...(i.day === i.was ? {} : { day: i.day }), ...(i.indoor === i.wasIndoor ? {} : { indoor: i.indoor }) }; });
  /** What the week looked like when you made them. The server makes the same list from the calendar (server/plan.js) and stops if they differ. */
  const seen = (events, first) => events.filter(e => e.start_date_local && W.day(e) >= first && W.day(e) < first + 7)
    .map(e => JSON.stringify([String(e.id), e.category, e.start_date_local, e.name, typeof e.indoor === "boolean" ? e.indoor : null, e.moving_time, e.time_target].map(v => v ?? null)));
  /** The draft against the calendar as it is now: changes to anything that was moved, or is gone, since are let go. */
  function settle(draft, raw, first, today) {
    const now = new Map(raw.events.filter(e => e.category === "WORKOUT").map(e => [String(e.id), String(e.start_date_local)])), gone = [];
    const d = structuredClone(draft);
    for (const id of new Set([...Object.keys(d.moves), ...Object.keys(d.indoor), ...d.drop])) {
      const late = d.moves[id] !== undefined && d.moves[id] < today || now.has(id) && W.num(now.get(id)) < today;
      if (now.get(id) === d.base[id] && !late) continue;
      gone.push(id); delete d.moves[id]; delete d.indoor[id]; delete d.base[id]; d.drop = d.drop.filter(x => x !== id);
    }
    return { draft: d, lost: gone.length };
  }

  // ---- the forecast at ride time ----
  const SNOW = [71, 73, 75, 77, 85, 86], FREEZING = [56, 57, 66, 67];
  const clock = m => { const h = Math.floor(m / 60), x = m % 60; return `${h % 12 || 12}${x ? ":" + String(x).padStart(2, "0") : ""} ${h < 12 ? "AM" : "PM"}`; };
  /** w is Open-Meteo's answer, start and len are minutes. null when the forecast doesn't reach. */
  function weather(w, day, start, len) {
    const h = w?.hourly;
    if (!h?.time) return null;
    const from = day * 1440 + start, to = from + Math.max(len || 0, 60), at = h.time.map(t => W.time(t) / 60), num = (k, i) => (typeof h[k]?.[i] === "number" ? h[k][i] : null);
    const on = at.map((t, i) => i).filter(i => at[i] < to && at[i] + 60 > from && num("temperature_2m", i) !== null && num("wind_speed_10m", i) !== null);
    if (!on.length || at[on[on.length - 1]] + 60 < to) return null;
    const list = k => on.map(i => num(k, i)).filter(v => v !== null), low = Math.round(Math.min(...list("temperature_2m"))), high = Math.round(Math.max(...list("temperature_2m"))), wind = Math.round(Math.max(...list("wind_speed_10m"))), gust = Math.round(Math.max(0, ...list("wind_gusts_10m")));
    const pct = Math.max(0, ...list("precipitation_probability")), codes = list("weather_code");
    const freezing = codes.some(c => FREEZING.includes(c)), snow = codes.some(c => SNOW.includes(c)) || list("snowfall").some(v => v > 0);
    // snow in the two days before, or wet and then a freeze: the forecast can't see the road
    const before = at.map((t, i) => i).filter(i => at[i] < to && at[i] >= from - 2880), wet = before.filter(i => (num("precipitation", i) || 0) > 0);
    const ice = before.some(i => (num("snowfall", i) || 0) > 0) || (wet.length > 0 && before.some(i => i >= wet[0] && num("temperature_2m", i) <= 32));
    const good = low >= WARMEST_NO && !freezing && !snow && wind < WINDIEST_YES;
    const wetWord = freezing ? "freezing rain" : snow ? "snow" : pct >= 30 ? `rain ${Math.round(pct)}%` : "";
    return { good, at: clock(start), text: [low === high ? `${low}°F` : `${low} to ${high}°F`, `wind ${wind} mph`, gust >= GUSTY && `gusts ${gust}`, wetWord].filter(Boolean).join(", "), verdict: good ? "good outside" : "ride inside", ice: ice ? "check for ice" : "" };
  }

  // ---- the coach's note: text from outside, so it only ever becomes these few shapes ----
  /** [{kind: "h" | "p" | "li" | "table", ...}], where words are [[text, bold]] */
  function markdown(text) {
    const words = s => s.split(/(\*\*[^*]+\*\*|__[^_]+__)/).filter(Boolean).map(t => (/^(\*\*|__).+\1$/.test(t) ? [t.slice(2, -2), true] : [t, false]));
    const cells = l => l.trim().replace(/^\||\|$/g, "").split("|").map(c => words(c.trim())), out = [], lines = String(text || "").slice(0, 20000).split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i], m = /^\s*#{1,6}\s+(.+)$/.exec(l), b = /^\s*(?:[-*+]|\d+[.)])\s+(.+)$/.exec(l);
      if (!l.trim()) { out.push(null); continue; }
      if (/^\s*\|.*\|\s*$/.test(l)) { const rows = []; for (; i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i]); i++) if (!/^[\s|:-]+$/.test(lines[i])) rows.push(cells(lines[i])); i--; if (rows.length) out.push({ kind: "table", rows }); continue; }
      if (m) out.push({ kind: "h", words: words(m[1]) });
      else if (b) out.push({ kind: "li", words: words(b[1]) });
      else { const last = out[out.length - 1]; if (last?.kind === "p") last.words.push([" ", false], ...words(l.trim())); else out.push({ kind: "p", words: words(l.trim()) }); }
    }
    return out.filter(Boolean);
  }
  /** The newest "Weekly check-in", if it's from the last 7 days. */
  function checkin(notes, today) {
    const n = notes.filter(e => e.category === "NOTE" && /^\s*weekly check-in/i.test(e.name || "") && W.day(e) <= today + 1 && W.day(e) > today - 7).sort((a, b) => W.day(b) - W.day(a))[0];
    return n?.description ? { day: W.day(n), blocks: markdown(n.description) } : null;
  }
  /** Saturday and Sunday open on the coming week. */
  const opensOn = today => W.monday(today) + (W.wd(today) >= SAT ? 7 : 0);
  return { week, notes, suggest, changes, orders, seen, settle, weather, markdown, checkin, opensOn, empty, isHard, weekday, wd3, clock, TIMES };
})();
if (typeof module !== "undefined") module.exports = Plan;
