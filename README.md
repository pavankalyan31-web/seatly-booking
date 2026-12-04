# Seatly: booking backend + app for limited-capacity events

Concerts, buses, workshops: every event has a **fixed number of seats**, and the app sells **exactly** that many, even when everyone clicks at once.
Built for the Snovasys Fresher Hiring Challenge 2026.

**Live app:** https://seatly-booking.vercel.app

| Layer | Choice | Why |
|---|---|---|
| Frontend | Next.js (App Router) + TypeScript + Tailwind | Fast to build, deploys to Vercel in one click |
| Auth | Supabase Auth (email + password) | Sign-up / login without writing password handling myself |
| Database | Supabase Postgres | Real transactions, row locks, constraints, RLS |
| Business logic | **Postgres functions** (`supabase/migrations/0001_init.sql`) | The rules live next to the data, so no client can bypass them |

## Features

1. Sign up / log in
2. Create an event (name + fixed seat capacity)
3. Browse events with **live availability** (polls every few seconds)
4. **Hold** 1-10 seats for 2 minutes, with a visible countdown
5. **Confirm** a hold into a booking, using a client-sent **idempotency key**
6. **Cancel** a hold or booking, or let a hold expire: seats return to inventory
7. **My bookings**: active holds, confirmed bookings and history
8. **Organiser tools** (event owner only): see who holds / has booked seats, and edit the event's name, description and date. Capacity is fixed by design.
9. **Ended events**: once an event's start time passes it is marked *Ended*, listed under *Past events*, and new holds are refused. Existing bookings are kept (nothing is deleted).

## How each guarantee is enforced

| | Guarantee | Mechanism | Where | Test |
|---|---|---|---|---|
| **G1** | No oversell | `hold_seats` takes `SELECT … FOR UPDATE` on the **event row** before counting `confirmed + active holds`. Concurrent requests for the last seat queue behind the lock; the second one counts after the first commits and gets `sold_out`. `confirm_hold` and `cancel_reservation` take the same lock first (lock order is always *event → reservation*, so no deadlocks). | `hold_seats`, `confirm_hold` | 40 parallel requests for 1 seat → exactly 1 wins; parallel mixed sizes; hold/confirm/expiry race ×15 |
| **G2** | Holds self-release | A hold only counts while `expires_at > clock_timestamp()` (**lazy expiry on read**). `hold_seats` also tidies lapsed holds to `expired`, and `sweep_expired_holds()` can be scheduled with pg_cron. | `list_events`, `hold_seats` | Expired hold frees seats; expired hold can't be confirmed |
| **G3** | Idempotent confirm | `confirm_hold(id, key)`: a repeat with the same key returns the **stored** booking. A different key on a confirmed hold is refused, and a key reused for another hold is refused. A partial unique index on `(user_id, idempotency_key)` is the backstop. The client keeps one key per reservation in `sessionStorage`, so retries reuse it. | `confirm_hold`, `reservations_user_idem_uq` | 15 parallel confirms, same key → 1 booking, same result |
| **G4** | Owners only | Every function reads the caller from `auth.uid()` (the verified JWT), never from a parameter, and raises `forbidden` if `user_id` differs. The attendee list and event editing are checked against `events.organiser_id` the same way. Tables have **no** INSERT/UPDATE/DELETE grants for API roles, and RLS lets users read only their own reservations. | all functions + RLS | Other user can't confirm/cancel; non-organiser can't list attendees or edit; direct writes → `permission denied`; anonymous rejected |
| **G5** | Books reconcile | There is **no stored counter**. `available = capacity − confirmed − active holds`, recomputed from the rows on every read, so it can't drift. The event page shows the equation. | `list_events` | Chaos test (150 random parallel ops): API numbers = independent recount, invariant checked throughout |

### Edge cases handled

- Seats `0`, negative, `null`, `> 10`, or integer overflow → `invalid_seats` (also `CHECK` constraints in the table)
- Capacity `≤ 0`, `> 100000`, `null`; empty or oversized names → rejected
- Unknown event / reservation → `not_found`; unauthenticated → `unauthenticated`
- Cancelling twice is harmless; a cancelled or expired hold can't be confirmed
- Booking on an event that has started → `event_ended`; a hold made *before* it started can still be confirmed or cancelled
- Editing an event takes the same row lock as holds, so an edit can never interleave with a seat change
- Expiry uses `clock_timestamp()` (not `now()`, which is frozen at transaction start), and confirm takes the event lock before checking expiry. Otherwise a hold could be seen as expired by one transaction while another confirms it, overselling by a seat.

## Run it locally

```bash
npm install
cp .env.example .env.local      # fill in the two Supabase values
npm run dev                     # http://localhost:3000
```

### One-time Supabase setup (~3 minutes)

1. Create a project at <https://supabase.com> (free tier).
2. **SQL Editor → New query →** paste `supabase/migrations/0001_init.sql` → **Run**. Then do the same with `0002_organiser_and_ended.sql` (always in numeric order).
3. **Authentication → Providers → Email →** turn **off** "Confirm email" so new users can sign in immediately.
4. **Project Settings → API →** copy the **Project URL** and the **anon public** key into `.env.local`.

## Tests

The suite runs the **real migration** against a throwaway Postgres database (a tiny mock of Supabase's `auth` schema is in `tests/support/mock_supabase.sql`) and calls the functions as role `authenticated` with the user id in the JWT claim, exactly as PostgREST does.

```bash
# any local Postgres 14+; defaults to postgres://postgres:postgres@127.0.0.1:5432/postgres
export TEST_ADMIN_URL=postgres://postgres:postgres@127.0.0.1:5432/postgres
npm test            # 32 tests, ~5 s (applies every migration in order)
npm run typecheck
```

Quick Postgres with Docker: `docker run -d -p 5432:5432 -e POSTGRES_PASSWORD=postgres postgres:16`.
There is no CI pipeline yet; run `npm run typecheck` and `npm test` before pushing.

## Deploy (Vercel, free)

1. Push this repo to GitHub (keep it **private** until the deadline).
2. <https://vercel.com/new> → import the repo → framework **Next.js** (auto-detected).
3. Add environment variables `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY`.
4. Deploy, then put the URL at the top of this README and in the submission form.

## HTTP API

The backend is Supabase (Postgres + Auth). Every action is a Postgres function exposed over HTTP by PostgREST, so you can drive it with plain `curl`, with no web UI needed. This is exactly what the web app calls.

Replace `$URL` with the project URL (`https://wvlndwvarvnvgcctzxqm.supabase.co`) and `$ANON` with the public anon/publishable key (it is safe to share; it only identifies the project).

**1. Get a token** (sign up, or log in with `grant_type=password`):
```bash
curl -s "$URL/auth/v1/signup" -H "apikey: $ANON" -H "Content-Type: application/json" \
  -d '{"email":"you@example.com","password":"a-strong-password"}'
# -> { "access_token": "eyJ...", "user": { "id": "..." }, ... }

curl -s "$URL/auth/v1/token?grant_type=password" -H "apikey: $ANON" -H "Content-Type: application/json" \
  -d '{"email":"you@example.com","password":"a-strong-password"}'
```

**2. Call a function**, sending the anon key as `apikey` and the user's token as the bearer:
```bash
curl -s "$URL/rest/v1/rpc/hold_seats" -H "apikey: $ANON" -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" -d '{"p_event":"<event-id>","p_seats":2}'
```

| Function (`POST /rest/v1/rpc/<name>`) | Body | Returns |
|---|---|---|
| `create_event` | `{p_name, p_capacity, p_description?, p_starts_at?}` | the event |
| `list_events` | `{}` or `{p_event}` | events with `capacity`, `confirmed_seats`, `held_seats`, `available_seats`, `has_ended` |
| `hold_seats` | `{p_event, p_seats}` (1-10) | reservation with `status: "held"` and `expires_at` (TTL 2 min) |
| `confirm_hold` | `{p_reservation, p_key}` (key 8-100 chars) | reservation with `status: "confirmed"`; same key again returns the same booking |
| `cancel_reservation` | `{p_reservation}` | reservation with `status: "cancelled"` |
| `my_reservations` | `{}` | the caller's holds and bookings (expired holds shown as `expired`) |
| `event_bookings` | `{p_event}` | attendee list; **organiser only** |
| `update_event` | `{p_event, p_name, p_description?, p_starts_at?}` | updated event; **organiser only**, capacity can't change |

Errors come back as a non-2xx response with a JSON body such as `{"message":"sold_out: only 1 seat(s) left", ...}`. The message prefix is the error code: `sold_out`, `invalid_seats`, `expired`, `forbidden`, `not_found`, `already_confirmed`, `idempotency_conflict`, `event_ended`, `unauthenticated`, `invalid_key`, `bad_state`.
Direct writes to the tables are not possible (no INSERT/UPDATE/DELETE grants), and `GET /rest/v1/reservations` only returns the caller's own rows.

### Live load test

`scripts/load-test.mjs` runs against the deployed project (or any Supabase project with the migrations applied). It signs up throwaway users and fires simultaneous requests over HTTP to check G1-G5: 20 users racing for one seat, mixed-size holds, 10 parallel confirms with one key, cross-user confirm/cancel attempts, and reconciliation. It needs Node 18+ and **"Confirm email" turned off** in Supabase.

```bash
# macOS / Linux
SUPABASE_URL=https://wvlndwvarvnvgcctzxqm.supabase.co SUPABASE_ANON_KEY=<anon key> node scripts/load-test.mjs --users 20
```
```powershell
# Windows PowerShell
$env:SUPABASE_URL="https://wvlndwvarvnvgcctzxqm.supabase.co"; $env:SUPABASE_ANON_KEY="<anon key>"; node scripts/load-test.mjs --users 20
```

It leaves its test users and two events behind; delete them in the Supabase dashboard if you like.

## Project layout

```
supabase/migrations/0001_init.sql   schema, RLS, grants and the core booking functions
supabase/migrations/0002_*.sql      organiser tools (attendee list, edit event) and ended events
scripts/load-test.mjs               live concurrency check over HTTP (G1-G5)
app/                                pages: /, /login, /events, /events/new, /events/[id], /bookings
components/                         Navbar, ReservationCard, OrganiserPanel, Countdown, AvailabilityBar, Toast, …
lib/api.ts                          typed RPC wrappers, error mapping, idempotency-key helper
tests/                              guarantee tests + Postgres test harness
```

## Design decisions and trade-offs

- **Logic in the database, not in API routes.** The invariants are only as strong as the layer that enforces them, and a function with a row lock is the layer closest to the data. The browser talks to Supabase directly, so there is no app server that could forget a check.
- **One lock per event** serialises every seat change on that event. It is simple and provably safe. The trade-off is throughput on a single hot event; a sharded counter would scale further but is far harder to prove correct.
- **Lazy expiry** needs no scheduler to be correct. The optional sweeper only keeps data tidy.
- **Polling** (3-4 s) instead of Realtime, because it's robust and there is no extra config.
- **Max 10 seats per hold** to limit hoarding. A hold can't be extended, and no per-user cap across holds is enforced.

## Known limitations / next steps

- Seats are anonymous counts, not numbered seats.
- No payment step or email notifications. Organisers can see attendees and edit details, but can't change capacity or remove an attendee.
- Rate limiting relies on Supabase defaults.
- Email confirmation is disabled so reviewers can sign in instantly. For production I would enable it with custom SMTP and add CAPTCHA/rate limiting.
