'use client';
import Link from 'next/link';
import { Loader2, Ticket } from 'lucide-react';
import RequireAuth from '@/components/RequireAuth';
import ReservationCard from '@/components/ReservationCard';
import { usePolling } from '@/components/usePolling';
import { api, friendlyError } from '@/lib/api';
import type { Reservation } from '@/lib/types';

function Section({ title, items, reload }: { title: string; items: Reservation[]; reload: () => void }) {
  if (items.length === 0) return null;
  return (
    <section className="mt-8">
      <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-slate-500">{title} · {items.length}</h2>
      <div className="grid gap-4 md:grid-cols-2">{items.map(r => <ReservationCard key={r.id} r={r} onChanged={reload} />)}</div>
    </section>
  );
}

function Bookings() {
  const { data, error, loading, reload } = usePolling(api.myReservations, 4000);
  const all = data ?? [];
  const holds = all.filter(r => r.status === 'held');
  const booked = all.filter(r => r.status === 'confirmed');
  const past = all.filter(r => r.status === 'cancelled' || r.status === 'expired');

  return (
    <>
      <h1 className="text-3xl font-bold tracking-tight">My bookings</h1>
      <p className="mt-1 text-slate-500">Your active holds, confirmed bookings and history.</p>
      {error && <p role="alert" className="mt-6 rounded-xl bg-rose-50 p-4 text-sm text-rose-700">{friendlyError(error)}</p>}
      {loading ? <div className="mt-16 flex justify-center text-slate-400"><Loader2 className="h-6 w-6 animate-spin" /></div>
        : all.length === 0 ? (
          <div className="card mt-8 flex flex-col items-center px-6 py-16 text-center">
            <Ticket className="h-10 w-10 text-slate-300" /><h3 className="mt-3 font-semibold">Nothing here yet</h3>
            <p className="mt-1 text-sm text-slate-500">Hold some seats and they'll show up here.</p>
            <Link href="/events" className="btn-primary mt-5">Browse events</Link>
          </div>
        ) : (
          <>
            <Section title="Active holds" items={holds} reload={reload} />
            <Section title="Confirmed bookings" items={booked} reload={reload} />
            <Section title="History" items={past} reload={reload} />
          </>
        )}
    </>
  );
}

export default function BookingsPage() { return <RequireAuth><Bookings /></RequireAuth>; }
