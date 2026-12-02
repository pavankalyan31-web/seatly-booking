import { supabase } from './supabase';
import type { Attendee, EventRow, Reservation } from './types';

/** Turn Postgres error text ("sold_out: only 2 seat(s) left") into something friendly. */
export function friendlyError(err: unknown): string {
  const raw = String((err as { message?: string })?.message ?? err ?? 'Something went wrong');
  const code = raw.split(':')[0].trim();
  const rest = raw.includes(':') ? raw.slice(raw.indexOf(':') + 1).trim() : raw;
  switch (code) {
    case 'sold_out': return `Not enough seats left. ${rest.replace(/^only /, 'Only ')}.`;
    case 'invalid_seats': return 'Choose between 1 and 10 seats.';
    case 'expired': return 'Your hold expired. Please hold the seats again.';
    case 'forbidden': return rest.includes('organiser') ? 'Only the organiser can do that.' : 'That booking belongs to someone else.';
    case 'event_ended': return 'This event has already started, so booking is closed.';
    case 'not_found': return 'We could not find that item.';
    case 'already_confirmed': return 'This hold is already confirmed.';
    case 'bad_state': return 'This reservation can no longer be changed.';
    case 'invalid_name': case 'invalid_capacity': case 'invalid_description': return rest;
    case 'unauthenticated': return 'Please sign in first.';
    default:
      if (/Failed to fetch|NetworkError|network/i.test(raw)) return 'Network problem. Please try again.';
      return rest;
  }
}

async function rpc<T>(fn: string, args?: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw new Error(error.message);
  return data as T;
}

export const api = {
  listEvents: () => rpc<EventRow[]>('list_events'),
  getEvent: async (id: string) => (await rpc<EventRow[]>('list_events', { p_event: id }))[0] ?? null,
  createEvent: (p: { name: string; capacity: number; description?: string; startsAt?: string | null }) =>
    rpc<{ id: string }>('create_event', {
      p_name: p.name, p_capacity: p.capacity,
      p_description: p.description || null, p_starts_at: p.startsAt || null,
    }),
  updateEvent: (id: string, p: { name: string; description?: string; startsAt?: string | null }) =>
    rpc<{ id: string }>('update_event', {
      p_event: id, p_name: p.name, p_description: p.description || null, p_starts_at: p.startsAt || null,
    }),
  attendees: (eventId: string) => rpc<Attendee[]>('event_bookings', { p_event: eventId }),
  hold: (eventId: string, seats: number) => rpc<Reservation>('hold_seats', { p_event: eventId, p_seats: seats }),
  confirm: (id: string, key: string) => rpc<Reservation>('confirm_hold', { p_reservation: id, p_key: key }),
  cancel: (id: string) => rpc<Reservation>('cancel_reservation', { p_reservation: id }),
  myReservations: () => rpc<Reservation[]>('my_reservations'),
};

/**
 * One idempotency key per reservation, kept in sessionStorage so a retry (or a page
 * refresh in the middle of a confirm) re-sends the SAME key and the server returns
 * the same booking instead of creating another one.
 */
export function idempotencyKeyFor(reservationId: string): string {
  const storageKey = `seatly:idem:${reservationId}`;
  try {
    const existing = sessionStorage.getItem(storageKey);
    if (existing) return existing;
    const fresh = crypto.randomUUID();
    sessionStorage.setItem(storageKey, fresh);
    return fresh;
  } catch {
    return `seatly-${reservationId}`; // deterministic fallback keeps retries idempotent
  }
}
