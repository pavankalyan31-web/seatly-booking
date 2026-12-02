import type { ReservationStatus } from '@/lib/types';

const styles: Record<ReservationStatus, string> = {
  held: 'bg-amber-50 text-amber-700 ring-1 ring-amber-200',
  confirmed: 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200',
  cancelled: 'bg-slate-100 text-slate-600 ring-1 ring-slate-200',
  expired: 'bg-rose-50 text-rose-700 ring-1 ring-rose-200',
};
const labels: Record<ReservationStatus, string> = { held: 'On hold', confirmed: 'Confirmed', cancelled: 'Cancelled', expired: 'Expired' };

export default function StatusBadge({ status }: { status: ReservationStatus }) {
  return <span className={`badge ${styles[status]}`}>{labels[status]}</span>;
}
