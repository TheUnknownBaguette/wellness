"use strict";
// The Weekly page: gets the rows, keeps the last good ones on the phone, draws what week.js says. Only ever reads from Intervals.
const ROOT = API.replace(/\/wellness$/, "");
const FRESH_MS = 15 * 60000, SPAN = 12;                  // weeks fetched at a time
const FIELDS_OF = {
  activities: "id,name,type,source,start_date_local,moving_time,elapsed_time,icu_average_watts,icu_training_load,submax_fatigue_test,_note",
  wellness: "id,hrv,hrvSDNN,restingHR,tempRestingHR,sleepSecs,ctl,soreness,fatigue,injury",
  events: "id,category,name,type,start_date_local,end_date_local,moving_time,time_target,indoor",
};
let raw = store.get("week", null);                       // {at, weeks, wellness, activities, events}
let first = null, busy = 0, stale = false, weekNote = "", tab = "check";
const calendarToday = () => Week.num(iso(new Date()));

function el(tag, cls, ...kids) { const e = document.createElement(tag); if (cls) e.className = cls; e.append(...kids.filter(k => k !== null && k !== undefined && k !== "")); return e; }
const card = (name, ...kids) => { const h = el("h2", "", name), c = el("section", "card box", h, ...kids); return c; };

async function loadWeek(weeks = raw?.weeks || SPAN) {
  if (!key) return;
  const run = ++busy, today = calendarToday(), from = Week.monday(today) - 7 * weeks, day = n => Week.iso(n);
  const ask = (what, a, b) => call(`${ROOT}/${what}?oldest=${day(a)}&newest=${day(b)}&fields=${FIELDS_OF[what]}`);
  weekNote = "Updating"; drawWeek();
  try {
    // the calendar from further back: a phase or holiday that began earlier may still be on
    const [wellness, activities, events] = await Promise.all([ask("wellness", from - 49, today + 190), ask("activities", from, today), ask("events", from - 90, today + 190)]);
    if (run !== busy) return;                            // signed out, or asked again since
    raw = { at: Date.now(), weeks, wellness, activities, events };
    stale = false; weekNote = "";
    try { store.set("week", raw); } catch { /* no room to keep it: it still shows now */ }
  } catch (e) {
    if (run !== busy) return;
    if (e.status === 401 || e.status === 403) return askForKey("Intervals didn't accept your key. Paste it again.");
    weekNote = e.status ? "Intervals isn't answering" : "offline";
  }
  drawWeek();
}

function openWeek() {
  first ??= Week.monday(calendarToday());
  drawWeek();
  if (!raw || stale || Date.now() - raw.at > FRESH_MS) loadWeek();
}

function drawWeek() {
  if (tab !== "week") return;
  const today = calendarToday(), now = Week.monday(today), box = $("week-cards");
  first = Math.min(first ?? now, now);
  $("week-next").disabled = first >= now;
  const said = raw ? "updated " + Week.ago(raw.at, Date.now()) : "";
  if (!raw) {
    $("week-title").textContent = first === now ? "This week" : "Week of " + Week.short(first);
    $("week-sub").textContent = `${Week.short(first)} to ${Week.short(first + 6)}`;
    $("week-says").textContent = weekNote === "Updating" ? "Getting your week from Intervals." : weekNote === "offline" ? "Nothing saved on this phone yet. Open this once with a connection." : "Intervals isn't answering. Try again in a minute.";
    return box.replaceChildren();
  }
  const v = Week.view(raw, first, today);
  $("week-title").textContent = v.title;
  $("week-sub").textContent = `${v.range}, ${weekNote === "Updating" ? "updating" : said + (weekNote ? ", " + weekNote : "")}`;
  $("week-says").textContent = v.sentence;
  box.replaceChildren(...[ridesCard(v), recoveryCard(v.recovery), v.check && checkCard(v.check), v.next && nextCard(v.next), v.fitness && fitnessCard(v.fitness)].filter(Boolean));
  if (v.fitness) drawChart(v.fitness);
}

const row = (day, name, detail, tag = "div") => el(tag, "line", el("span", "when", day), el("span", "what", el("b", "", name), detail ? el("span", "dim", detail) : null));
function ridesCard(v) {
  const big = el("p", "big", el("span", "", v.hours), el("small", "", v.hours === "1" ? "hour" : "hours"), v.target ? el("small", "faint", v.target) : null);
  const c = card("Rides", big, v.off ? el("p", "dim", "On a break") : null, ...v.rides.map(r => { const a = row(r.day, r.name, r.detail, "a"); a.href = r.url; a.target = "_blank"; a.rel = "noopener noreferrer"; return a; }));
  return c;
}
const dot = level => el("i", "dot" + (level === 0 ? " good" : level > 0 ? " amber" : ""));
function recoveryCard(r) {
  return card("Recovery", el("p", "head", dot(r.level), r.word),
    el("div", "signs", ...r.signs.map(s => el("div", "", el("span", "dim", s.name), el("b", s.value ? "" : "none", s.value || s.missing), el("span", "dim", s.usual)))),
    r.logged.length ? el("dl", "", ...r.logged.flatMap(l => [el("dt", "", l.name), el("dd", "", l.text)])) : null,
    r.note ? el("p", "note", r.note) : null);
}
const checkCard = c => card("Fatigue check", el("p", "head", dot(c.level), c.word), el("p", "dim", `Intervals' verdict, ${c.date}`));
function nextCard(n) {
  const facts = [n.phase, n.race ? `${n.race.name}: ${n.race.when}` : ""].filter(Boolean);
  return card("Next week", n.off ? el("p", "head", "On a break") : n.target ? el("p", "big", el("span", "", n.target.replace(" h", "")), el("small", "", "hours")) : null,
    ...n.workouts.map(w => row(w.day, w.name, w.detail)), !n.off && !n.target && !n.workouts.length ? el("p", "dim", "Nothing planned yet") : null,
    facts.length ? el("div", "facts", ...facts.map(f => el("p", "", f))) : null);
}

// ---- the fitness line ----
const FAR = "The dashed line assumes every planned ride. Races count as zero until they have a load.";
function fitnessCard(f) {
  const c = card("Fitness", el("p", "big", el("span", "", String(f.now)), el("small", "", f.when)), el("div", "chart"),
    f.races.length ? el("div", "races", ...f.races.map(r => el("p", "", el("i", "mark"), el("span", "when", r.date), el("span", "", r.name)))) : null,
    el("p", "dim", f.dashed.length ? FAR : "Intervals hasn't given a projection."));
  c.id = "fitness";
  return c;
}
function drawChart(f) {
  const box = document.querySelector("#fitness .chart"), W = Math.max(240, box.clientWidth), H = 150, L = 26, R = 8, T = 8, B = 22;
  const make = (tag, attrs, text) => { const e = document.createElementNS("http://www.w3.org/2000/svg", tag); for (const k in attrs) e.setAttribute(k, attrs[k]); if (text) e.textContent = text; return e; };
  const all = [...f.solid, ...f.dashed], a = all[0][0], b = Math.max(all[all.length - 1][0], a + 1), values = all.map(p => p[1]);
  const step = [5, 10, 20, 50].find(s => (Math.max(...values) - Math.min(...values)) / s <= 4) || 100;
  const lo = Math.max(0, Math.floor((Math.min(...values) - 1) / step) * step), hi = Math.ceil((Math.max(...values) + 1) / step) * step;
  const x = n => L + (n - a) / (b - a) * (W - L - R), y = v => T + (hi - v) / (hi - lo) * (H - T - B);
  const path = pts => pts.map(([n, v], i) => `${i ? "L" : "M"}${x(n).toFixed(1)} ${y(v).toFixed(1)}`).join("");
  const svg = make("svg", { viewBox: `0 0 ${W} ${H}`, width: W, height: H, role: "img", "aria-label": `Fitness ${f.now} ${f.when}` + (f.dashed.length ? `, projected ${Math.round(f.dashed[f.dashed.length - 1][1])} by ${Week.short(f.dashed[f.dashed.length - 1][0])}` : "") });
  for (let v = lo; v <= hi; v += step) svg.append(make("line", { class: "grid", x1: L, x2: W - R, y1: y(v), y2: y(v) }), make("text", { x: L - 6, y: y(v) + 4, "text-anchor": "end" }, String(v)));
  let last = -99;
  for (let n = a; n <= b; n++) if (Week.iso(n).endsWith("-01") && x(n) - last > 38 && x(n) < W - 20) { svg.append(make("text", { x: x(n), y: H - 5, "text-anchor": "middle" }, Week.short(n).slice(0, 3))); last = x(n); }
  const at = new Map(all);
  for (const r of f.races) svg.append(make("line", { class: "race", x1: x(r.day), x2: x(r.day), y1: T, y2: H - B }));
  svg.append(make("path", { class: "past", d: path(f.solid) }), make("path", { class: "ahead", d: path(f.dashed) }));
  for (const r of f.races) if (at.has(r.day)) svg.append(make("circle", { class: "flag", cx: x(r.day), cy: y(at.get(r.day)), r: 4.5 }));
  const [n0, v0] = f.solid[f.solid.length - 1], line = make("line", { class: "cross", y1: T, y2: H - B, x1: -9, x2: -9 }), spot = make("circle", { class: "now", cx: x(n0), cy: y(v0), r: 4.5 });
  svg.append(line, spot);
  // Slide a finger along the line to read any day in the big number above it.
  const big = document.querySelectorAll("#fitness .big span, #fitness .big small");
  const read = p => { const [n, v] = p || [n0, v0]; big[0].textContent = Math.round(v); big[1].textContent = p ? `${n > n0 ? "projected, " : ""}${Week.short(n)}` : f.when; for (const k of ["x1", "x2"]) line.setAttribute(k, p ? x(n) : -9); spot.setAttribute("cx", x(n)); spot.setAttribute("cy", y(v)); };
  const move = e => { const px = e.clientX - svg.getBoundingClientRect().left; read(all.reduce((m, p) => (Math.abs(x(p[0]) - px) < Math.abs(x(m[0]) - px) ? p : m))); };
  svg.addEventListener("pointerdown", e => { svg.setPointerCapture(e.pointerId); move(e); });
  svg.addEventListener("pointermove", move);
  for (const t of ["pointerup", "pointercancel", "pointerleave"]) svg.addEventListener(t, () => read(null));
  box.replaceChildren(svg);
}

// ---- moving about ----
function go(to) {
  tab = to;
  show(to);
  if (to === "week") { first = Week.monday(calendarToday()); openWeek(); } else render();
  scrollTo(0, 0);
}
function step(n) {
  const now = Week.monday(calendarToday());
  first = Math.min(first + 7 * n, now);
  drawWeek();
  if (raw && (now - first) / 7 >= raw.weeks) loadWeek(raw.weeks + SPAN);
}
for (const t of ["check", "week"]) $("tab-" + t).addEventListener("click", () => go(t));
$("week-back").addEventListener("click", () => step(-1));
$("week-next").addEventListener("click", () => step(1));
$("refresh").addEventListener("click", () => loadWeek());
document.addEventListener("wellness-saved", () => { stale = true; });
document.addEventListener("visibilitychange", () => { if (!document.hidden && tab === "week" && !$("week").hidden) { if (first === null || Week.monday(calendarToday()) - first === 7 && raw && raw.at < Date.now() - 5 * 60000) first = Week.monday(calendarToday()); openWeek(); } });
window.addEventListener("online", () => { if (tab === "week" && key) loadWeek(); });
let width = innerWidth;
window.addEventListener("resize", () => { if (innerWidth !== width) { width = innerWidth; drawWeek(); } });

// Signing out empties the phone. It takes a second tap, and says so if answers would be lost.
let armed = 0;
$("sign-out").addEventListener("click", () => {
  if (!armed) {
    $("sign-out").textContent = Object.keys(queue).length ? "Some answers aren't sent yet. Sign out anyway?" : "Tap again to sign out";
    armed = setTimeout(() => { armed = 0; $("sign-out").textContent = "Sign out"; }, 5000);
    return;
  }
  busy++; key = ""; queue = {}; raw = null;
  for (const k of Object.keys(localStorage)) if (k.startsWith("wellness-")) localStorage.removeItem(k);
  location.reload();
});
