# Wellness

A one-screen daily wellness check for [Intervals.icu](https://intervals.icu), made for a phone's home screen.
Tap fatigue, soreness, stress, mood, motivation and injury; each tap saves by itself.

- Static files, no server and nothing loaded from anywhere else. The page talks straight to Intervals.icu.
- Your API key and any unsent answers are kept in the browser's storage on your device. Neither is in this repo.
- Before 4am counts as the day before. Tap the date to change the day.
- Injury carries over from your last answer. It's saved with your first tap of the day unless the day already has one.
- With no signal, answers wait on the phone and send the next time the page is open online.

**Set up on iPhone:** open the page in Safari, Share, Add to Home Screen, open it from the icon, then paste your key.

**Changing it:** bump `VERSION` in `sw.js` with every change, or phones keep the old copy.
Test with `python tests/fake_intervals.py`, which runs the page against a made-up Intervals (key: `fake`).
