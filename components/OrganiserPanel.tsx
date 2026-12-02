'use client';
import { useCallback, useState, type FormEvent } from 'react';
import { Loader2, Pencil, Users, X } from 'lucide-react';
import type { EventRow } from '@/lib/types';
import { api, friendlyError } from '@/lib/api';
import { usePolling } from './usePolling';
import { useToast } from './Toast';
import StatusBadge from './StatusBadge';

/** ISO timestamp -> value for <input type="datetime-local"> in the user's timezone. */
function toLocalInput(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export default function OrganiserPanel({ event, onChanged }: { event: EventRow; onChanged: () => void }) {
  const toast = useToast();
  const att = usePolling(useCallback(() => api.attendees(event.id), [event.id]), 5000);
  const [showAll, setShowAll] = useState(false);
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(event.name);
  const [description, setDescription] = useState(event.description ?? '');
  const [startsAt, setStartsAt] = useState(toLocalInput(event.starts_at));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const all = att.data ?? [];
  const rows = showAll ? all : all.filter(a => a.status === 'held' || a.status === 'confirmed');
  const people = new Set(all.filter(a => a.status === 'confirmed').map(a => a.attendee_email)).size;

  function openEdit() {
    setName(event.name); setDescription(event.description ?? ''); setStartsAt(toLocalInput(event.starts_at)); setError(null); setEditing(true);
  }

  async function save(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (!name.trim()) return setError('Please enter a name.');
    setBusy(true);
    try {
      await api.updateEvent(event.id, { name, description, startsAt: startsAt ? new Date(startsAt).toISOString() : null });
      toast('success', 'Event updated.');
      setEditing(false); onChanged();
    } catch (err) { setError(friendlyError(err)); } finally { setBusy(false); }
  }

  return (
    <section className="card mt-6 p-6 sm:p-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-lg font-semibold"><Users className="h-5 w-5 text-brand-600" />Organiser tools</h2>
          <p className="mt-0.5 text-sm text-slate-500">Only you can see this section.</p>
        </div>
        {!editing && <button className="btn-secondary" onClick={openEdit}><Pencil className="h-4 w-4" />Edit details</button>}
      </div>

      {editing && (
        <form onSubmit={save} className="mt-5 space-y-4 rounded-2xl bg-slate-50 p-5">
          <div className="flex items-center justify-between">
            <h3 className="font-semibold">Edit event</h3>
            <button type="button" className="rounded-lg p-1 text-slate-400 hover:bg-slate-200" aria-label="Close editor" onClick={() => setEditing(false)}><X className="h-4 w-4" /></button>
          </div>
          <div>
            <label htmlFor="e-name" className="label">Event name</label>
            <input id="e-name" className="input" required maxLength={120} value={name} onChange={e => setName(e.target.value)} />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="e-when" className="label">Date &amp; time</label>
              <input id="e-when" className="input" type="datetime-local" value={startsAt} onChange={e => setStartsAt(e.target.value)} />
              <p className="mt-1 text-xs text-slate-400">Booking closes when this time passes.</p>
            </div>
            <div>
              <label className="label">Seat capacity</label>
              <input className="input" value={`${event.capacity} (fixed)`} disabled />
              <p className="mt-1 text-xs text-slate-400">Capacity can't be changed once created.</p>
            </div>
          </div>
          <div>
            <label htmlFor="e-desc" className="label">Description</label>
            <textarea id="e-desc" className="input min-h-20" maxLength={1000} value={description} onChange={e => setDescription(e.target.value)} />
          </div>
          {error && <p role="alert" className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700">{error}</p>}
          <div className="flex gap-2">
            <button className="btn-primary" disabled={busy}>{busy && <Loader2 className="h-4 w-4 animate-spin" />}Save changes</button>
            <button type="button" className="btn-secondary" onClick={() => setEditing(false)}>Cancel</button>
          </div>
        </form>
      )}

      <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
        <h3 className="text-sm font-semibold uppercase tracking-wide text-slate-500">
          Attendees · {event.confirmed_seats} booked, {event.held_seats} held{people > 0 ? ` · ${people} ${people === 1 ? 'person' : 'people'}` : ''}
        </h3>
        <label className="flex cursor-pointer items-center gap-2 text-sm text-slate-600">
          <input type="checkbox" className="h-4 w-4 rounded border-slate-300 text-brand-600" checked={showAll} onChange={e => setShowAll(e.target.checked)} />
          Show cancelled &amp; expired
        </label>
      </div>

      {att.error && <p role="alert" className="mt-3 rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700">{friendlyError(att.error)}</p>}
      {att.loading ? <div className="mt-6 flex justify-center text-slate-400"><Loader2 className="h-5 w-5 animate-spin" /></div>
        : rows.length === 0 ? <p className="mt-4 rounded-xl border border-dashed border-slate-300 p-6 text-center text-sm text-slate-500">No bookings yet.</p>
        : (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="text-xs uppercase tracking-wide text-slate-400">
                <tr><th className="py-2 pr-4 font-medium">Attendee</th><th className="py-2 pr-4 font-medium">Seats</th><th className="py-2 pr-4 font-medium">Status</th><th className="py-2 font-medium">When</th></tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map(a => (
                  <tr key={a.id}>
                    <td className="max-w-[14rem] truncate py-3 pr-4 font-medium">{a.attendee_email}</td>
                    <td className="py-3 pr-4 tabular-nums">{a.seats}</td>
                    <td className="py-3 pr-4"><StatusBadge status={a.status} /></td>
                    <td className="whitespace-nowrap py-3 text-slate-500">{new Date(a.confirmed_at ?? a.created_at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
    </section>
  );
}
