'use client';
import { useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { ArrowLeft, Loader2 } from 'lucide-react';
import RequireAuth from '@/components/RequireAuth';
import { useToast } from '@/components/Toast';
import { api, friendlyError } from '@/lib/api';

export default function NewEventPage() {
  const router = useRouter();
  const toast = useToast();
  const [name, setName] = useState('');
  const [capacity, setCapacity] = useState('50');
  const [description, setDescription] = useState('');
  const [startsAt, setStartsAt] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const cap = Number(capacity);
    if (!name.trim()) return setError('Please enter a name.');
    if (!Number.isInteger(cap) || cap < 1 || cap > 100000) return setError('Capacity must be a whole number between 1 and 100,000.');
    setBusy(true);
    try {
      const ev = await api.createEvent({ name, capacity: cap, description, startsAt: startsAt ? new Date(startsAt).toISOString() : null });
      toast('success', 'Event created.');
      router.push(`/events/${ev.id}`);
    } catch (err) { setError(friendlyError(err)); } finally { setBusy(false); }
  }

  return (
    <RequireAuth>
      <div className="mx-auto max-w-xl">
        <Link href="/events" className="mb-4 inline-flex items-center gap-1.5 text-sm text-slate-500 hover:text-slate-800"><ArrowLeft className="h-4 w-4" />Back to events</Link>
        <div className="card p-6 sm:p-8">
          <h1 className="text-2xl font-bold tracking-tight">Create an event</h1>
          <p className="mt-1 text-sm text-slate-500">Set a name and a fixed number of seats. Capacity can't be exceeded, ever.</p>
          <form onSubmit={submit} className="mt-6 space-y-5">
            <div>
              <label htmlFor="name" className="label">Event name</label>
              <input id="name" className="input" required maxLength={120} placeholder="Friday night concert" value={name} onChange={e => setName(e.target.value)} />
            </div>
            <div className="grid gap-5 sm:grid-cols-2">
              <div>
                <label htmlFor="cap" className="label">Seat capacity</label>
                <input id="cap" className="input" type="number" inputMode="numeric" min={1} max={100000} step={1} required value={capacity} onChange={e => setCapacity(e.target.value)} />
              </div>
              <div>
                <label htmlFor="when" className="label">Date &amp; time <span className="font-normal text-slate-400">(optional)</span></label>
                <input id="when" className="input" type="datetime-local" value={startsAt} onChange={e => setStartsAt(e.target.value)} />
              </div>
            </div>
            <div>
              <label htmlFor="desc" className="label">Description <span className="font-normal text-slate-400">(optional)</span></label>
              <textarea id="desc" className="input min-h-24" maxLength={1000} placeholder="What should people know?" value={description} onChange={e => setDescription(e.target.value)} />
            </div>
            {error && <p role="alert" className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700">{error}</p>}
            <button className="btn-primary w-full" disabled={busy}>{busy && <Loader2 className="h-4 w-4 animate-spin" />}Create event</button>
          </form>
        </div>
      </div>
    </RequireAuth>
  );
}
