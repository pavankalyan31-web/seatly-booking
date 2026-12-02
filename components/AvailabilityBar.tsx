import type { EventRow } from '@/lib/types';

/** Capacity = confirmed + held + available, drawn as one bar. */
export default function AvailabilityBar({ e, showLegend = false }: { e: EventRow; showLegend?: boolean }) {
  const pct = (n: number) => `${(n / e.capacity) * 100}%`;
  return (
    <div>
      <div className="flex h-2.5 overflow-hidden rounded-full bg-emerald-100" role="img"
           aria-label={`${e.confirmed_seats} booked, ${e.held_seats} held, ${e.available_seats} available of ${e.capacity}`}>
        <div className="bg-brand-600 transition-all duration-500" style={{ width: pct(e.confirmed_seats) }} />
        <div className="bg-amber-400 transition-all duration-500" style={{ width: pct(e.held_seats) }} />
      </div>
      {showLegend && (
        <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600">
          <span className="flex items-center gap-1.5"><i className="h-2.5 w-2.5 rounded-full bg-brand-600" />Booked {e.confirmed_seats}</span>
          <span className="flex items-center gap-1.5"><i className="h-2.5 w-2.5 rounded-full bg-amber-400" />Held {e.held_seats}</span>
          <span className="flex items-center gap-1.5"><i className="h-2.5 w-2.5 rounded-full bg-emerald-200" />Available {e.available_seats}</span>
        </div>
      )}
    </div>
  );
}
