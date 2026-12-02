'use client';
import Link from 'next/link';
import { useState } from 'react';
import { CheckCircle2, Loader2, Ticket } from 'lucide-react';
import type { Reservation } from '@/lib/types';
import { api, friendlyError, idempotencyKeyFor } from '@/lib/api';
import { useToast } from './Toast';
import Countdown from './Countdown';
import StatusBadge from './StatusBadge';

const isNetworkError = (e: unknown) => /Failed to fetch|NetworkError|network/i.test(String((e as Error)?.message ?? e));

export default function ReservationCard({ r, onChanged, showEventLink = true }:
  { r: Reservation; onChanged: () => void; showEventLink?: boolean }) {
  const toast = useToast();
  const [busy, setBusy] = useState<null | 'confirm' | 'cancel'>(null);
  const [askCancel, setAskCancel] = useState(false);

  async function confirm() {
    setBusy('confirm');
    // Same key for every attempt: if a response is lost, the retry returns the same booking.
    const key = idempotencyKeyFor(r.id);
    try {
      let lastErr: unknown;
      for (let attempt = 0; attempt < 3; attempt++) {
        try { await api.confirm(r.id, key); toast('success', 'Booking confirmed. See you there!'); onChanged(); return; }
        catch (e) { lastErr = e; if (!isNetworkError(e)) break; await new Promise(res => setTimeout(res, 600 * (attempt + 1))); }
      }
      throw lastErr;
    } catch (e) { toast('error', friendlyError(e)); onChanged(); }
    finally { setBusy(null); }
  }

  async function cancel() {
    setBusy('cancel');
    try { await api.cancel(r.id); toast('success', r.status === 'held' ? 'Hold released.' : 'Booking cancelled.'); onChanged(); }
    catch (e) { toast('error', friendlyError(e)); }
    finally { setBusy(null); setAskCancel(false); }
  }

  const active = r.status === 'held' || r.status === 'confirmed';
  return (
    <div className={`card p-5 ${r.status === 'held' ? 'ring-2 ring-amber-200' : ''}`}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          {showEventLink && r.event_name
            ? <Link href={`/events/${r.event_id}`} className="block truncate font-semibold hover:text-brand-700">{r.event_name}</Link>
            : <span className="flex items-center gap-1.5 font-semibold"><Ticket className="h-4 w-4 text-brand-600" />Your reservation</span>}
          <p className="mt-0.5 text-sm text-slate-500">{r.seats} seat{r.seats > 1 ? 's' : ''} · {new Date(r.created_at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}</p>
        </div>
        <StatusBadge status={r.status} />
      </div>

      {r.status === 'held' && r.expires_at && (
        <div className="mt-4"><Countdown expiresAt={r.expires_at} onExpire={onChanged} /></div>
      )}
      {r.status === 'confirmed' && (
        <p className="mt-3 flex items-center gap-1.5 text-sm text-emerald-700"><CheckCircle2 className="h-4 w-4" />Booking confirmed</p>
      )}

      {active && (
        <div className="mt-4 flex flex-wrap items-center gap-2">
          {r.status === 'held' && (
            <button className="btn-primary" disabled={busy !== null} onClick={confirm}>
              {busy === 'confirm' && <Loader2 className="h-4 w-4 animate-spin" />}Confirm booking
            </button>
          )}
          {!askCancel ? (
            <button className="btn-secondary" disabled={busy !== null} onClick={() => setAskCancel(true)}>
              {r.status === 'held' ? 'Release hold' : 'Cancel booking'}
            </button>
          ) : (
            <>
              <span className="text-sm text-slate-600">Are you sure?</span>
              <button className="btn-danger" disabled={busy !== null} onClick={cancel}>
                {busy === 'cancel' && <Loader2 className="h-4 w-4 animate-spin" />}Yes, {r.status === 'held' ? 'release' : 'cancel'}
              </button>
              <button className="btn-secondary" disabled={busy !== null} onClick={() => setAskCancel(false)}>Keep</button>
            </>
          )}
        </div>
      )}
    </div>
  );
}
