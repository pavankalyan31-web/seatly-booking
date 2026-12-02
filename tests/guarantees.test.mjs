// Tests for the five guarantees (G1-G5) plus input hardening.
// Run: npm test   (needs a local Postgres; see README "Testing")
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setupDatabase, settle } from './support/db.mjs';

let db, organiser;
before(async () => { db = await setupDatabase(); organiser = await db.newUser('org'); });
after(async () => { await db.close(); });

const msg = e => String(e?.message ?? e);

// ---------------------------------------------------------------- G1
test('G1: 40 concurrent requests for the last seat -> exactly one succeeds', async () => {
  const ev = await db.createEvent(organiser, 'last seat', 1);
  const users = await Promise.all(Array.from({ length: 40 }, () => db.newUser()));
  const { ok, err } = await settle(users.map(u => db.hold(u, ev.id, 1)));
  assert.equal(ok.length, 1, 'exactly one hold may win');
  assert.equal(err.length, 39);
  assert.ok(err.every(e => /sold_out/.test(msg(e))));
  assert.deepEqual(await db.truth(ev.id), { capacity: 1, confirmed: 0, held: 1, available: 0 });
});

test('G1: mixed sizes in parallel never exceed capacity, and fill it exactly when possible', async () => {
  const ev = await db.createEvent(organiser, 'mixed', 20);
  const users = await Promise.all(Array.from({ length: 50 }, () => db.newUser()));
  const sizes = users.map((_, i) => (i % 3) + 1);
  const { ok } = await settle(users.map((u, i) => db.hold(u, ev.id, sizes[i])));
  const t = await db.truth(ev.id);
  assert.ok(t.held <= 20, `held ${t.held} must be <= 20`);
  assert.equal(ok.reduce((s, r) => s + r.seats, 0), t.held);
  assert.ok(t.available >= 0);
  assert.ok(t.available < 3, 'with 50 requests of size 1-3 the event should be (nearly) full');
});

test('G1: 10 users x 1 seat fill a 10-seat event, the 11th is refused', async () => {
  const ev = await db.createEvent(organiser, 'exact', 10);
  const users = await Promise.all(Array.from({ length: 10 }, () => db.newUser()));
  const { ok, err } = await settle(users.map(u => db.hold(u, ev.id, 1)));
  assert.equal(ok.length, 10); assert.equal(err.length, 0);
  await assert.rejects(db.hold(await db.newUser(), ev.id, 1), /sold_out/);
});

test('G1: a hold bigger than what is left is refused', async () => {
  const ev = await db.createEvent(organiser, 'big', 5);
  const u = await db.newUser();
  await db.hold(u, ev.id, 4);
  await assert.rejects(db.hold(await db.newUser(), ev.id, 2), /sold_out: only 1 seat/);
});

// ---------------------------------------------------------------- G2
test('G2: an expired hold stops counting and its seats can be sold again', async () => {
  const ev = await db.createEvent(organiser, 'expiry', 3);
  const a = await db.newUser(), b = await db.newUser();
  const h = await db.hold(a, ev.id, 3);
  await assert.rejects(db.hold(b, ev.id, 1), /sold_out/);
  await db.sql(`update reservations set expires_at = now() - interval '1 second' where id=$1`, [h.id]);
  assert.equal((await db.availability(a, ev.id)).available_seats, 3);   // lazy expiry on read
  const h2 = await db.hold(b, ev.id, 3);
  assert.equal(h2.status, 'held');
});

test('G2: an expired hold cannot be confirmed (and cannot oversell)', async () => {
  const ev = await db.createEvent(organiser, 'late confirm', 1);
  const a = await db.newUser(), b = await db.newUser();
  const h = await db.hold(a, ev.id, 1);
  await db.sql(`update reservations set expires_at = now() - interval '1 second' where id=$1`, [h.id]);
  await db.hold(b, ev.id, 1);                                   // b takes the freed seat
  await assert.rejects(db.confirm(a, h.id, 'key-late-12345'), /expired/);
  const t = await db.truth(ev.id);
  assert.equal(t.available, 0); assert.ok(t.held + t.confirmed <= 1);
});

test('G2: sweep_expired_holds marks lapsed holds as expired', async () => {
  const ev = await db.createEvent(organiser, 'sweep', 2);
  const a = await db.newUser();
  const h = await db.hold(a, ev.id, 2);
  await db.sql(`update reservations set expires_at = now() - interval '1 second' where id=$1`, [h.id]);
  const [{ sweep_expired_holds }] = await db.sql('select public.sweep_expired_holds()');
  assert.ok(sweep_expired_holds >= 1);
  const [row] = await db.sql('select status from reservations where id=$1', [h.id]);
  assert.equal(row.status, 'expired');
});

// ---------------------------------------------------------------- G3
test('G3: 15 parallel confirms with the same key -> one booking, same result', async () => {
  const ev = await db.createEvent(organiser, 'idem', 5);
  const a = await db.newUser();
  const h = await db.hold(a, ev.id, 2);
  const { ok, err } = await settle(Array.from({ length: 15 }, () => db.confirm(a, h.id, 'idem-key-abcdef')));
  assert.equal(err.length, 0, err.map(msg).join('; '));
  assert.equal(new Set(ok.map(r => r.id)).size, 1);
  assert.ok(ok.every(r => r.status === 'confirmed' && r.confirmed_at.getTime() === ok[0].confirmed_at.getTime()));
  const [{ n }] = await db.sql(`select count(*)::int n from reservations where event_id=$1 and status='confirmed'`, [ev.id]);
  assert.equal(n, 1);
  assert.equal((await db.truth(ev.id)).confirmed, 2);
});

test('G3: sequential retry returns the stored booking; a different key is refused', async () => {
  const ev = await db.createEvent(organiser, 'idem2', 5);
  const a = await db.newUser();
  const h = await db.hold(a, ev.id, 1);
  const first = await db.confirm(a, h.id, 'first-key-123456');
  const again = await db.confirm(a, h.id, 'first-key-123456');
  assert.deepEqual(again, first);
  await assert.rejects(db.confirm(a, h.id, 'other-key-123456'), /already_confirmed/);
});

test('G3: reusing a key for a different hold is refused', async () => {
  const ev = await db.createEvent(organiser, 'idem3', 5);
  const a = await db.newUser();
  const h1 = await db.hold(a, ev.id, 1), h2 = await db.hold(a, ev.id, 1);
  await db.confirm(a, h1.id, 'shared-key-123456');
  await assert.rejects(db.confirm(a, h2.id, 'shared-key-123456'), /idempotency_conflict/);
});

test('G3: missing / short / huge keys are rejected', async () => {
  const ev = await db.createEvent(organiser, 'keys', 5);
  const a = await db.newUser();
  const h = await db.hold(a, ev.id, 1);
  for (const k of [null, '', 'short', 'x'.repeat(101)])
    await assert.rejects(db.confirm(a, h.id, k), /invalid_key/);
});

// ---------------------------------------------------------------- G4
test('G4: another user cannot confirm or cancel my hold or booking', async () => {
  const ev = await db.createEvent(organiser, 'owners', 5);
  const a = await db.newUser(), mallory = await db.newUser();
  const h = await db.hold(a, ev.id, 2);
  await assert.rejects(db.confirm(mallory, h.id, 'mallory-key-12345'), /forbidden/);
  await assert.rejects(db.cancel(mallory, h.id), /forbidden/);
  assert.equal((await db.sql('select status from reservations where id=$1', [h.id]))[0].status, 'held');
  await db.confirm(a, h.id, 'owner-key-123456');
  await assert.rejects(db.cancel(mallory, h.id), /forbidden/);
  assert.equal((await db.sql('select status from reservations where id=$1', [h.id]))[0].status, 'confirmed');
});

test('G4: unknown ids are refused, and the organiser has no special access to others\' bookings', async () => {
  const ev = await db.createEvent(organiser, 'owners2', 5);
  const a = await db.newUser();
  const h = await db.hold(a, ev.id, 1);
  await assert.rejects(db.cancel(a, '00000000-0000-0000-0000-000000000000'), /not_found/);
  await assert.rejects(db.cancel(organiser, h.id), /forbidden/);
});

test('G4: users only see their own reservations (RLS + my_reservations)', async () => {
  const ev = await db.createEvent(organiser, 'privacy', 5);
  const a = await db.newUser(), b = await db.newUser();
  await db.hold(a, ev.id, 1);
  assert.equal((await db.as(b, 'select * from public.my_reservations()')).length, 0);
  assert.equal((await db.as(b, 'select * from public.reservations')).length, 0);
  assert.equal((await db.as(a, 'select * from public.my_reservations()')).length, 1);
});

test('G4: the API role cannot write tables directly', async () => {
  const ev = await db.createEvent(organiser, 'direct', 5);
  const a = await db.newUser();
  await assert.rejects(db.as(a, `insert into public.reservations(event_id,user_id,seats,status,expires_at)
                                 values ($1,$2,5,'confirmed',now())`, [ev.id, a]), /permission denied/);
  await assert.rejects(db.as(a, `update public.events set capacity = 100000 where id=$1`, [ev.id]), /permission denied/);
  await assert.rejects(db.as(a, `delete from public.events where id=$1`, [ev.id]), /permission denied/);
});

test('G4: unauthenticated callers are rejected everywhere', async () => {
  const ev = await db.createEvent(organiser, 'anon', 5);
  for (const q of ['select * from public.list_events()', 'select * from public.my_reservations()'])
    await assert.rejects(db.as(null, q), /unauthenticated/);
  await assert.rejects(db.as(null, 'select * from public.hold_seats($1,1)', [ev.id]), /unauthenticated/);
});

// ---------------------------------------------------------------- cancel / release
test('Cancel: cancelling a hold or a booking returns seats; cancel is idempotent', async () => {
  const ev = await db.createEvent(organiser, 'cancel', 4);
  const a = await db.newUser();
  const h = await db.hold(a, ev.id, 4);
  assert.equal((await db.availability(a, ev.id)).available_seats, 0);
  await db.cancel(a, h.id);
  assert.equal((await db.availability(a, ev.id)).available_seats, 4);
  await db.cancel(a, h.id);                                      // second cancel is harmless
  const h2 = await db.hold(a, ev.id, 3);
  await db.confirm(a, h2.id, 'cancel-key-1234567');
  assert.equal((await db.availability(a, ev.id)).available_seats, 1);
  await db.cancel(a, h2.id);
  assert.equal((await db.availability(a, ev.id)).available_seats, 4);
});

test('Cancel: a cancelled hold cannot be confirmed', async () => {
  const ev = await db.createEvent(organiser, 'cancel2', 4);
  const a = await db.newUser();
  const h = await db.hold(a, ev.id, 1);
  await db.cancel(a, h.id);
  await assert.rejects(db.confirm(a, h.id, 'cancelled-key-12345'), /bad_state/);
});

// ---------------------------------------------------------------- G5 + chaos
test('G5: after chaotic parallel hold/confirm/cancel, books reconcile exactly', async () => {
  const CAP = 30;
  const ev = await db.createEvent(organiser, 'chaos', CAP);
  const users = await Promise.all(Array.from({ length: 25 }, () => db.newUser()));
  const rounds = [];
  for (let r = 0; r < 6; r++) {
    for (const [i, u] of users.entries()) {
      rounds.push((async () => {
        try {
          const h = await db.hold(u, ev.id, (i % 4) + 1);
          const dice = (i + r) % 3;
          if (dice === 0) await db.confirm(u, h.id, `chaos-${r}-${i}-key-xx`);
          else if (dice === 1) await db.cancel(u, h.id);
        } catch { /* sold_out etc. are expected */ }
        // invariant must hold at every moment we look
        const t = await db.truth(ev.id);
        assert.ok(t.confirmed + t.held <= CAP, 'oversold!');
      })());
    }
  }
  await Promise.all(rounds);
  const t = await db.truth(ev.id);
  const api = await db.availability(organiser, ev.id);
  assert.equal(api.capacity, CAP);
  assert.equal(api.confirmed_seats, t.confirmed);
  assert.equal(api.held_seats, t.held);
  assert.equal(api.available_seats, CAP - t.confirmed - t.held);
  assert.ok(api.available_seats >= 0);
  const [{ s }] = await db.sql(`select coalesce(sum(seats),0)::int s from reservations
                                 where event_id=$1 and (status='confirmed' or (status='held' and expires_at>now()))`, [ev.id]);
  assert.ok(s <= CAP);
});

test('G1: hold vs confirm vs expiry race cannot oversell', async () => {
  // A hold sits right at its expiry boundary while confirm and a new hold race for it.
  for (let i = 0; i < 15; i++) {
    const ev = await db.createEvent(organiser, 'edge ' + i, 1);
    const a = await db.newUser(), b = await db.newUser();
    const h = await db.hold(a, ev.id, 1);
    await db.sql(`update reservations set expires_at = clock_timestamp() + interval '40 milliseconds' where id=$1`, [h.id]);
    await new Promise(r => setTimeout(r, 30 + (i % 5) * 4));
    await settle([db.confirm(a, h.id, `edge-key-${i}-abcdef`), db.hold(b, ev.id, 1)]);
    const [{ n }] = await db.sql(`select coalesce(sum(seats),0)::int n from reservations
       where event_id=$1 and (status='confirmed' or (status='held' and expires_at>clock_timestamp()))`, [ev.id]);
    assert.ok(n <= 1, `iteration ${i}: ${n} seats active on a 1-seat event`);
  }
});

// ---------------------------------------------------------------- edge-case inputs
test('Input: zero, negative, null, oversized seat counts are rejected', async () => {
  const ev = await db.createEvent(organiser, 'inputs', 5);
  const a = await db.newUser();
  for (const n of [0, -1, -100, null, 11, 1000, 2147483647])
    await assert.rejects(db.hold(a, ev.id, n), /invalid_seats/, `seats=${n}`);
  await assert.rejects(db.as(a, 'select * from public.hold_seats($1,$2)', [ev.id, 2147483648]), /out of range|invalid/);
  assert.equal((await db.availability(a, ev.id)).available_seats, 5);
});

test('Input: bad capacity / name / unknown event are rejected', async () => {
  for (const c of [0, -5, null, 100001, 2147483647])
    await assert.rejects(db.createEvent(organiser, 'x', c), /invalid_capacity/, `capacity=${c}`);
  for (const n of ['', '   ', null, 'n'.repeat(121)])
    await assert.rejects(db.createEvent(organiser, n, 5), /invalid_name/);
  await assert.rejects(db.hold(organiser, '00000000-0000-0000-0000-000000000000', 1), /not_found/);
});
