# Wellness

A one-screen daily wellness check for [Intervals.icu](https://intervals.icu), made for a phone's home screen.
**Daily:** tap fatigue, soreness, stress, mood, motivation and injury; each tap saves by itself.

- A small Cloudflare Worker (`server/worker.js`) serves the page and holds the Intervals.icu API key. The key never reaches the phone or this repo.
- Sign in with one long random passcode, stored hashed. The cookie lasts 90 days. Nothing shows without it.
- The server answers a fixed list of requests: read the weeks, read a day, save the six Daily answers, save or undo a plan. `SAVING` in `wrangler.json` is `off`, `test` (only a workout named "Plan test") or `on`.
- Before 4am counts as the day before. Tap the date to change the day.
- Injury carries over from your last answer. It's saved with your first tap of the day unless the day already has one.
- With no signal, answers wait on the phone and send the next time the page is open online.

The app opens on Daily until all six are answered for the day, then on Plan at weekends and Review otherwise.

**Review** shows the week's rides, recovery against your usual range, Intervals' fatigue check and the fitness line. It only reads. The last good answer is kept on the phone, so it opens without signal. Sign out (at the bottom) clears everything saved on the phone.

**Plan** shows a week day by day with the forecast (Open-Meteo). Mark busy days, move, swap or drop rides, or ask for a suggestion made by fixed rules. Changes stay on the phone until you save them. Saving can only move a workout within its week, set indoor or outdoor, or drop it; a full copy is kept first so it can be undone.

**Set up on iPhone:** open the page in Safari, Share, Add to Home Screen, open it from the icon, then sign in.

**Set up the server:** needs Node and a free Cloudflare account.

1. Optional: `personal.json` (ignored by git) with `places` (`{"Name": [lat, lon]}`), `times` (seven usual ride times in minutes, Monday first) and `fixed` (words in the names of rides that never move).
2. `npx wrangler@4 deploy`
3. `node server/setup.mjs` asks for your Intervals.icu key and shows your new passcode once. Run it again to change either; a new passcode signs every device out.

**Changing it:** bump `VERSION` in `app/sw.js` with every change, or phones keep the old copy.
`app/week.js` holds the weekly rules, `app/plan.js` the planning rules. Test them with `node tests/week.test.js` and `node tests/plan.test.js`, and the server with `python tests/server.test.py` and `python tests/save.test.py`.
`python tests/fake_intervals.py` runs the whole thing against a made-up Intervals (passcode: `fake`).
