"use strict";
// The Plan page: draws what plan.js says and keeps your unsaved changes on the phone. Only saveWeek and undoWeek ask the server to change anything.
const FORECAST = "https://api.open-meteo.com/v1/forecast";
const FORECAST_MS = 60 * 60000, WEEKS_ON = 25;
let planFirst = null, picked = null, reviewing = false, planSaid = "", saving = "", settledAt = 0, askingSky = false;
let sky = store.get("forecast", null);                   // {at, place, data}
let drafts = store.get("drafts", {});                    // Monday -> what you've changed and not saved
let prefs = store.get("prefs", {});                      // {place, times}, once you change them
const places = () => raw?.about?.places || {};
const placeNow = () => (Object.hasOwn(places(), prefs.place) ? prefs.place : Object.keys(places())[0]);
const times = () => prefs.times || raw?.about?.times || Plan.TIMES;

const button = (id, cls, text, run, off = false) => { const b = el("button", cls, text); b.type = "button"; b.id = id; b.disabled = off; b.addEventListener("click", run); return b; };
const draft = () => drafts[planFirst] || Plan.empty();
const planWeek = () => Plan.week(raw, planFirst, calendarToday(), draft());
const forecastHere = () => (sky && sky.place === placeNow() ? sky.data : null);
/** The forecast for a day's ride, or for a ride of an hour and a half if there is none. */
function skyFor(d) {
  const i = d.items.find(i => i.ride);
  return Plan.weather(forecastHere(), d.n, i?.start ?? times()[Week.wd(d.n)], i?.mins || 90);
}

// ---- changing the draft ----
function keep(d) { drafts[planFirst] = d; try { store.set("drafts", drafts); } catch { /* no room: it still works until you leave */ } }
function change(ids, how) {
  const d = structuredClone(draft()), items = planWeek().items;
  for (const id of ids) d.base[id] ??= String(raw.events.find(e => String(e.id) === id).start_date_local);
  how(d);
  for (const id of ids) {                                // back to how it was means no change
    const i = items.find(i => i.id === id);
    if (d.moves[id] === i.was) delete d.moves[id];
    if (d.indoor[id] === i.wasIndoor || d.indoor[id] === false && i.wasIndoor === null) delete d.indoor[id];
    if (d.moves[id] === undefined && d.indoor[id] === undefined && !d.drop.includes(id)) delete d.base[id];
  }
  keep(d);
}
function act(run) { planSaid = ""; run(); drawPlan(); }
const moveTo = (n, others = []) => act(() => {
  const i = planWeek().items.find(i => i.id === picked);
  change([i.id, ...others], d => { d.moves[i.id] = n; for (const o of others) d.moves[o] = i.day; });
  picked = null;
});
const setBusy = n => act(() => { const d = structuredClone(draft()); d.busy = d.busy.includes(n) ? d.busy.filter(x => x !== n) : [...d.busy, n]; keep(d); });
function suggestWeek() {
  const w = planWeek(), outside = {};
  for (const d of w.days) { const s = Plan.weather(forecastHere(), d.n, times()[Week.wd(d.n)], 90); if (s) outside[d.n] = s.good; }
  const s = Plan.suggest(w, outside);
  picked = null;
  if (s?.changed) change([...Object.keys(s.moves), ...s.drop], d => { Object.assign(d.moves, s.moves); d.drop.push(...s.drop); });
  planSaid = !s ? "I couldn't find a better week than this one." : s.changed ? "Here's a suggestion. Nothing is saved yet." : "Nothing needs to move.";
  drawPlan();
}
/** New rows arrived: let go of changes to anything that was changed somewhere else, and of weeks gone by. */
function settleDrafts() {
  if (settledAt === raw.at) return;
  settledAt = raw.at;
  const today = calendarToday();
  for (const f of Object.keys(drafts)) {
    if (Number(f) + 7 <= today) { delete drafts[f]; continue; }
    const s = Plan.settle(drafts[f], raw, Number(f), today);
    drafts[f] = s.draft;
    if (s.lost && Number(f) === planFirst) planSaid = `Your calendar changed since you opened this, so ${s.lost === 1 ? "one of your changes was" : s.lost + " of your changes were"} let go.`;
  }
  try { store.set("drafts", drafts); } catch { /* as above */ }
}

// ---- saving ----
const savingWorks = () => ["on", "test"].includes(raw?.about?.saving);
const TROUBLE = { off: "Saving isn't switched on yet. Nothing was saved.", test: "For now only a workout named \"Plan test\" can be saved. Nothing was saved.", busy: "A save is already running. Give it a moment, then refresh." };
async function tellServer(what, body, sure) {
  if (saving) return;
  const week = planFirst;
  saving = what; planSaid = ""; drawPlan();
  let said = "";
  try {
    const r = await call("plan/" + what, "POST", { ...body, today: Week.iso(calendarToday()) }, 90000);
    sure(r, week);
    if (!r.checked) said = "Intervals stopped answering before I could check it. Refresh in a minute.";
  } catch (e) {
    if (e.status === 401) { saving = ""; return askForKey("Please sign in again. Your changes are still here."); }
    said = TROUBLE[e.why] || (e.why === "changed" ? "Your calendar changed since you opened this, so nothing was saved. Here's how it looks now." : e.status === 502 ? "Intervals isn't answering. Nothing was saved." : e.status === 400 ? "That can't be saved any more. Here's how your week looks now." : "The connection dropped while saving. Your calendar below shows what went through.");
  }
  reviewing = false; stale = true;
  await loadWeek();                                      // always finish on what the calendar really says
  saving = "";
  if (said) planSaid = said;
  if (tab === "plan") { drawPlan(); scrollTo(0, 0); }
}
const saveWeek = () => tellServer("save", { first: planFirst, changes: Plan.orders(planWeek()), seen: Plan.seen(raw.events, planFirst) }, (r, week) => {
  const d = structuredClone(drafts[week]);               // what went through is no longer a draft; what didn't stays, to try again
  for (const i of r.items) if (i.state === "saved") { delete d.moves[i.id]; delete d.indoor[i.id]; delete d.base[i.id]; d.drop = d.drop.filter(x => x !== i.id); }
  drafts[week] = d; store.set("drafts", drafts);
});
const undoWeek = () => tellServer("undo", { id: raw.last.id }, () => {});
function savedCard() {
  const r = raw.last;
  if (!r || r.first !== planFirst || Date.now() - r.at > 14 * 86400000) return null;
  const WHY = { past: "that day has passed, so I left it", changed: "changed since, so I left it alone", failed: "couldn't be put back" };
  const line = i => (i.state === "failed" ? "didn't save" : i.state === "unsure" ? `${i.did}, but I couldn't check it` : i.state === "undone" ? "put back" : i.why ? `${i.did}, ${WHY[i.why]}` : i.did) + (i.altered.length ? `. Its ${i.altered.join(" and ")} changed too, so check it on Intervals` : "");
  const undone = r.items.every(i => i.state === "undone"), none = r.items.every(i => i.state === "failed");
  return card(`${undone ? "Undone" : none ? "Not saved" : "Saved to your calendar"}, ${Week.ago(r.at, Date.now())}`, ...r.items.map(i => el("p", "saved", el("b", "", i.name), `: ${line(i)}`)),
    r.undo && !undone ? el("div", "acts", button("undo", "quiet", saving === "undo" ? "Putting it back" : "Undo", undoWeek, !!saving || !navigator.onLine)) : null);
}

// ---- the forecast ----
async function loadSky() {
  if (askingSky || !signedIn || !placeNow() || sky && sky.place === placeNow() && Date.now() - sky.at < FORECAST_MS) return;
  askingSky = true;
  const here = placeNow(), [lat, lon] = places()[here];
  try {
    const r = await fetch(`${FORECAST}?latitude=${lat}&longitude=${lon}&hourly=temperature_2m,precipitation_probability,precipitation,snowfall,weather_code,wind_speed_10m,wind_gusts_10m&temperature_unit=fahrenheit&wind_speed_unit=mph&precipitation_unit=inch&timezone=America%2FChicago&past_days=2&forecast_days=16`, { credentials: "omit", signal: AbortSignal.timeout(15000) });
    if (!r.ok) throw new Error("forecast");
    const data = await r.json();
    if (signedIn) { sky = { at: Date.now(), place: here, data }; try { store.set("forecast", sky); } catch { /* as above */ } }
  } catch { /* the week is still useful without it, and the page says so */ }
  askingSky = false;
  if (here !== placeNow()) return loadSky();
  if (tab === "plan") drawPlan();
}

// ---- drawing ----
function openPlan() {
  planFirst ??= Plan.opensOn(calendarToday());
  drawPlan();
  if (!raw || stale || Date.now() - raw.at > FRESH_MS) loadWeek();
  loadSky();
}
function drawPlan() {
  const box = $("plan-cards");
  if (document.activeElement?.type === "time") return;  // the time wheel is open: don't pull it away
  const today = calendarToday(), now = Week.monday(today);
  planFirst = Math.max(planFirst ?? Plan.opensOn(today), now);
  $("plan-back").disabled = planFirst <= now;
  $("plan-next").disabled = planFirst >= now + 7 * WEEKS_ON;
  $("plan-title").textContent = planFirst === now ? "This week" : planFirst === now + 7 ? "Next week" : "Week of " + Week.short(planFirst);
  const state = !raw ? "" : weekNote === "Updating" ? "updating" : "updated " + Week.ago(raw.at, Date.now()) + (weekNote ? ", " + weekNote : "");
  $("plan-sub").textContent = [`${Week.short(planFirst)} to ${Week.short(planFirst + 6)}`, state].filter(Boolean).join(", ");
  if (!raw) return box.replaceChildren(el("p", "dim pad", weekNote === "Updating" ? "Getting your week from Intervals." : weekNote === "offline" ? "Nothing saved on this phone yet. Open this once with a connection." : "Intervals isn't answering. Try again in a minute."));
  settleDrafts();
  const w = planWeek(), focus = document.activeElement?.id;
  if (picked && !w.items.some(i => i.id === picked && !i.dropped)) picked = null;
  box.replaceChildren(...(reviewing ? [reviewCard(w)] : [savedCard(), noteCard(), weekCard(w), settingsCard()]).filter(Boolean));
  if (focus && box.querySelector("#" + CSS.escape(focus))) $(focus).focus({ preventScroll: true });
}

function lastWeek() {
  const today = calendarToday(), now = Week.monday(today), from = Math.min(planFirst - 7, now);
  const r = Week.rides(raw.activities).filter(r => Week.day(r) >= from && Week.day(r) < from + 7);
  if (!r.length) return "";
  return `${from === now && Week.wd(today) < 5 ? "This week so far" : "Last week"}: ${Week.hours(r.reduce((a, x) => a + (x.moving_time || 0), 0))} h over ${r.length} ride${r.length === 1 ? "" : "s"}`;
}
const said = words => words.map(([text, bold]) => (bold ? el("b", "", text) : text));
function noteCard() {
  const n = Plan.checkin(raw.notes || [], calendarToday()), facts = lastWeek();
  if (!n) return facts ? el("p", "dim pad", facts) : null;
  const body = n.blocks.map(b => b.kind === "table" ? el("table", "", el("tbody", "", ...b.rows.map((r, k) => el("tr", "", ...r.map(c => el(k ? "td" : "th", "", ...said(c)))))))
    : el(b.kind === "h" ? "h3" : "p", b.kind === "li" ? "bullet" : "", ...said(b.words)));
  return card("Check-in, " + Week.dayName(n.day), el("div", "note", ...body), facts ? el("p", "dim gap", facts) : null);
}

function weekCard(w) {
  const changed = Plan.changes(w), dropped = w.items.filter(i => i.dropped), notes = Plan.notes(w), next = Week.ahead(raw.events, planFirst, calendarToday());
  const phase = Week.ahead(raw.events, planFirst, Math.max(calendarToday(), planFirst)).phase;
  const c = card("My week", w.away ? el("p", "head", "On a break") : null, el("div", "days", ...w.days.map(d => dayRow(d, w))));
  if (dropped.length) c.append(el("div", "facts", ...dropped.map(i => el("p", "gone", el("span", "", `${i.name}: dropped`), button("back-" + i.id, "quiet small", "Put back", () => act(() => change([i.id], d => { d.drop = d.drop.filter(x => x !== i.id); })))))));
  const h = Week.hours(w.minutes * 60), total = w.minutes ? `${h} h in all` : "Nothing planned yet";
  c.append(el("div", "facts", el("p", "dim", total + (w.target ? `, target ${Week.hours(w.target * 60)} h` : "")), ...notes.map(n => el("p", "", n)), planSaid ? el("p", "", planSaid) : null));
  const some = changed.length || draft().busy.length;
  c.append(el("div", "acts", w.away || !w.items.length ? null : button("suggest", "quiet", "Suggest a week", suggestWeek), some ? button("start-over", "quiet", "Start over", () => act(() => { delete drafts[planFirst]; keep(Plan.empty()); picked = null; })) : null,
    button("review", "wide", changed.length ? `Review ${changed.length} change${changed.length === 1 ? "" : "s"}` : "No changes to save", () => { reviewing = true; picked = null; drawPlan(); scrollTo(0, 0); }, !changed.length)));
  const about = [phase, next.race ? `${next.race.name}: ${next.race.when}` : ""].filter(Boolean);
  if (about.length) c.append(el("div", "facts", ...about.map(t => el("p", "dim", t))));
  return c;
}
function dayRow(d, w) {
  const s = d.past || d.off ? null : skyFor(d), name = Week.dayName(d.n), moving = w.items.find(i => i.id === picked);
  const busy = d.past || d.off ? null : button("busy-" + d.n, "busy", "", () => setBusy(d.n));
  if (busy) { busy.setAttribute("role", "switch"); busy.setAttribute("aria-checked", d.busy); busy.setAttribute("aria-label", `Busy on ${Plan.weekday(d.n)}`); busy.append(el("span", "", "Busy"), el("i")); }
  const r = el("div", "day" + (d.past ? " past" : "") + (d.busy ? " is-busy" : ""),
    el("div", "top", el("b", "when", name), el("div", "sky", d.off ? el("span", "", d.off) : null, s ? el("span", "", s.text) : null, s ? el("span", s.good ? "good" : "", [`${s.verdict} at ${s.at}`, s.ice].filter(Boolean).join(", ")) : null), busy));
  for (const x of d.races) r.append(el("p", "race-day", el("i", "mark"), x.name));
  for (const x of d.done) r.append(el("p", "done", el("b", "", x.name), el("span", "dim", x.mins ? Week.length(x.mins * 60) + ", ridden" : "ridden")));
  for (const i of d.items) r.append(...ride(i, d));
  if (moving && !d.past && !d.off && d.n !== moving.day) {
    const swap = d.items.filter(i => i.ride && i.fixed !== "time" && i.fixed !== "trip");
    r.append(el("div", "here", swap.length ? button("swap-" + d.n, "small", `Swap with ${swap[0].name}`, () => moveTo(d.n, swap.map(i => i.id))) : null,
      button("here-" + d.n, "small" + (swap.length ? " quiet" : ""), d.items.length ? "Add it here too" : `Move to ${Plan.wd3(d.n)}`, () => moveTo(d.n))));
  }
  return r;
}
function ride(i, d) {
  const on = picked === i.id, where = i.indoor === true ? "indoors" : i.indoor === false ? "outdoors" : "";
  const bits = [i.mins && Week.length(i.mins * 60), i.ride && (i.hard ? "hard" : "easy"), where, i.start !== null && `at ${Plan.clock(i.start)}`, i.day !== i.was && `was ${Plan.wd3(i.was)}`].filter(Boolean).join(", ");
  const b = button("ride-" + i.id, "ride" + (i.hard ? " hard" : "") + (d.busy ? " stuck" : ""), "", () => act(() => { picked = on ? null : i.id; }));
  b.setAttribute("aria-expanded", on);
  b.append(el("b", "", i.name), el("span", "dim", bits));
  if (d.busy) b.append(el("span", "needs", i.fixed ? "You're busy this day" : "Needs a new day"));
  if (!on) return [b];
  return [b, el("div", "tools", el("p", "dim", "Pick a day to move it, or:"),
    i.ride ? button("hard-" + i.id, "quiet small", i.hard ? "Call it easy" : "Call it hard", () => act(() => { const n = structuredClone(draft()); n.hard[i.id] = !i.hard; keep(n); })) : null,
    i.ride ? button("in-" + i.id, "quiet small", i.indoor === true ? "Outdoors" : "Indoors", () => act(() => change([i.id], n => { n.indoor[i.id] = i.indoor !== true; }))) : null,
    button("drop-" + i.id, "quiet small", "Drop it", () => act(() => { change([i.id], n => { delete n.moves[i.id]; delete n.indoor[i.id]; n.drop.push(i.id); }); picked = null; })))];
}
function reviewCard(w) {
  const list = Plan.changes(w), notes = Plan.notes(w);
  if (!list.length) { reviewing = false; return weekCard(w); }
  return card("Review", el("p", "head", list.length === 1 ? "One change" : `${list.length} changes`), el("div", "facts", ...list.map(c => el("p", "", el("b", "", c.name), `: ${c.what}`))),
    notes.length ? el("div", "facts", ...notes.map(n => el("p", "dim", n))) : null,
    el("div", "acts", button("plan-edit", "quiet", "Keep editing", () => { reviewing = false; drawPlan(); scrollTo(0, 0); }, !!saving), button("save", "wide", saving ? "Saving" : "Save to calendar", saveWeek, !!saving || !navigator.onLine || !savingWorks())),
    el("p", "dim gap", !navigator.onLine ? "You're offline, so saving is off. Your changes stay on this phone." : !savingWorks() ? "Saving isn't switched on yet. Your changes stay on this phone." : "This changes your Intervals.icu calendar. You can undo it."));
}
function settingsCard() {
  const reach = forecastHere() ? "" : askingSky ? "Getting the forecast." : "No forecast right now.";
  const beyond = !reach && !Plan.week(raw, planFirst, calendarToday()).days.some(d => skyFor(d)) ? "The forecast doesn't reach this week yet." : "";
  const hours = el("details", "", el("summary", "", "Usual ride times"), ...times().map((m, k) => {
    const input = el("input"); input.type = "time"; input.id = "time-" + k; input.value = `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
    const set = () => { const t = /^(\d\d):(\d\d)/.exec(input.value); if (t) { prefs.times = times().with(k, t[1] * 60 + Number(t[2])); store.set("prefs", prefs); } };
    input.addEventListener("change", set);
    input.addEventListener("blur", () => setTimeout(drawPlan, 0));
    return el("label", "time", el("span", "", Plan.weekday(4 + k)), input);
  }));
  hours.open = timesOpen;
  hours.addEventListener("toggle", () => { timesOpen = hours.open; });
  const choose = el("div", "places", ...Object.keys(places()).map(p => { const b = button("place-" + p, "", p, () => { prefs = { ...prefs, place: p }; store.set("prefs", prefs); drawPlan(); loadSky(); }); b.setAttribute("aria-pressed", p === placeNow()); return b; }));
  return card("Forecast for", choose, reach || beyond ? el("p", "dim gap", reach || beyond) : null, hours);
}
let timesOpen = false;

const planStep = n => { planFirst += 7 * n; picked = null; reviewing = false; planSaid = ""; drawPlan(); };
$("plan-back").addEventListener("click", () => planStep(-1));
$("plan-next").addEventListener("click", () => planStep(1));
$("plan-refresh").addEventListener("click", () => { loadWeek(); if (sky) sky.at = 0; loadSky(); });
document.addEventListener("visibilitychange", () => { if (!document.hidden && tab === "plan" && !$("plan").hidden) openPlan(); });
for (const t of ["online", "offline"]) window.addEventListener(t, () => { if (tab === "plan" && signedIn) { drawPlan(); if (navigator.onLine) loadSky(); } });

if (signedIn && $("setup").hidden) go(home());
