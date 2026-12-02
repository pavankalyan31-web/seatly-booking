// Tests for organiser tools (attendee list, edit event) and ended events.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setupDatabase, settle } from './support/db.mjs';

let db, organiser;
before(async () => { db = await setupDatabase(); organiser = await db.newUser('org'); });
after(async () => { await db.close(); });

const hours = n => new Date(Date.now() + n * 3600_000).toISOString();

// ------------------------------------------------------------ attendee list
test('Organiser sees who holds and booked seats, with correct counts and emails', async () => {
  const ev = await db.createEvent(organiser, 'attendees', 20);
  const [a, b, c] = await Promise.all([db.newUser('alice'), db.newUser('bob'), db.newUser('cara')]);
  const ha = await db.hold(a, ev.id, 3);
  await db.confirm(a, ha.id, 'alice-key-123456');
  await db.hold(b, ev.id, 2);                                   // still held
  const hc = await db.hold(c, ev.id, 1);
  await db.cancel(c, hc.id);                                    // cancelled

  const rows = await db.attendees(organiser, ev.id);
  assert.equal(rows.length, 3);
  const by = Object.fromEntries(rows.map(r => [r.attendee_email.split('-')[0], r]));
  assert.equal(by.alice.status, 'confirmed'); assert.equal(by.alice.seats, 3);
  assert.equal(by.bob.status, 'held');        assert.equal(by.bob.seats, 2);
  assert.equal(by.cara.status, 'cancelled');
  assert.ok(rows.every(r => /@test\.dev$/.test(r.attendee_email)));
});

test('Attendee list shows lapsed holds as expired', async () => {
  const ev = await db.createEvent(organiser, 'lapsed', 5);
  const a = await db.newUser();
  const h = await db.hold(a, ev.id, 1);
  await db.sql(`update reservations set expires_at = now() - interval '1 second' where id=$1`, [h.id]);
  assert.equal((await db.attendees(organiser, ev.id))[0].status, 'expired');
});

test('G4: only the organiser can see the attendee list', async () => {
  const ev = await db.createEvent(organiser, 'private list', 5);
  const a = await db.newUser(), other = await db.newUser();
  await db.hold(a, ev.id, 1);
  await assert.rejects(db.attendees(other, ev.id), /forbidden/);
  await assert.rejects(db.attendees(a, ev.id), /forbidden/);    // even a booker can't list others
  await assert.rejects(db.attendees(null, ev.id), /unauthenticated/);
  await assert.rejects(db.attendees(organiser, '00000000-0000-0000-0000-000000000000'), /not_found/);
});

// ------------------------------------------------------------ edit event
test('Organiser can edit name, description and date; capacity stays fixed', async () => {
  const ev = await db.createEvent(organiser, 'old name', 12);
  const when = hours(48);
  const up = await db.updateEvent(organiser, ev.id, '  New name ', 'new desc', when);
  assert.equal(up.name, 'New name');
  assert.equal(up.description, 'new desc');
  assert.equal(new Date(up.starts_at).toISOString(), when);
  assert.equal(up.capacity, 12);
  const cleared = await db.updateEvent(organiser, ev.id, 'New name', '', null);   // can clear description + date
  assert.equal(cleared.description, null); assert.equal(cleared.starts_at, null);
});

test('G4: only the organiser can edit; nothing changes when refused', async () => {
  const ev = await db.createEvent(organiser, 'locked', 5);
  const other = await db.newUser();
  await assert.rejects(db.updateEvent(other, ev.id, 'hijacked'), /forbidden/);
  await assert.rejects(db.updateEvent(null, ev.id, 'anon'), /unauthenticated/);
  assert.equal((await db.sql('select name from events where id=$1', [ev.id]))[0].name, 'locked');
});

test('Edit validates input and does not touch bookings or availability', async () => {
  const ev = await db.createEvent(organiser, 'valid', 5);
  const a = await db.newUser();
  await db.hold(a, ev.id, 2);
  for (const n of ['', '   ', null, 'x'.repeat(121)])
    await assert.rejects(db.updateEvent(organiser, ev.id, n), /invalid_name/);
  await assert.rejects(db.updateEvent(organiser, ev.id, 'ok', 'd'.repeat(1001)), /invalid_description/);
  await assert.rejects(db.updateEvent(organiser, '00000000-0000-0000-0000-000000000000', 'ok'), /not_found/);
  await db.updateEvent(organiser, ev.id, 'renamed');
  assert.deepEqual(await db.truth(ev.id), { capacity: 5, confirmed: 0, held: 2, available: 3 });
});

test('Edits running in parallel with holds never break the no-oversell rule', async () => {
  const ev = await db.createEvent(organiser, 'edit race', 5);
  const users = await Promise.all(Array.from({ length: 20 }, () => db.newUser()));
  await settle([
    ...users.map(u => db.hold(u, ev.id, 1)),
    ...Array.from({ length: 10 }, (_, i) => db.updateEvent(organiser, ev.id, 'rename ' + i)),
  ]);
  const t = await db.truth(ev.id);
  assert.equal(t.held, 5); assert.equal(t.available, 0);
});

// ------------------------------------------------------------ ended events
test('Ended events: has_ended is reported and new holds are refused', async () => {
  const ev = await db.createEvent(organiser, 'ended', 5);
  const a = await db.newUser();
  assert.equal((await db.availability(a, ev.id)).has_ended, false);          // no date => never ends
  await db.updateEvent(organiser, ev.id, 'ended', null, hours(-1));
  assert.equal((await db.availability(a, ev.id)).has_ended, true);
  await assert.rejects(db.hold(a, ev.id, 1), /event_ended/);
  assert.equal((await db.truth(ev.id)).held, 0);
});

test('Future events are bookable; an event flips to ended once its start time passes', async () => {
  const ev = await db.createEvent(organiser, 'soon', 5);
  const a = await db.newUser();
  await db.updateEvent(organiser, ev.id, 'soon', null, hours(2));
  assert.equal((await db.availability(a, ev.id)).has_ended, false);
  await db.hold(a, ev.id, 1);
  await db.sql(`update events set starts_at = now() - interval '1 second' where id=$1`, [ev.id]);
  assert.equal((await db.availability(a, ev.id)).has_ended, true);
  await assert.rejects(db.hold(await db.newUser(), ev.id, 1), /event_ended/);
});

test('A hold made before the event started can still be confirmed or cancelled', async () => {
  const ev = await db.createEvent(organiser, 'grace', 5);
  const a = await db.newUser();
  await db.updateEvent(organiser, ev.id, 'grace', null, hours(1));
  const h = await db.hold(a, ev.id, 2);
  await db.sql(`update events set starts_at = now() - interval '1 second' where id=$1`, [ev.id]);
  const confirmed = await db.confirm(a, h.id, 'grace-key-123456');
  assert.equal(confirmed.status, 'confirmed');
  assert.equal((await db.cancel(a, h.id)).status, 'cancelled');
});
