// The small server behind the page. It holds the Intervals key, checks who is asking, and answers a fixed list of requests.
// It is not a proxy: every address it calls on Intervals is written out below, and nothing from the phone is passed on as it came.
import { DurableObject } from "cloudflare:workers";
import { calendar, tell, undoable } from "./plan.js";

const COOKIE = "__Host-wellness", DAYS = 90, TRIES = 8, WINDOW_MS = 15 * 60000, ITERATIONS = 10000;
const FELT = ["fatigue", "soreness", "stress", "mood", "motivation", "injury"];
const FIELDS = {
  activities: "id,name,type,source,start_date_local,moving_time,elapsed_time,icu_average_watts,icu_training_load,submax_fatigue_test,paired_event_id,_note",
  wellness: "id,hrv,hrvSDNN,restingHR,tempRestingHR,sleepSecs,ctl,soreness,fatigue,injury",
  events: "id,category,name,type,start_date_local,end_date_local,moving_time,time_target,indoor",
  notes: "id,category,name,description,start_date_local",
};

class Refuse extends Error { constructor(status, body) { super("refused"); this.status = status; this.body = body; } }
const say = (status, body = {}, headers = {}) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "X-Robots-Tag": "noindex", ...headers } });

// ---- days: whole numbers, never moved between time zones ----
const DAY = 86400000;
function num(t) {
  const ms = /^\d{4}-\d\d-\d\d$/.test(t || "") ? Date.parse(t + "T00:00:00Z") : NaN;
  if (Number.isNaN(ms) || iso(ms / DAY) !== t) throw new Refuse(400);
  return ms / DAY;
}
const iso = n => new Date(n * DAY).toISOString().slice(0, 10);
/** The phone says what day it is there. It can only be a day either side of ours. */
function todayThere(t) { const n = num(t); if (Math.abs(n - Math.floor(Date.now() / DAY)) > 1) throw new Refuse(400); return n; }

// ---- Intervals ----
async function intervals(env, path, options = {}) {
  let r;
  try {
    r = await fetch(`${env.INTERVALS || "https://intervals.icu"}/api/v1/athlete/0/${path}`, { ...options, redirect: "manual", signal: AbortSignal.timeout(15000),
      headers: { Authorization: "Basic " + btoa("API_KEY:" + env.INTERVALS_KEY), ...(options.body ? { "Content-Type": "application/json" } : {}) } });
    if (!r.ok) throw new Refuse(502);
    return options.method === "DELETE" ? null : await r.json();
  } catch { throw new Refuse(502); }                     // never what Intervals said: it isn't the phone's business
}
const only = (row, fields) => Object.fromEntries(fields.filter(f => row?.[f] !== undefined).map(f => [f, row[f]]));

const ROUTES = {
  /** Everything Plan and Review show. */
  async "GET /api/week"(env, url, body, box) {
    const today = todayThere(url.searchParams.get("today")), weeks = Number(url.searchParams.get("weeks"));
    if (!Number.isInteger(weeks) || weeks < 1 || weeks > 260) throw new Refuse(400);
    const from = today - (today + 3) % 7 - 7 * weeks;
    const ask = (what, a, b, more = "") => intervals(env, `${what}?oldest=${iso(a)}&newest=${iso(b)}${more}&fields=${FIELDS[more ? "notes" : what]}`);
    // the calendar from further back: a phase or holiday that began earlier may still be on
    const [wellness, activities, events, notes] = await Promise.all([ask("wellness", from - 49, today + 190), ask("activities", from, today), ask("events", from - 90, today + 190), ask("events", today - 7, today + 1, "&category=NOTE")]);
    return { wellness, activities, events, notes, about: { ...JSON.parse(env.PERSONAL || "{}"), saving: env.SAVING || "off" }, last: await lastSave(box) };
  },
  /** The Daily answers for a day and the 60 before it. */
  async "GET /api/day"(env, url) {
    const date = num(url.searchParams.get("date"));
    const rows = await intervals(env, `wellness?oldest=${iso(date - 60)}&newest=${iso(date)}&fields=id,${FELT.join(",")}`);
    return rows.map(r => only(r, ["id", ...FELT]));
  },
  /** Saves Daily answers: those six, 1 to 4, and nothing else. */
  async "PUT /api/day"(env, url, body) {
    const date = num(body.date), fields = Object.entries(body.fields && typeof body.fields === "object" ? body.fields : {});
    if (date > Math.floor(Date.now() / DAY) + 1 || !fields.length || fields.some(([f, v]) => !FELT.includes(f) || ![1, 2, 3, 4].includes(v))) throw new Refuse(400);
    return only(await intervals(env, `wellness/${iso(date)}`, { method: "PUT", body: JSON.stringify(Object.fromEntries(fields)) }), ["id", ...FELT]);
  },
  /** The three calendar changes, and putting the last ones back. All the rules are in plan.js. */
  "POST /api/plan/save": (env, url, body, box) => changing(env, box, body, "save"),
  "POST /api/plan/undo": (env, url, body, box) => changing(env, box, body, "undo"),
};
const lastSave = async box => { const r = await box.latest(); return r ? { ...tell(r), undo: undoable(r) } : null; };
async function changing(env, box, body, what) {
  if (env.SAVING !== "on" && env.SAVING !== "test") throw new Refuse(403, { why: "off" });
  const today = todayThere(body.today), refuse = (status, more) => { throw new Refuse(status, more); };
  if (!(await box.lock())) refuse(409, { why: "busy" });  // one at a time
  try { return await calendar((path, options) => intervals(env, path, options), box, refuse, env.SAVING)[what](body, today); }
  finally { await box.unlock(); }
}

// ---- who is asking ----
const bytes = async text => new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
const hex = b => [...b].map(x => x.toString(16).padStart(2, "0")).join("");
const cookie = request => /^[0-9a-f]{64}$/.exec((request.headers.get("Cookie") || "").split(/;\s*/).find(c => c.startsWith(COOKIE + "="))?.slice(COOKIE.length + 1) || "")?.[0];
const setCookie = (value, seconds) => ({ "Set-Cookie": `${COOKIE}=${value}; Path=/; Max-Age=${seconds}; HttpOnly; Secure; SameSite=Strict` });
/** PASSCODE_HASH is "salt.hash" in hex. The passcode itself is random and long, made by server/setup.mjs. */
async function rightPasscode(typed, stored) {
  const [salt, want] = stored.split(".").map(h => new Uint8Array(h.match(/../g).map(x => parseInt(x, 16))));
  const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(typed), "PBKDF2", false, ["deriveBits"]);
  const got = new Uint8Array(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: ITERATIONS }, base, 256));
  return got.length === want.length && crypto.subtle.timingSafeEqual(got, want);
}
/** One home's addresses count as one: an IPv6 line is handed a whole /64. */
function whence(request) {
  const ip = request.headers.get("CF-Connecting-IP") || "local";
  if (!ip.includes(":")) return ip;
  const [head, tail] = ip.split("::"), a = head.split(":").filter(Boolean), b = tail === undefined ? [] : tail.split(":").filter(Boolean);
  return [...a, ...Array(Math.max(0, 8 - a.length - b.length)).fill("0"), ...b].slice(0, 4).join(":");
}

/** One small database: who is signed in, and wrong attempts. */
export class Box extends DurableObject {
  constructor(state, env) {
    super(state, env);
    this.sql = state.storage.sql;
    this.sql.exec("CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, pass TEXT, until INTEGER)");
    this.sql.exec("CREATE TABLE IF NOT EXISTS tries (whence TEXT, at INTEGER)");
    this.sql.exec("CREATE TABLE IF NOT EXISTS saves (id INTEGER PRIMARY KEY AUTOINCREMENT, record TEXT)");
    this.busyUntil = 0;
  }
  /** Counts the attempt before it is checked, so a burst can't slip past. */
  attempt(from) {
    this.sql.exec("DELETE FROM tries WHERE at < ?", Date.now() - WINDOW_MS);
    if (this.sql.exec("SELECT COUNT(*) AS n FROM tries WHERE whence = ?", from).one().n >= TRIES) return false;
    this.sql.exec("INSERT INTO tries VALUES (?, ?)", from, Date.now());
    return true;
  }
  open(id, pass, from) {
    this.sql.exec("DELETE FROM tries WHERE whence = ?", from);
    this.sql.exec("DELETE FROM sessions WHERE until < ? OR pass != ?", Date.now(), pass);
    this.sql.exec("INSERT INTO sessions VALUES (?, ?, ?)", id, pass, Date.now() + DAYS * DAY);
  }
  /** A new passcode signs everyone out, because sessions remember which one they were opened with. */
  known(id, pass) { return this.sql.exec("SELECT 1 FROM sessions WHERE id = ? AND pass = ? AND until > ?", id, pass, Date.now()).toArray().length === 1; }
  lock() { if (Date.now() < this.busyUntil) return false; this.busyUntil = Date.now() + 120000; return true; }
  unlock() { this.busyUntil = 0; }
  /** The last 50 saves, each with full copies of what it changed. */
  keep(record) {
    const { id } = this.sql.exec("INSERT INTO saves (record) VALUES (?) RETURNING id", JSON.stringify(record)).one();
    this.sql.exec("DELETE FROM saves WHERE id <= ?", id - 50);
    return id;
  }
  update(record) { this.sql.exec("UPDATE saves SET record = ? WHERE id = ?", JSON.stringify(record), record.id); }
  latest() { const [r] = this.sql.exec("SELECT id, record FROM saves ORDER BY id DESC LIMIT 1").toArray(); return r ? { ...JSON.parse(r.record), id: r.id } : null; }
  close(id) { this.sql.exec("DELETE FROM sessions WHERE id = ?", id); }
}

async function answer(request, env, ctx) {
  const url = new URL(request.url), what = `${request.method} ${url.pathname}`;
  if (!url.pathname.startsWith("/api/")) throw new Refuse(404);
  if (!env.PASSCODE_HASH || !env.INTERVALS_KEY) throw new Refuse(503);          // not set up yet
  const writing = request.method !== "GET";
  let body = {};
  if (writing) {
    // only this page may ask for changes: other sites can't send this Origin, or JSON without asking first
    if (request.headers.get("Origin") !== url.origin || !/^application\/json\b/.test(request.headers.get("Content-Type") || "")) throw new Refuse(403);
    const text = await request.text();
    if (text.length > 20000) throw new Refuse(413);
    try { body = JSON.parse(text); } catch { throw new Refuse(400); }
    if (!body || typeof body !== "object") throw new Refuse(400);
  }
  const box = env.BOX.get(env.BOX.idFromName("box")), pass = hex(await bytes(env.PASSCODE_HASH)), mine = cookie(request);
  if (what === "POST /api/sign-in") {
    const from = whence(request);
    if (!(await box.attempt(from))) throw new Refuse(429);
    const typed = typeof body.passcode === "string" ? body.passcode.toLowerCase().replace(/[^a-z0-9]/g, "") : "";
    if (typed.length > 200 || !(await rightPasscode(typed, env.PASSCODE_HASH))) throw new Refuse(401);
    const id = hex(crypto.getRandomValues(new Uint8Array(32)));
    await box.open(hex(await bytes(id)), pass, from);     // the database never holds a cookie that would work
    return say(200, {}, setCookie(id, DAYS * 86400));
  }
  if (what === "POST /api/sign-out") {
    if (mine) await box.close(hex(await bytes(mine)));
    return say(200, {}, setCookie("", 0));
  }
  if (!mine || !(await box.known(hex(await bytes(mine)), pass))) throw new Refuse(401);
  if (!Object.hasOwn(ROUTES, what)) throw new Refuse(404);
  const work = ROUTES[what](env, url, body, box);
  if (writing) ctx.waitUntil(work.catch(() => {}));       // a save finishes even if the phone goes away
  return say(200, await work);
}

export default {
  async fetch(request, env, ctx) {
    try { return await answer(request, env, ctx); }
    catch (e) { return e instanceof Refuse ? say(e.status, e.body) : say(500); }
  },
};
