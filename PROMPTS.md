# PROMPTS.md: AI usage log

AI assistant used: **Claude** (Anthropic).
Honest record of where the AI (Claude) was wrong while building this project, how I noticed, and what I changed.
Each entry: **request → AI output → what was wrong → fix → commit**.

> Add your own entries as you work. Link the commit for each one.

---

## 2026-12-01: Confirm vs. hold-expiry race (concurrency / no-oversell)

**Request:** "Design `confirm_hold` so confirming never changes seat usage."
**AI output:** First design locked only the reservation row in `confirm_hold`, reasoning that a held→confirmed change doesn't alter the seat count, so no event lock was needed. Expiry was checked with `now()`.
**What was wrong:** Two problems that together allow an oversell. (1) `now()` is frozen at transaction start, so a confirm that waited on a lock could pass its expiry check after the hold had really expired. (2) Without the event lock, `hold_seats` could see that hold as expired and sell its seat while the confirm committed, so one seat gets two owners.
**Fix:** `confirm_hold` and `cancel_reservation` now take the event row lock first (lock order event → reservation), and every expiry comparison uses `clock_timestamp()`. Added the test "hold vs confirm vs expiry race cannot oversell" (15 iterations at the expiry boundary).
**Commit:** https://github.com/pavankalyan31-web/seatly-booking/commit/0209ee0

## 2026-12-01: Idempotency-key fallback that defeats idempotency

**Request:** "Write a helper that returns one idempotency key per reservation, stored in sessionStorage."
**AI output:** The `catch` branch (storage unavailable) returned a fresh `crypto.randomUUID()` on every call.
**What was wrong:** If storage throws, every retry gets a different key, so a retried confirm is no longer idempotent from the client's side.
**Fix:** The fallback is now deterministic, `seatly-<reservationId>`, so every retry sends the same key.
**Commit:** https://github.com/pavankalyan31-web/seatly-booking/commit/8633db6

## 2026-12-01: Countdown callback could cause a reload loop

**Request:** "Add a countdown component that calls `onExpire` when a hold reaches zero."
**AI output:** The effect depended on `onExpire`. The parent passed a new function each render, so the effect re-subscribed and `fired` reset.
**What was wrong:** If the client clock runs ahead of the server, the countdown hits 0 while the server still reports the hold as active. Each reload re-renders the parent, re-fires `onExpire` and reloads again, in a loop.
**Fix:** Keep the callback in a ref, depend only on the expiry timestamp, and make the parent's `refresh` stable.
**Commit:** https://github.com/pavankalyan31-web/seatly-booking/commit/8633db6

## 2026-12-01: Test compared two Date objects with `===`

**Request:** "Write a test that 15 parallel confirms with the same key return the same stored booking."
**AI output:** The assertion `r.confirmed_at === ok[0].confirmed_at`.
**What was wrong:** `pg` returns `Date` objects, and `===` compares identity, so the test failed (21/22 passing) even though the database behaved correctly. A failing test was a false alarm, not a backend bug.
**Fix:** Compare `getTime()` values. Re-ran the suite 3 times: 22/22 each time.
**Commit:** https://github.com/pavankalyan31-web/seatly-booking/commit/9d43d0e

## 2026-12-01: `npm test` script pointed at a directory

**Request:** "Add an npm test script using Node's built-in test runner."
**AI output:** `"test": "node --test tests/"`.
**What was wrong:** On Node 22 a bare directory is treated as a module path and the run crashes with `MODULE_NOT_FOUND`.
**Fix:** Point at the file: `node --test tests/guarantees.test.mjs`.
**Commit:** https://github.com/pavankalyan31-web/seatly-booking/commit/9d43d0e

---

## 2026-12-02: Hydration warning from the root layout

**Request:** Build the app layout and pages.
**AI output:** `app/layout.tsx` rendered a plain `<html lang="en">`.
**What was wrong:** In dev, React reported a hydration mismatch because a browser extension on my machine added an attribute to `<html>` before React loaded. The AI had not accounted for extensions changing the DOM.
**Fix:** Added `suppressHydrationWarning` to `<html>` and `<body>`. It only silences that mismatch warning and does not hide real bugs in the app.
**Commit:** https://github.com/pavankalyan31-web/seatly-booking/commit/b4bbfd0
