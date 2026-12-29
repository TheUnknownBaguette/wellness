// The only code that changes the calendar. Three changes and no others: move a workout to another day of its week, set indoor or outdoor, drop it.
// The phone says which; every call to Intervals is worked out here. A full copy is kept before anything is written, so Undo can put it back.
const DAY = 86400000, WD = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const iso = n => new Date(n * DAY).toISOString().slice(0, 10);
const dayOf = t => Date.parse(String(t).slice(0, 10) + "T00:00:00Z") / DAY;
const wd = n => WD[(n + 3) % 7];
const indoor = e => (typeof e.indoor === "boolean" ? e.indoor : null);
/** What must not change when a workout is moved. */
const KEPT = { name: "name", type: "sport", description: "description", moving_time: "length", icu_training_load: "load", workout_doc: "steps" };
/** What a dropped workout is made again from. Ids, owners and fitness are Intervals' own to fill in. */
const REMAKE = ["category", "start_date_local", "end_date_local", "type", "sub_type", "name", "description", "indoor", "color", "moving_time", "icu_training_load", "target", "workout_doc", "distance", "load_target", "time_target", "distance_target", "tags", "carbs_per_hour", "not_on_fitness_chart", "show_as_note", "show_on_ctl_line", "hide_from_athlete", "athlete_cannot_edit"];

/** The same thing written the same way, whatever order its parts came in. */
const flat = v => JSON.stringify(v ?? null, (k, x) => (x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x));
/** What the week looked like. planpage.js makes the same list from what is on the screen. */
export const seen = (events, first) => events.filter(e => e.start_date_local && dayOf(e.start_date_local) >= first && dayOf(e.start_date_local) < first + 7)
  .map(e => flat([String(e.id), e.category, e.start_date_local, e.name, indoor(e), e.moving_time, e.time_target])).sort();
const shift = (t, days) => (t ? iso(dayOf(t) + days) + String(t).slice(10) : t);
const words = i => (i.drop ? "dropped" : [i.day !== undefined && `${wd(dayOf(i.copy.start_date_local))} to ${wd(i.day)}`, i.indoor !== undefined && (i.indoor ? "indoors" : "outdoors")].filter(Boolean).join(", "));
const inPlace = (i, e) => (i.drop ? !e : !!e && (i.day === undefined || e.start_date_local === shift(i.copy.start_date_local, i.day - dayOf(i.copy.start_date_local))) && (i.indoor === undefined || indoor(e) === i.indoor));
const altered = (i, e) => (i.drop || !e ? [] : Object.keys(KEPT).filter(k => !(k === "icu_training_load" && i.indoor !== undefined) && flat(e[k]) !== flat(i.row[k])).map(k => KEPT[k]));

/** ask(path, options) calls Intervals and throws if it says no. refuse(status, body) stops everything. */
export function calendar(ask, box, refuse, mode) {
  const list = first => ask(`events?oldest=${iso(first)}&newest=${iso(first + 6)}`);
  const put = (id, body) => ask(`events/${id}`, { method: "PUT", body: JSON.stringify(body) });

  async function save(body, today) {
    const first = body.first, changes = body.changes;
    if (!Number.isInteger(first) || (first + 3) % 7 !== 0 || first + 6 < today || first > today + 190) refuse(400);
    if (!Array.isArray(changes) || !changes.length || changes.length > 14 || !Array.isArray(body.seen) || body.seen.length > 60) refuse(400);
    const items = changes.map(c => {
      const i = { id: String(c?.id) };
      if (!/^\d{1,15}$/.test(i.id)) refuse(400);
      if (c.drop === true) i.drop = true;
      if (c.day !== undefined) { if (!Number.isInteger(c.day) || c.day < Math.max(first, today) || c.day > first + 6) refuse(400); i.day = c.day; }
      if (c.indoor !== undefined) { if (typeof c.indoor !== "boolean") refuse(400); i.indoor = c.indoor; }
      if (i.drop ? i.day !== undefined || i.indoor !== undefined : i.day === undefined && i.indoor === undefined) refuse(400);
      return i;
    });
    if (new Set(items.map(i => i.id)).size !== items.length) refuse(400);

    const now = await list(first);
    if (flat(seen(now, first)) !== flat([...body.seen].map(String).sort())) refuse(409, { why: "changed" });
    for (const i of items) {
      i.row = now.find(e => String(e.id) === i.id);
      if (!i.row || i.row.category !== "WORKOUT" || i.row.athlete_cannot_edit || dayOf(i.row.start_date_local) < Math.max(first, today) || dayOf(i.row.start_date_local) > first + 6) refuse(400);
      if (mode === "test" && !/^plan test\b/i.test(i.row.name || "")) refuse(403, { why: "test" });
      if (i.day === dayOf(i.row.start_date_local)) refuse(400);
    }
    await Promise.all(items.map(async i => { i.copy = await ask(`events/${i.id}`); if (String(i.copy?.id) !== i.id) refuse(502); }));
    const record = { at: Date.now(), first, items };
    record.id = await box.keep(record);                  // the copies are safe before the first write

    for (const i of items) {
      try {
        if (i.drop) await ask(`events/${i.id}`, { method: "DELETE" });
        else await put(i.id, { ...(i.day === undefined ? {} : moved(i.copy, i.day)), ...(i.indoor === undefined ? {} : { indoor: i.indoor }) });
        i.state = "saved";
      } catch { i.state = "unsure"; }                    // its answer may have been lost: the look below settles it
    }
    return finish(record, async () => {
      const after = await list(first);                   // what the calendar says, not what the calls said
      for (const i of items) { const e = after.find(e => String(e.id) === i.id); i.state = inPlace(i, e) ? "saved" : "failed"; i.altered = altered(i, e); }
    });
  }
  const moved = (e, day) => { const by = day - dayOf(e.start_date_local); return { start_date_local: shift(e.start_date_local, by), ...(e.end_date_local ? { end_date_local: shift(e.end_date_local, by) } : {}) }; };
  async function finish(record, look) {
    let checked = true;
    try { await look(); } catch { checked = false; }
    await box.update(record);
    return { checked, ...tell(record) };
  }

  async function undo(body, today) {
    const record = await box.latest();
    if (!record || record.id !== body.id) refuse(409, { why: "changed" });
    const now = await list(record.first);
    for (const i of record.items.filter(i => ["saved", "unsure"].includes(i.state) && !i.undone)) {
      const e = now.find(e => String(e.id) === i.id);
      i.why = "";
      if (dayOf(i.copy.start_date_local) < today) { i.why = "past"; continue; }
      // someone changed it since: it isn't ours to put back
      if (i.drop ? e : !inPlace(i, e)) { i.why = "changed"; continue; }
      try {
        if (i.drop) {
          // a try whose answer got lost may have worked: never make it twice
          const twin = i.tried && now.find(x => x.category === "WORKOUT" && x.name === i.copy.name && x.start_date_local === i.copy.start_date_local && !(record.before || []).includes(String(x.id)));
          if (twin) { i.newId = String(twin.id); i.undone = true; continue; }
          if (!i.tried) { i.tried = true; record.before = now.map(x => String(x.id)); await box.update(record); }
          const made = await ask("events", { method: "POST", body: JSON.stringify(Object.fromEntries(REMAKE.filter(k => i.copy[k] !== undefined && i.copy[k] !== null).map(k => [k, i.copy[k]]))) });
          i.newId = String(made.id);
        } else {
          await put(i.id, { ...(i.day === undefined ? {} : { start_date_local: i.copy.start_date_local, ...(i.copy.end_date_local ? { end_date_local: i.copy.end_date_local } : {}) }), ...(i.indoor === undefined ? {} : { indoor: indoor(i.copy) }) });
        }
        i.undone = true;
      } catch { i.why = "failed"; }
    }
    return finish(record, async () => {
      const after = await list(record.first);
      for (const i of record.items.filter(i => i.undone || i.why === "failed")) {
        const e = after.find(e => String(e.id) === (i.newId || i.id));
        i.undone = !!e && e.start_date_local === i.copy.start_date_local && (i.indoor === undefined || indoor(e) === indoor(i.copy));
        i.why = i.undone ? "" : "failed";
        i.altered = i.undone ? altered({ row: i.row }, e) : [];
      }
    });
  }
  return { save, undo };
}
/** What the phone is told about a save: names and words, no copies. */
export const tell = r => ({ id: r.id, at: r.at, first: r.first, items: r.items.map(i => ({ id: i.id, name: i.copy.name || "Workout", did: words(i), state: i.undone ? "undone" : i.state || "failed", why: i.why || "", altered: i.altered || [] })) });
/** Whether anything in it could still be put back. */
export const undoable = r => r.items.some(i => ["saved", "unsure"].includes(i.state) && !i.undone && !["past", "changed"].includes(i.why));
