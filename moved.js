"use strict";
// Empties what the old page kept here. Other pages share this address, so only keys starting "wellness-" are touched.
const WORDS = { fatigue: ["low", "avg", "high", "extreme"], soreness: ["low", "avg", "high", "extreme"], stress: ["low", "avg", "high", "extreme"], mood: ["great", "good", "OK", "grumpy"], motivation: ["extreme", "high", "avg", "low"], injury: ["none", "niggle", "poor", "injured"] };
let queue = {};
try { queue = JSON.parse(localStorage.getItem("wellness-queue")) || {}; } catch { /* nothing readable to show */ }
const unsent = Object.entries(queue).filter(([, q]) => Object.keys(q?.fields || {}).length);
document.getElementById("cleared").hidden = !localStorage.getItem("wellness-key");
for (const k of Object.keys(localStorage)) if (k.startsWith("wellness-") && !(k === "wellness-queue" && unsent.length)) localStorage.removeItem(k);
for (const [date, q] of unsent) {
  const li = document.createElement("li");
  li.textContent = `${date}: ` + Object.entries(q.fields).map(([f, v]) => `${f} ${WORDS[f]?.[v - 1] ?? v}`).join(", ");
  document.querySelector("#unsent ul").append(li);
}
document.getElementById("unsent").hidden = !unsent.length;
