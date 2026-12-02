'use client';
import Link from 'next/link';
import { useMemo, useState } from 'react';
import { CalendarDays, Plus, Search, Users, Loader2, SearchX } from 'lucide-react';
import RequireAuth from '@/components/RequireAuth';
import AvailabilityBar from '@/components/AvailabilityBar';
import { usePolling } from '@/components/usePolling';
import { api, friendlyError } from '@/lib/api';
import type { EventRow } from '@/lib/types';

function EventCard({ e }: { e: EventRow }) {
  const soldOut = e.available_seats === 0;
  const low = !soldOut && !e.has_ended && e.available_seats <= Math.max(2, e.capacity * 0.1);
  return (
    <Link href={`/events/${e.id}`} className={`card group flex flex-col p-5 transition hover:-translate-y-0.5 hover:border-brand-200 ${e.has_ended ? 'opacity-70' : ''}`}>
      <div className="flex items-start justify-between gap-3">
        <h3 className="line-clamp-2 text-lg font-semibold leading-snug group-hover:text-brand-700">{e.name}</h3>
        {e.has_ended ? <span className="badge shrink-0 bg-slate-100 text-slate-600 ring-1 ring-slate-200">Ended</span>
          : soldOut ? <span className="badge shrink-0 bg-rose-50 text-rose-700 ring-1 ring-rose-200">Sold out</span>
          : low ? <span className="badge shrink-0 bg-amber-50 text-amber-700 ring-1 ring-amber-200">Almost gone</span> : null}
      </div>
      {e.description && <p className="mt-1.5 line-clamp-2 text-sm text-slate-500">{e.description}</p>}
      <div className="mt-3 flex items-center gap-4 text-xs text-slate-500">
        {e.starts_at && <span className="flex items-center gap-1"><CalendarDays className="h-3.5 w-3.5" />{new Date(e.starts_at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}</span>}
        <span className="flex items-center gap-1"><Users className="h-3.5 w-3.5" />{e.capacity} seats</span>
      </div>
      <div className="mt-auto pt-5">
        <div className="mb-2 flex items-baseline justify-between">
          <span className="text-2xl font-bold tabular-nums">{e.available_seats}</span>
          <span className="text-xs text-slate-500">seats available</span>
        </div>
        <AvailabilityBar e={e} />
      </div>
    </Link>
  );
}

export default function EventsPage() {
  const { data, error, loading } = usePolling(api.listEvents, 4000);
  const [q, setQ] = useState('');
  const filtered = useMemo(() => (data ?? []).filter(e => e.name.toLowerCase().includes(q.trim().toLowerCase())), [data, q]);

  const upcoming = filtered.filter(e => !e.has_ended);
  const past = filtered.filter(e => e.has_ended);

  return (
    <RequireAuth>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Events</h1>
          <p className="mt-1 text-slate-500">Live availability, updated every few seconds.</p>
        </div>
        <Link href="/events/new" className="btn-primary"><Plus className="h-4 w-4" />Create event</Link>
      </div>

      <div className="relative mt-6 max-w-md">
        <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
        <input className="input !pl-10" placeholder="Search events…" value={q} onChange={e => setQ(e.target.value)} aria-label="Search events" />
      </div>

      {error && <p role="alert" className="mt-6 rounded-xl bg-rose-50 p-4 text-sm text-rose-700">{friendlyError(error)}</p>}

      {loading ? (
        <div className="mt-16 flex justify-center text-slate-400"><Loader2 className="h-6 w-6 animate-spin" /></div>
      ) : filtered.length === 0 ? (
        <div className="card mt-8 flex flex-col items-center px-6 py-16 text-center">
          <SearchX className="h-10 w-10 text-slate-300" />
          <h3 className="mt-3 font-semibold">{q ? 'No events match your search' : 'No events yet'}</h3>
          <p className="mt-1 text-sm text-slate-500">{q ? 'Try a different name.' : 'Be the first to create one.'}</p>
          {!q && <Link href="/events/new" className="btn-primary mt-5"><Plus className="h-4 w-4" />Create event</Link>}
        </div>
      ) : (
        <>
          {upcoming.length > 0 && <div className="mt-6 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">{upcoming.map(e => <EventCard key={e.id} e={e} />)}</div>}
          {past.length > 0 && (
            <section className="mt-10">
              <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-slate-500">Past events · {past.length}</h2>
              <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">{past.map(e => <EventCard key={e.id} e={e} />)}</div>
            </section>
          )}
        </>
      )}
    </RequireAuth>
  );
}
