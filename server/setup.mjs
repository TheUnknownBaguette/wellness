// Gives the server its two secrets. Run it yourself, in your own terminal: node server/setup.mjs
// It asks for your Intervals.icu key, checks it works, makes a new passcode and shows it once. Neither is written to a file.
// Run it again any time to change either; a new passcode signs every device out.
import { pbkdf2Sync, randomBytes, randomInt } from "node:crypto";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { delimiter, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { emitKeypressEvents } from "node:readline";

function hidden(question) {
  return new Promise((done, stop) => {
    if (!process.stdin.isTTY) return stop(new Error("Run this in a terminal window."));
    process.stdout.write(question);
    let text = "";
    emitKeypressEvents(process.stdin);
    process.stdin.setRawMode(true);
    process.stdin.resume();
    const finish = () => { process.stdin.setRawMode(false); process.stdin.pause(); process.stdin.off("keypress", press); process.stdout.write("\n"); };
    const press = (c, k) => {
      if (k?.ctrl && k.name === "c") { finish(); process.exit(1); }
      if (k?.name === "return" || k?.name === "enter") { finish(); return done(text.trim()); }
      if (k?.name === "backspace") { if (text) { text = text.slice(0, -1); process.stdout.write("\b \b"); } return; }
      if (c && c >= " ") { text += c; process.stdout.write("*"); }
    };
    process.stdin.on("keypress", press);
  });
}

// personal.json stays on this computer (git ignores it): {places: {name: [lat, lon]}, times: [minutes, Monday first], fixed: ["names that never move"]}
const root = fileURLToPath(new URL("..", import.meta.url));
let personal = "{}";
try { personal = JSON.stringify(JSON.parse(readFileSync(root + "personal.json", "utf8"))); } catch (e) { if (e.code !== "ENOENT") { console.log("personal.json isn't valid JSON. Nothing was changed."); process.exit(1); } }

const wrangler = (args, more) => spawnSync("npx --yes wrangler@4 " + args, { cwd: root, shell: true, env: { ...process.env, WRANGLER_HIDE_BANNER: "true", PATH: dirname(process.execPath) + delimiter + process.env.PATH }, ...more });
const quiet = { stdio: "ignore" };
console.log("Checking your Cloudflare sign-in...");
const signedIn = () => wrangler("whoami --json", quiet).status === 0, found = () => wrangler("deployments list --name wellness", quiet).status === 0;
if (!signedIn() || !found()) {
  // no browser is opened: it could be the wrong profile
  console.log("\nThis terminal needs to sign in to the Cloudflare account your server is on.\nCopy the long link below into the browser window that uses that account, and allow it. Then come back here.\n");
  if (wrangler("login --browser=false", { stdio: "inherit" }).status !== 0) { console.log("Cloudflare sign-in didn't finish. Nothing was changed."); process.exit(1); }
  if (!found()) { console.log("I can't find your server on that Cloudflare account, so it's probably the wrong one. Nothing was changed. Run this again to pick another."); process.exit(1); }
}

console.log("Your key is near the bottom of https://intervals.icu/settings, under Developer Settings.");
const key = await hidden("Paste your Intervals.icu API key and press Enter: ");
if (!/^[\x21-\x7e]+$/.test(key)) { console.log("That doesn't look like a key. Nothing was changed."); process.exit(1); }
const day = new Date().toISOString().slice(0, 10);
const r = await fetch(`https://intervals.icu/api/v1/athlete/0/wellness?oldest=${day}&newest=${day}&fields=id`, { headers: { Authorization: "Basic " + btoa("API_KEY:" + key) } }).catch(() => null);
if (!r?.ok) { console.log(r?.status === 401 || r?.status === 403 ? "Intervals didn't accept that key. Nothing was changed." : "Couldn't reach Intervals to check the key. Nothing was changed."); process.exit(1); }

const LETTERS = "abcdefghjkmnpqrstuvwxyz23456789";                       // none that look alike
const groups = Array.from({ length: 6 }, () => Array.from({ length: 4 }, () => LETTERS[randomInt(LETTERS.length)]).join(""));
const salt = randomBytes(16), hash = pbkdf2Sync(groups.join(""), salt, 10000, 32, "sha256");
console.log("Your key works. Sending it to your server...");
// one command line, no words of yours in it: the secrets go in through its input, where nothing logs them
const sent = wrangler("secret bulk", { input: JSON.stringify({ INTERVALS_KEY: key, PERSONAL: personal, PASSCODE_HASH: `${salt.toString("hex")}.${hash.toString("hex")}` }), stdio: ["pipe", "ignore", "inherit"] });
if (sent.status !== 0) { console.log("Cloudflare didn't take it, so nothing was changed."); process.exit(1); }
console.log(`\nDone. Your passcode, shown only this once:\n\n    ${groups.join("-")}\n\nSave it in your password manager, then clear this window.`);
