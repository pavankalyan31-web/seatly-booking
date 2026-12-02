'use client';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useCallback, useState } from 'react';
import { ArrowLeft, CalendarDays, Loader2, Minus, Plus, SearchX } from 'lucide-react';
import RequireAuth from '@/components/RequireAuth';
import AvailabilityBar from '@/components/AvailabilityBar';
import ReservationCard from '@/components/ReservationCard';
import OrganiserPanel from '@/components/OrganiserPanel';
import { useToast } from '@/components/Toast';
import { usePolling } from '@/components/usePolling';
import { api, friendlyError } from '@/lib/api';

const MAX_PER_HOLD = 10;

function EventDetail({ id }: { id: string }) {
  const toast = useToast();
  const ev = usePolling(useCallback(() => api.getEvent(id), [id]), 3000);
  const mine = usePolling(api.myReservations, 4000);
  const [seats, setSeats] = useState(1);
  const [busy, setBusy] = useState(false);

  const reloadEv = ev.reload, reloadMine = mine.reload;
  const refresh = useCallback(() => { reloadEv(); reloadMine(); }, [reloadEv, reloadMine]);

  if (ev.loading) return <div className="mt-16 flex justify-center text-slate-400"><Loader2 className="h-6 w-6 animate-spin" /></div>;
  const e = ev.data;
  if (!e) {
    return (
      <div className="card mx-auto mt-8 flex max-w-md flex-col items-center px-6 py-14 text-center">
        <SearchX className="h-10 w-10 text-slate-300" /><h2 className="mt-3 font-semibold">Event not found</h2>
        <Link href="/events" className="btn-secondary mt-5">Back to events</Link>
      </div>
    );
  }

  const myHere = (mine.data ?? []).filter(r => r.event_id === e.id && (r.status === 'held' || r.status === 'confirmed'));
  const maxPick = Math.min(MAX_PER_HOLD, e.available_seats);
  const pick = Math.max(1, Math.min(seats, Math.max(1, maxPick)));
  const ended = e.has_ended;
  const soldOut = e.available_seats === 0;
  const closed = ended || soldOut;

  async function hold() {
    setBusy(true);
    try { await api.hold(e!.id, pick); toast('success', `Holding ${pick} seat${pick > 1 ? 's' : ''} for 2 minutes. Confirm to book.`); setSeats(1); }
    catch (err) { toast('error', friendlyError(err)); }
    finally { setBusy(false); refresh(); }
  }

  return (
    <div>
      <Link href="/events" className="mb-4 inline-flex items-center gap-1.5 text-sm text-slate-500 hover:text-slate-800"><ArrowLeft className="h-4 w-4" />All events</Link>
      <div className="grid gap-6 lg:grid-cols-5">
        <section className="card p-6 sm:p-8 lg:col-span-3">
          <div className="flex flex-wrap items-center gap-2">
            {e.is_mine && <span className="badge bg-brand-50 text-brand-700 ring-1 ring-brand-200">You organise this</span>}
            {ended ? <span className="badge bg-slate-100 text-slate-600 ring-1 ring-slate-200">Ended</span>
              : soldOut && <span className="badge bg-rose-50 text-rose-700 ring-1 ring-rose-200">Sold out</span>}
          </div>
          <h1 className="mt-3 text-3xl font-bold tracking-tight">{e.name}</h1>
          {e.starts_at && <p className="mt-2 flex items-center gap-1.5 text-slate-500"><CalendarDays className="h-4 w-4" />{new Date(e.starts_at).toLocaleString([], { dateStyle: 'full', timeStyle: 'short' })}</p>}
          {e.description && <p className="mt-4 whitespace-pre-line leading-relaxed text-slate-600">{e.description}</p>}

          <div className="mt-8 rounded-2xl bg-slate-50 p-5">
            <div className="flex items-end justify-between">
              <div><div className="text-4xl font-extrabold tabular-nums">{e.available_seats}</div><div className="text-sm text-slate-500">of {e.capacity} seats available</div></div>
              <div className="text-right text-xs text-slate-500">Live · refreshes every 3s</div>
            </div>
            <div className="mt-4"><AvailabilityBar e={e} showLegend /></div>
            <p className="mt-4 rounded-lg bg-white px-3 py-2 text-xs tabular-nums text-slate-500 ring-1 ring-slate-200">
              {e.capacity} capacity = {e.confirmed_seats} booked + {e.held_seats} held + {e.available_seats} available
            </p>
          </div>
        </section>

        <aside className="space-y-6 lg:col-span-2">
          <div className="card p-6">
            <h2 className="text-lg font-semibold">Reserve seats</h2>
            <p className="mt-1 text-sm text-slate-500">{ended ? 'This event has already started, so new bookings are closed.' : 'We hold them for 2 minutes while you confirm.'}</p>
            <div className="mt-5 flex items-center justify-between rounded-xl border border-slate-200 p-2">
              <button className="btn-secondary !px-3" aria-label="Fewer seats" disabled={closed || pick <= 1} onClick={() => setSeats(pick - 1)}><Minus className="h-4 w-4" /></button>
              <div className="text-center"><div className="text-2xl font-bold tabular-nums" aria-live="polite">{closed ? 0 : pick}</div><div className="text-xs text-slate-500">seat{pick === 1 ? '' : 's'}</div></div>
              <button className="btn-secondary !px-3" aria-label="More seats" disabled={closed || pick >= maxPick} onClick={() => setSeats(pick + 1)}><Plus className="h-4 w-4" /></button>
            </div>
            <button className="btn-primary mt-4 w-full" disabled={busy || closed} onClick={hold}>
              {busy && <Loader2 className="h-4 w-4 animate-spin" />}{ended ? 'Booking closed' : soldOut ? 'Sold out' : `Hold ${pick} seat${pick > 1 ? 's' : ''}`}
            </button>
            <p className="mt-2 text-center text-xs text-slate-400">Up to {MAX_PER_HOLD} seats per hold</p>
          </div>

          {myHere.length > 0 && (
            <div>
              <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-slate-500">Your reservations here</h2>
              <div className="space-y-4">{myHere.map(r => <ReservationCard key={r.id} r={r} onChanged={refresh} showEventLink={false} />)}</div>
            </div>
          )}
        </aside>
      </div>
      {e.is_mine && <OrganiserPanel key={e.id} event={e} onChanged={refresh} />}
    </div>
  );
}

export default function EventPage() {
  const { id } = useParams<{ id: string }>();
  return <RequireAuth><EventDetail id={id} /></RequireAuth>;
}
