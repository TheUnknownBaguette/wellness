"use strict";
// Talks only to its own small server, which holds the Intervals key and checks the sign-in cookie. No key ever comes here.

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
const GROUPS = [["fatigue", "soreness", "stress", "mood", "motivation"], ["injury"]];  // injury carries over, so it sits apart
const RETRY_MS = [4000, 15000, 60000];

const $ = id => document.getElementById(id);
const store = {
  get(k, fallback) { try { return JSON.parse(localStorage.getItem("wellness-" + k)) ?? fallback; } catch { return fallback; } },
  set(k, v) { localStorage.setItem("wellness-" + k, JSON.stringify(v)); },
};

let signedIn = store.get("in", false);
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
class ApiError extends Error { constructor(status, why) { super("HTTP " + status); this.status = status; this.why = why; } }

async function call(path, method = "GET", body, wait = 15000) {
  const r = await fetch("/api/" + path, { method, ...(body ? { body: JSON.stringify(body), headers: { "Content-Type": "application/json" } } : {}), credentials: "same-origin", cache: "no-store", signal: AbortSignal.timeout(wait) });
  if (!r.ok) throw new ApiError(r.status, (await r.json().catch(() => ({}))).why);
  return r.json();
}

const pick = rec => Object.fromEntries(FIELDS.filter(f => rec && rec[f] >= 1).map(f => [f, rec[f]]));

async function read(date) {
  const before = writes[date] || 0;
  const list = await call("day?date=" + date);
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
  if (sending || !signedIn) return;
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
    if (e.status === 401) { askForKey("Please sign in again. Your answers are still here."); }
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
  let got = await call("day", "PUT", { date, fields: sent });
  writes[date]++;
  known[date] = pick(got);
  if (Object.keys(sent).some(f => known[date][f] !== sent[f])) await read(date);
  const lost = Object.keys(sent).filter(f => known[date][f] !== sent[f]);
  if (lost.length) throw new ApiError(NOT_KEPT);
  for (const f in sent) if (q.fields[f] === sent[f]) delete q.fields[f];
  if (!Object.keys(q.fields).length && !q.carry) delete queue[date];
  store.set("queue", queue);
  document.dispatchEvent(new Event("wellness-saved"));   // the Weekly page counts these
}

// ---- screen ----
// The widgets' spring: no bounce, and a new target keeps the speed it already has, so it can be redirected mid-slide.
const RESPONSE = 0.34;
const calm = matchMedia("(prefers-reduced-motion: reduce)");
const thumbs = {};            // field -> {el, x, on, day}: x in answers from the left, on = 0 hidden to 1 shown
let ticking = 0;
const rest = v => ({ at: v, v: 0, to: v });

function tick(now) {
  const dt = Math.min((now - ticking) / 1000, 0.05), w = 2 * Math.PI / RESPONSE;
  ticking = now;
  let moving = false;
  for (const t of Object.values(thumbs)) {
    for (const s of [t.x, t.on]) {
      const d = s.at - s.to, c = s.v + w * d, e = Math.exp(-w * dt);
      s.at = s.to + (d + c * dt) * e;
      s.v = (s.v - w * c * dt) * e;
      if (Math.abs(s.at - s.to) < 0.001 && Math.abs(s.v) < 0.01) { s.at = s.to; s.v = 0; } else moving = true;
    }
    place(t);
  }
  if (moving) requestAnimationFrame(tick); else ticking = 0;
}
function place(t) {
  t.el.style.transform = `translateX(${t.x.at * 100}%) scale(${0.86 + 0.14 * t.on.at})`;
  t.el.style.opacity = t.on.at;
}
function slide(field, value) {
  const t = thumbs[field];
  // Another day's answers are not this one's moving: they are simply there. A first answer appears where you tapped.
  if (t.day !== day || calm.matches) { t.day = day; t.on = rest(value ? 1 : 0); if (value) t.x = rest(value - 1); return place(t); }
  if (value) { if (t.on.to === 0 && t.on.at < 0.05) t.x = rest(value - 1); else t.x.to = value - 1; }
  t.on.to = value ? 1 : 0;
  if (!ticking && (t.x.at !== t.x.to || t.on.at !== t.on.to)) { ticking = performance.now(); requestAnimationFrame(tick); }
}

function buildRows() {
  const cards = GROUPS.map(fields => {
    const card = document.createElement("div");
    card.className = "group card";
    card.style.setProperty("--n", fields.length);
    $("rows").append(card);
    return card;
  });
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
    const thumb = document.createElement("i");
    thumb.className = "thumb";
    opts.append(thumb);
    thumbs[field] = { el: thumb, x: rest(0), on: rest(0), day: "" };
    options.forEach((text, i) => {
      const label = document.createElement("label");
      const input = document.createElement("input");
      input.type = "radio"; input.name = field; input.value = i + 1;
      // click, not change, so tapping the already chosen answer still counts
      input.addEventListener("click", () => answer(field, i + 1));
      const words = document.createElement("span");
      words.textContent = text;
      label.append(input, words);
      opts.append(label);
    });
    set.append(head, opts);
    cards[GROUPS.findIndex(g => g.includes(field))].append(set);
  }
}

/** Whether today's six are all answered, sent or not. Remembered, so the app knows which page to open on before Intervals replies. */
const answered = () => store.get("done", "") === logicalToday();
function noteAnswered() {
  const values = { ...known[today], ...queue[today]?.fields };
  if (!answered() && FIELDS.every(f => values[f] || (f === "injury" && queue[today]?.carry))) store.set("done", today);
}

function render() {
  noteAnswered();
  $("date-text").textContent = pretty(day);
  $("date").value = day;
  $("date").max = today;
  $("back").hidden = day === today;
  const values = { ...known[day], ...queue[day]?.fields };
  const carry = values.injury ? null : lastInjury[day];
  for (const f of FIELDS) {
    document.querySelectorAll(`#row-${f} input`).forEach(input => {
      input.checked = values[f] === Number(input.value);
    });
    slide(f, values[f] || (f === "injury" && carry) || 0);
  }
  $("row-injury").classList.toggle("carry", !!carry);
  document.querySelector("#row-injury small").textContent = carry ? "same as last time" : "";

  const pending = Object.keys(queue).length > 0;
  const s = $("status");
  const saved = !trouble && !pending && known[day] && Object.keys(known[day]).length > 0;
  s.classList.toggle("bad", !!trouble);
  s.classList.toggle("saved", !!saved);
  s.textContent = trouble || (pending ? "Saving…" : !known[day] ? "Loading…" : saved ? "Saved" : "Tap how you feel");
}

async function open(date) {
  day = date;
  if (!Object.keys(queue).length) trouble = "";
  render();
  if (!signedIn) return;
  send();
  try { await read(date); }
  catch (e) {
    if (e.status === 401) return askForKey("Please sign in again.");
    if (day === date && !trouble) trouble = e.status ? "Intervals isn't answering." : "No connection.";
  }
  if (day === date) render();
}

const PAGES = ["plan", "week", "check"];
function show(id) {
  for (const s of ["check", "week", "plan", "install", "setup"]) $(s).hidden = s !== id;
  $("tabs").hidden = !PAGES.includes(id);
  for (const t of PAGES) if (t === id) $("tab-" + t).setAttribute("aria-current", "page"); else $("tab-" + t).removeAttribute("aria-current");
}
function askForKey(message) { $("key-error").textContent = message || ""; show("setup"); }

$("key-form").addEventListener("submit", async e => {
  e.preventDefault();
  const typed = $("passcode").value.trim();
  if (!typed) return;
  $("connect").disabled = true;
  $("key-error").textContent = "";
  try {
    await call("sign-in", "POST", { passcode: typed });
    signedIn = true;
    store.set("in", true);
    localStorage.removeItem("wellness-out");
    $("passcode").value = "";
    go(home());
    open(day);
  } catch (err) {
    $("key-error").textContent = err.status === 401 ? "That's not the passcode. Check you copied all of it."
      : err.status === 429 ? "Too many tries. Wait 15 minutes." : err.status === 503 ? "The server isn't set up yet." : err.status ? "Something went wrong. Try again in a minute." : "No connection. Try again when you're online.";
  } finally { $("connect").disabled = false; }
});
$("use-here").addEventListener("click", () => askForKey());
$("back").addEventListener("click", () => open(today));
document.addEventListener("touchstart", () => {}, { passive: true });   // without this iOS shows no pressed state
$("date").addEventListener("change", e => open(e.target.value && e.target.value <= today ? e.target.value : today));

// iOS brings back yesterday's page as it was, so recheck the day each time it's shown.
function resume() {
  if (document.hidden) { hiddenAt = Date.now(); return; }
  if (!signedIn) return;
  const now = logicalToday();
  const away = hiddenAt && Date.now() - hiddenAt > 5 * 60000;
  const next = now !== today || away ? now : day;
  if (now !== today && hiddenAt && !answered()) go("check");   // a new day starts on Daily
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
if (signedIn) open(day);                       // planpage.js picks the page to open on
else if (navigator.standalone === false) show("install");   // iPhone Safari, not yet on the home screen
else show("setup");
// Signed out without signal: tell the server now, so the old cookie stops working.
const finishSignOut = () => { if (store.get("out", false) && !signedIn) call("sign-out", "POST", {}).then(() => localStorage.removeItem("wellness-out")).catch(() => {}); };
finishSignOut();
window.addEventListener("online", finishSignOut);

if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js", { updateViaCache: "none" }).catch(() => {});
