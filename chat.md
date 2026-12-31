# Life Counter — chat log (for Claude)

_One entry per session, newest at the bottom, capped at 60 KB. Older entries are in `docs/archive/chat-archive.md`. The current state is in `progress.md`._

## 2026-10-15 · Kickoff + v1
- **Asked:** "keeping track of weird info about someone's life and any of your friends lives based on their birthday… shows exactly how old you are in all the different ways… dates on important benchmarks (1 billion seconds, etc). Auto adds to Google Calendar if available. Make appropriate md files and make a repository."
- **Decided (Tim, interview):** device-only, no accounts; calendar = one .ics import; v1 = counters + benchmarks + facts + friend comparisons; optional birth time (noon default); iPhone first, match his projects; build v1 now; keep folder in place.
- **Built:** `LifeCounter.html`, `lifecalc.js`, `index.html` redirect, tests, direction/progress/chat/README/research. Repo TimothyHadfield/life-counter (public), Pages on.
- **Verified how:** `node tests/lifecalc.test.js` 18/18 (1B seconds checked against known 2000-01-01 → 2031-09-09T01:46:40Z). phone-view WebKit 393×659: all four tabs, welcome, add sheet, people sheet: no overflow, no page scroll, no console errors; scripted add-two-people flow saved correctly, 63 .ics events built. Laptop 1440×900 screenshot: four panels fit.
- **Open:** real-iPhone calendar import and Google import untested; Tim's reaction to the look.

## 2026-10-15 · Accounts, Google Calendar, compare, passed
- **Asked:** "make an account system so that people can save their data accross devices… connect to their google calendar… identify people's birthdays… put in important dates… "Robbie turns 1 billion seconds"… compare button by each person's name… "passed" date…"
- **Decided (Tim):** Google-only sign-in; separate Life Counter calendar; unverified warning + 100-user cap fine; after passed, "would have" milestones kept.
- **Built:** plan `docs/accounts-calendar-plan.md`; phase 1 passed + compare (commit 2c1259b); phase 2/3 `cloud.js`, `sync.js`, account sheet, calendar sync, birthday import, Firebase project `life-counter-th` (auth, Firestore, rules).
- **Verified how:** node tests 21/21 + 14/14; Firestore rules emulator 12/12; headless WebKit: sign-in popup reaches accounts.google.com; stubbed LCCloud account sheet (signed in/out) and birthday import flow at 393px.
- **Open:** real Google sign-in/calendar on Tim's account; consent screen may need "Publish app".

## 2026-10-15 · Field fixes: people row scroll, family birthdays
- **Asked:** "I'm having some problems scrolling on the top pannel with the users." · "many birthdays in but apparently not any of my family members even though their birthdays are in my calendar aswell." · "it says timhadfield7, not rob"
- **Built:** 5af28bc render() keeps `.chips` scrollLeft + keeps picked chip in view, touch-action pan-x. bad16fc Find birthdays searches every readable calendar (calendarList scope, token v2 → one reconnect), birthday-named calendars read in full, 🎂/bday titles, year from "Born …" description.
- **Verified how:** Playwright WebKit iPhone 15, 10 people: live site snapped scrollLeft 400→0 on tap, fix keeps 400 (screenshot checked). sync tests 16/16; new tests failed on old sync.js. Real family-birthday shape learned from the robert7hadfield connector account (mistake: not Tim's account; Tim is timhadfield7).
- **Open:** Tim to retry Find birthdays; swipe feel on real iPhone; Sync milestones on real calendar.

## 2026-10-17 · Batch 1: auto-update + confident fixes (builder)
- **Asked (Tim via manager):** "any fixes or improvements you feel confident about go ahead and do, pretty much always. You don't have to ask me." Brief: new builds reach phones without a hard refresh; fix confident open bugs.
- **Decided:** version.json + `?v=<BUILD>` reload (no service worker); stamp at bottom of Account sheet ("Build …").
- **Built (5db9fbc):** auto-update + stamp; `LifeCalc.isFutureDay` (tomorrow's date got in after 6 pm Utah, form + backup import); edit save by id (edit lost if a cloud snapshot arrived while the form was open) + stale People-sheet rows re-render; `data:,` favicon; tests dates/build/ui; CLAUDE.md bump steps.
- **Verified how:** new tests failed on old code (dates 3 fails, build 4 fails, ui 7/8 fails), all green on main (21+17+5+5+8). WebKit: old page + newer version.json → exactly 2 page loads, lands on new BUILD; stale page never loops; waits while a sheet is open. phone-view 393 + desktop: stamp visible, no console errors, no overflow. Live: curl version.json + LifeCounter.html show 2026-10-17.1; live phone-view shows "Build 2026-10-17.1".
- **Open:** real-iPhone auto-update; wording items for Tim ("Birthdays stay on this device only", "twice Me's age", stamp wording).

## 2026-12-30 · Bugs a new-user test found (builder)
- **Asked (Tim):** "proceede with your recommended picks of improvements ..."; the pick: test each site like a new user and fix the clear bugs.
- **Built (build 2026-12-30.1):** a refused Save says why on the field's own label line, so nothing moves; birthdays before 1900 are refused (same oldest year as Find birthdays), saved older ones stay and can be edited; an open sheet is one history step, so Back closes it.
- **Tim could redirect:** the words "pick a date", "can't be in the future", "1900 or later", "can't be before the birthday", "needed"; the year 1900 (it also refuses new entries for ancestors born earlier); Back from a sheet opened from another sheet closes both, as Cancel does.
- **Left, his call:** anyone born before 1946 is "Silent Gen", though that name usually starts at 1928.

## 2026-12-31 · Code-review fixes (builder from the manager)
- **Asked (Tim):** "I want to change and improve things specifically, a code review would be good, but also something where it would actually be improved in some way aswell".
- **Built (build 2026-12-31.1):** people added before the account has loaded reach the account; new guest people are offered to an account once each instead of only at the first sign-in; the question says "1 person" for one.
- **Verified how:** new tests seen failing on the old code (december 2, ui 4), then all green; WebKit with the real cloud.js and a stand-in Firebase; screenshots at 393 and 1280.
- **Open:** real Google sign-in not run; people already stranded in a guest list are not offered; the name for births before 1928 (Tim).
