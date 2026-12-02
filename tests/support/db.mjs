// Test helpers: build a fresh database, then call the API functions the way
// PostgREST does: as role `authenticated` with the user's id in the JWT claim.
import pg from 'pg';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
export const ADMIN_URL = process.env.TEST_ADMIN_URL || 'postgres://postgres:postgres@127.0.0.1:5432/postgres';
// One database per test process, so test files can run in parallel without clashing.
const DB_NAME = `seatly_test_${process.pid}`;

export async function setupDatabase() {
  const admin = new pg.Client({ connectionString: ADMIN_URL });
  await admin.connect();
  await admin.query(`drop database if exists ${DB_NAME} with (force)`);
  await admin.query(`create database ${DB_NAME}`);
  await admin.end();

  const url = new URL(ADMIN_URL);
  url.pathname = '/' + DB_NAME;
  const connectionString = url.toString();

  const c = new pg.Client({ connectionString });
  await c.connect();
  await c.query(readFileSync(path.join(here, 'mock_supabase.sql'), 'utf8'));
  // Apply every migration in order, exactly as a real deployment would.
  const migDir = path.join(here, '../../supabase/migrations');
  for (const f of readdirSync(migDir).filter(f => f.endsWith('.sql')).sort())
    await c.query(readFileSync(path.join(migDir, f), 'utf8'));
  await c.end();

  const pool = new pg.Pool({ connectionString, max: 60 });
  return new Db(pool);
}

export class Db {
  constructor(pool) { this.pool = pool; }
  async close() {
    await this.pool.end();
    const admin = new pg.Client({ connectionString: ADMIN_URL });
    await admin.connect();
    await admin.query(`drop database if exists ${DB_NAME} with (force)`);
    await admin.end();
  }

  /** Superuser query (bypasses RLS) - used for independent verification only. */
  async sql(text, params = []) { return (await this.pool.query(text, params)).rows; }

  async newUser(label = 'u') {
    const [u] = await this.sql(
      `insert into auth.users (email) values ($1) returning id`,
      [`${label}-${Math.random().toString(36).slice(2)}@test.dev`]);
    return u.id;
  }

  /** Run one statement as an authenticated API caller (own transaction). */
  async as(userId, text, params = []) {
    const client = await this.pool.connect();
    try {
      await client.query('begin');
      await client.query('set local role authenticated');
      await client.query(`select set_config('request.jwt.claim.sub', $1, true)`, [userId ?? '']);
      const res = await client.query(text, params);
      await client.query('commit');
      return res.rows;
    } catch (e) {
      await client.query('rollback').catch(() => {});
      throw e;
    } finally { client.release(); }
  }

  createEvent(uid, name, capacity) {
    return this.as(uid, 'select * from public.create_event($1,$2)', [name, capacity]).then(r => r[0]);
  }
  hold(uid, event, seats) {
    return this.as(uid, 'select * from public.hold_seats($1,$2)', [event, seats]).then(r => r[0]);
  }
  confirm(uid, id, key) {
    return this.as(uid, 'select * from public.confirm_hold($1,$2)', [id, key]).then(r => r[0]);
  }
  cancel(uid, id) {
    return this.as(uid, 'select * from public.cancel_reservation($1)', [id]).then(r => r[0]);
  }
  updateEvent(uid, id, name, description = null, startsAt = null) {
    return this.as(uid, 'select * from public.update_event($1,$2,$3,$4)', [id, name, description, startsAt]).then(r => r[0]);
  }
  attendees(uid, event) {
    return this.as(uid, 'select * from public.event_bookings($1)', [event]);
  }
  availability(uid, event) {
    return this.as(uid, 'select * from public.list_events($1)', [event]).then(r => r[0]);
  }

  /** Independent re-computation straight from the rows (G5 oracle). */
  async truth(event) {
    const [row] = await this.sql(`
      select e.capacity,
        coalesce(sum(r.seats) filter (where r.status='confirmed'),0)::int as confirmed,
        coalesce(sum(r.seats) filter (where r.status='held' and r.expires_at > clock_timestamp()),0)::int as held
      from events e left join reservations r on r.event_id=e.id where e.id=$1 group by e.id`, [event]);
    return { ...row, available: row.capacity - row.confirmed - row.held };
  }
}

export async function settle(promises) {
  const out = await Promise.allSettled(promises);
  return {
    ok: out.filter(o => o.status === 'fulfilled').map(o => o.value),
    err: out.filter(o => o.status === 'rejected').map(o => o.reason),
  };
}
