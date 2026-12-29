"use strict";
const API = "https://intervals.icu/api/v1/athlete/0/wellness";

// Buttons run left to right as Intervals' values 1 to 4. Motivation is 1 = extreme, 4 = low.
const ROWS = [
  ["fatigue", "Fatigue", ["Low", "Avg", "High", "Extreme"]],
  ["soreness", "Soreness", ["Low", "Avg", "High", "Extreme"]],
  ["stress", "Stress", ["Low", "Avg", "High", "Extreme"]],
  ["mood", "Mood", ["Great", "Good", "OK", "Grumpy"]],
  ["motivation", "Motivation", ["Extreme", "High", "Avg", "Low"]],
  ["injury", "Injury", ["None", "Niggle", "Poor", "Injured"]],
];
const FIELDS = ROWS.map(r => r[0]);
const NEW_DAY_HOUR = 4;       // before 4am still counts as the day before
const LOOKBACK_DAYS = 60;     // how far back to look for the last injury answer
const RETRY_MS = [4000, 15000, 60000];

const $ = id => document.getElementById(id);
const store = {
  get(k, fallback) { try { return JSON.parse(localStorage.getItem("wellness-" + k)) ?? fallback; } catch { return fallback; } },
  set(k, v) { localStorage.setItem("wellness-" + k, JSON.stringify(v)); },
};

let key = store.get("key", "");
// Answers not yet confirmed by Intervals: {date: {fields: {fatigue: 2}, carry: true}}.
// carry = fill in injury from last time, once we know the day has none.
let queue = store.get("queue", {});
const known = {};             // date -> what Intervals has for it
const lastInjury = {};        // date -> last injury answer before that date
const writes = {};            // date -> number of saves started, so a slow read can't undo one
let today = logicalToday();
let day = today;
let sending = false, retries = 0, retryTimer = 0, hiddenAt = 0;
let trouble = "";             // text to show instead of the normal status

// ---- days ----
function iso(d) {
  return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
}
function logicalToday() {
  const d = new Date();
  if (d.getHours() < NEW_DAY_HOUR) d.setDate(d.getDate() - 1);
  return iso(d);
}
function shift(date, days) {
  const [y, m, d] = date.split("-").map(Number);
  return iso(new Date(y, m - 1, d + days, 12));
}
function pretty(date) {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(y, m - 1, d, 12).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" }).replace(",", "");
}

// ---- Intervals ----
const NOT_KEPT = "not kept";  // Intervals said yes but the value didn't change
class ApiError extends Error { constructor(status) { super("HTTP " + status); this.status = status; } }

async function call(url, options = {}, useKey = key) {
  const headers = { Authorization: "Basic " + btoa("API_KEY:" + useKey) };
  if (options.body) headers["Content-Type"] = "application/json";
  const r = await fetch(url, { ...options, headers, credentials: "omit", cache: "no-store", signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new ApiError(r.status);
  return r.json();
}

const pick = rec => Object.fromEntries(FIELDS.filter(f => rec && rec[f] >= 1).map(f => [f, rec[f]]));

async function read(date, useKey) {
  const before = writes[date] || 0;
  const list = await call(`${API}?oldest=${shift(date, -LOOKBACK_DAYS)}&newest=${date}`, {}, useKey);
  const days = list.filter(r => r.id <= date).sort((a, b) => (a.id < b.id ? -1 : 1));
  const past = days.filter(r => r.id < date && r.injury >= 1);
  lastInjury[date] = past.length ? past[past.length - 1].injury : null;
  if ((writes[date] || 0) === before) known[date] = pick(days.find(r => r.id === date));
}

// ---- saving ----
function answer(field, value) {
  const q = queue[day] ||= { fields: {}, carry: false };
  q.fields[field] = value;
  if (field === "injury") q.carry = false;
  else if (q.fields.injury === undefined && !(known[day] && known[day].injury)) q.carry = true;
  store.set("queue", queue);
  trouble = "";
  render();
  send();
}

async function send() {
  if (sending || !key) return;
  clearTimeout(retryTimer);
  sending = true;
  try {
    let date;
    while ((date = Object.keys(queue).sort()[0])) {
      render();
      await sendDay(date);
    }
    retries = 0;
    trouble = "";
  } catch (e) {
    if (e.status === 401 || e.status === 403) { askForKey("Intervals didn't accept your key. Paste it again. Your answers are still here."); }
    else {
      trouble = e.status === NOT_KEPT ? "Intervals didn't keep that. Try again later." : e.status ? "Intervals isn't answering. Will retry." : "No connection. Kept on this phone.";
      if (!document.hidden && e.status !== NOT_KEPT) retryTimer = setTimeout(send, RETRY_MS[Math.min(retries++, RETRY_MS.length - 1)]);
    }
  } finally {
    sending = false;
    render();
  }
}

async function sendDay(date) {
  const q = queue[date];
  if (q.carry) {
    await read(date);         // never guess: the day may already have an injury answer
    if (q.carry) {            // still wanted: injury wasn't tapped while we were reading
      if (!known[date]?.injury && lastInjury[date]) q.fields.injury = lastInjury[date];
      q.carry = false;
      store.set("queue", queue);
    }
  }
  const sent = { ...q.fields };
  writes[date] = (writes[date] || 0) + 1;
  let got = await call(`${API}/${date}`, { method: "PUT", body: JSON.stringify(sent) });
  writes[date]++;
  known[date] = pick(got);
  if (Object.keys(sent).some(f => known[date][f] !== sent[f])) await read(date);
  const lost = Object.keys(sent).filter(f => known[date][f] !== sent[f]);
  if (lost.length) throw new ApiError(NOT_KEPT);
  for (const f in sent) if (q.fields[f] === sent[f]) delete q.fields[f];
  if (!Object.keys(q.fields).length && !q.carry) delete queue[date];
  store.set("queue", queue);
}

// ---- screen ----
function buildRows() {
  for (const [field, name, options] of ROWS) {
    const set = document.createElement("div");
    set.id = "row-" + field;
    set.className = "row";
    set.setAttribute("role", "radiogroup");
    set.setAttribute("aria-label", name);
    const head = document.createElement("div");
    head.className = "name";
    head.append(name, document.createElement("small"));
    const opts = document.createElement("div");
    opts.className = "opts";
    options.forEach((text, i) => {
      const label = document.createElement("label");
      const input = document.createElement("input");
      input.type = "radio"; input.name = field; input.value = i + 1;
      // click, not change, so tapping the already chosen answer still counts
      input.addEventListener("click", () => answer(field, i + 1));
      label.append(input, text);
      opts.append(label);
    });
    set.append(head, opts);
    $("rows").append(set);
  }
}

function render() {
  $("date-text").textContent = pretty(day);
  $("date").value = day;
  $("date").max = today;
  const values = { ...known[day], ...queue[day]?.fields };
  const carry = values.injury ? null : lastInjury[day];
  for (const f of FIELDS) {
    document.querySelectorAll(`#row-${f} input`).forEach(input => {
      input.checked = values[f] === Number(input.value);
      input.parentNode.classList.toggle("carry", f === "injury" && carry === Number(input.value));
    });
  }
  document.querySelector("#row-injury small").textContent = carry ? "same as last time" : "";

  const pending = Object.keys(queue).length > 0;
  const s = $("status");
  s.classList.toggle("bad", !!trouble);
  s.textContent = trouble || (pending ? "Saving…" : !known[day] ? "Loading…" : Object.keys(known[day]).length ? "Saved ✓" : "");
}

async function open(date) {
  day = date;
  if (!Object.keys(queue).length) trouble = "";
  render();
  if (!key) return;
  send();
  try { await read(date); }
  catch (e) {
    if (e.status === 401 || e.status === 403) return askForKey("Intervals didn't accept your key. Paste it again.");
    if (day === date && !trouble) trouble = e.status ? "Intervals isn't answering." : "No connection.";
  }
  if (day === date) render();
}

function show(id) { for (const s of ["check", "install", "setup"]) $(s).hidden = s !== id; }
function askForKey(message) { $("key-error").textContent = message || ""; show("setup"); }

$("key-form").addEventListener("submit", async e => {
  e.preventDefault();
  const typed = $("key").value.trim();
  if (!typed) return;
  $("connect").disabled = true;
  $("key-error").textContent = "";
  try {
    if (/[^\x21-\x7e]/.test(typed)) throw new ApiError(401);
    await read(day, typed);
    key = typed;
    store.set("key", key);
    $("key").value = "";
    show("check");
    open(day);
  } catch (err) {
    $("key-error").textContent = err.status === 401 || err.status === 403 ? "Intervals didn't accept that key. Check you copied all of it."
      : err.status ? "Intervals isn't answering. Try again in a minute." : "No connection. Try again when you're online.";
  } finally { $("connect").disabled = false; }
});
$("use-here").addEventListener("click", () => askForKey());
$("date").addEventListener("change", e => open(e.target.value && e.target.value <= today ? e.target.value : today));

// iOS brings back yesterday's page as it was, so recheck the day each time it's shown.
function resume() {
  if (document.hidden) { hiddenAt = Date.now(); return; }
  if (!key) return;
  const now = logicalToday();
  const away = hiddenAt && Date.now() - hiddenAt > 5 * 60000;
  const next = now !== today || away ? now : day;
  today = now;
  hiddenAt = 0;
  retries = 0;
  open(next);
}
document.addEventListener("visibilitychange", resume);
window.addEventListener("pageshow", e => { if (e.persisted) resume(); });
window.addEventListener("online", () => { retries = 0; open(day); });
setInterval(() => { if (!document.hidden && logicalToday() !== today) resume(); }, 30000);

buildRows();
render();
if (key) { show("check"); open(day); }
else if (navigator.standalone === false) show("install");   // iPhone Safari, not yet on the home screen
else show("setup");

if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js", { updateViaCache: "none" }).catch(() => {});
