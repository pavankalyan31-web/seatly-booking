#!/usr/bin/env node
// Live concurrency check against a deployed Seatly backend (Supabase).
// Signs up throwaway users over the real Auth API, then fires simultaneous requests
// through the same HTTP endpoints the web app uses and verifies G1-G5.
//
//   SUPABASE_URL=https://xxxx.supabase.co SUPABASE_ANON_KEY=sb_publishable_... node scripts/load-test.mjs
//   options: --users 20   --email-domain example.com
//
// Needs "Confirm email" OFF in Supabase (otherwise signup returns no session).
import { randomUUID } from 'node:crypto';

const URL_ = (process.env.SUPABASE_URL || '').replace(/\/$/, '');
const KEY = process.env.SUPABASE_ANON_KEY || '';
const arg = (n, d) => { const i = process.argv.indexOf('--' + n); return i > -1 ? process.argv[i + 1] : d; };
const N = Number(arg('users', 20));
const DOMAIN = arg('email-domain', 'example.com');
if (!URL_ || !KEY) { console.error('Set SUPABASE_URL and SUPABASE_ANON_KEY.'); process.exit(2); }
if (!(N >= 3 && N <= 60)) { console.error('--users must be between 3 and 60'); process.exit(2); }

let failures = 0;
const check = (ok, label, detail = '') => {
  if (!ok) failures++;
  console.log(`${ok ? '  PASS' : '  FAIL'}  ${label}${detail ? '  (' + detail + ')' : ''}`);
};

async function http(path, { method = 'POST', body, token } = {}) {
  const res = await fetch(URL_ + path, {
    method,
    headers: { apikey: KEY, authorization: `Bearer ${token || KEY}`, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json; try { json = text ? JSON.parse(text) : null; } catch { json = { message: text }; }
  return { ok: res.ok, status: res.status, json };
}
const rpc = (fn, args, token) => http(`/rest/v1/rpc/${fn}`, { body: args || {}, token });
const msg = r => String(r.json?.message ?? r.json?.msg ?? r.status);

async function signup(i, run) {
  const email = `loadtest-${run}-${i}@${DOMAIN}`;
  const r = await http('/auth/v1/signup', { body: { email, password: 'LoadTest-' + randomUUID().slice(0, 12) } });
  if (!r.ok || !r.json?.access_token) {
    throw new Error(`signup failed for ${email}: ${msg(r)}${r.json?.access_token ? '' : ' (is "Confirm email" turned off?)'}`);
  }
  return { email, token: r.json.access_token };
}

const run = Date.now().toString(36);
console.log(`Seatly live load test -> ${URL_}\nCreating ${N} users...`);
const users = [];
for (let i = 0; i < N; i += 5) {                       // gentle on Auth rate limits
  users.push(...await Promise.all(Array.from({ length: Math.min(5, N - i) }, (_, k) => signup(i + k, run))));
}
const [org, ...others] = users;

const newEvent = async (name, capacity) => {
  const r = await rpc('create_event', { p_name: `${name} ${run}`, p_capacity: capacity }, org.token);
  if (!r.ok) throw new Error('create_event failed: ' + msg(r));
  return r.json.id;
};
const stats = async id => (await rpc('list_events', { p_event: id }, org.token)).json[0];

// ---- 1. G1: everyone fights for the last seat ---------------------------------
console.log('\n[1] Last seat: capacity 1, all users hold 1 seat at the same instant');
const e1 = await newEvent('last seat', 1);
const r1 = await Promise.all(users.map(u => rpc('hold_seats', { p_event: e1, p_seats: 1 }, u.token)));
const wins = r1.map((r, i) => ({ r, u: users[i] })).filter(x => x.r.ok);
check(wins.length === 1, 'exactly one hold succeeds', `${wins.length} of ${N}`);
check(r1.filter(r => !r.ok).every(r => /sold_out/.test(msg(r))), 'all others are refused with sold_out');
const s1 = await stats(e1);
check(s1.held_seats + s1.confirmed_seats <= s1.capacity && s1.available_seats === 0, 'availability is 0, never negative', `available=${s1.available_seats}`);

// ---- 2. G1/G5: mixed sizes ----------------------------------------------------
console.log('\n[2] Mixed sizes: capacity 10, all users hold 1-3 seats simultaneously');
const e2 = await newEvent('mixed sizes', 10);
const sizes = users.map((_, i) => (i % 3) + 1);
const r2 = await Promise.all(users.map((u, i) => rpc('hold_seats', { p_event: e2, p_seats: sizes[i] }, u.token)));
const sold = r2.reduce((s, r) => s + (r.ok ? r.json.seats : 0), 0);
const s2 = await stats(e2);
check(sold <= 10, 'seats granted never exceed capacity', `granted=${sold}`);
check(s2.held_seats === sold, 'availability matches the seats actually granted', `held=${s2.held_seats}`);
check(s2.capacity === s2.confirmed_seats + s2.held_seats + s2.available_seats, 'G5: capacity = booked + held + available',
  `${s2.capacity} = ${s2.confirmed_seats}+${s2.held_seats}+${s2.available_seats}`);

// ---- 3. G3: idempotent confirm --------------------------------------------------
console.log('\n[3] Idempotent confirm: winner of [1] confirms 10x in parallel with the same key');
const winner = wins[0], resv = winner.r.json.id, key = randomUUID();
const r3 = await Promise.all(Array.from({ length: 10 }, () => rpc('confirm_hold', { p_reservation: resv, p_key: key }, winner.u.token)));
check(r3.every(r => r.ok), 'all 10 requests succeed', r3.filter(r => !r.ok).map(msg).join('; '));
check(new Set(r3.map(r => r.json?.id)).size === 1 && r3.every(r => r.json?.status === 'confirmed'), 'they all return the same stored booking');
const s3 = await stats(e1);
check(s3.confirmed_seats === 1, 'exactly one booking exists', `confirmed seats=${s3.confirmed_seats}`);
const r3b = await rpc('confirm_hold', { p_reservation: resv, p_key: randomUUID() }, winner.u.token);
check(!r3b.ok, 'a different key on an already-confirmed hold is refused', msg(r3b));

// ---- 4. G4: owners only --------------------------------------------------------
console.log('\n[4] Owner-only: another user tries to act on that booking');
const thief = others.find(u => u.email !== winner.u.email) || others[0];
const r4a = await rpc('confirm_hold', { p_reservation: resv, p_key: randomUUID() }, thief.token);
const r4b = await rpc('cancel_reservation', { p_reservation: resv }, thief.token);
check(!r4a.ok && /forbidden/.test(msg(r4a)), "another user can't confirm it", msg(r4a));
check(!r4b.ok && /forbidden/.test(msg(r4b)), "another user can't cancel it", msg(r4b));
const mine = (await rpc('my_reservations', {}, thief.token)).json || [];
check(!mine.some(r => r.id === resv), "it never appears in the other user's bookings");
const direct = await http('/rest/v1/reservations', { method: 'POST', token: thief.token, body: { event_id: e1, user_id: randomUUID(), seats: 1, status: 'confirmed' } });
check(!direct.ok, 'direct table writes are refused', `HTTP ${direct.status}`);

// ---- 5. cancel releases seats ---------------------------------------------------
console.log('\n[5] Cancel returns the seat to inventory');
const r5 = await rpc('cancel_reservation', { p_reservation: resv }, winner.u.token);
const s5 = await stats(e1);
check(r5.ok && s5.available_seats === 1 && s5.confirmed_seats === 0, 'owner can cancel and the seat is available again', `available=${s5.available_seats}`);

console.log(failures === 0 ? '\nALL CHECKS PASSED' : `\n${failures} CHECK(S) FAILED`);
console.log(`(Test data: ${N} users loadtest-${run}-*@${DOMAIN} and 2 events named "... ${run}". Delete them in Supabase if you like.)`);
process.exit(failures === 0 ? 0 : 1);
