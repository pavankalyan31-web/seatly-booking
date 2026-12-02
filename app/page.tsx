'use client';
import Link from 'next/link';
import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { ShieldCheck, Timer, Repeat2, Zap } from 'lucide-react';
import { useAuth } from '@/components/AuthProvider';

const features = [
  { Icon: ShieldCheck, title: 'Never oversold', text: 'Seats are allocated by row-locked database transactions, so two people can never get the last seat.' },
  { Icon: Timer, title: 'Timed holds', text: 'Reserve seats for 2 minutes while you decide. Unconfirmed holds release themselves.' },
  { Icon: Repeat2, title: 'Safe retries', text: 'Confirm uses an idempotency key. A double-click or a flaky network never creates a second booking.' },
  { Icon: Zap, title: 'Live availability', text: 'Remaining seats update on screen as other people hold, book and cancel.' },
];

export default function Landing() {
  const { user, loading } = useAuth();
  const router = useRouter();
  useEffect(() => { if (!loading && user) router.replace('/events'); }, [loading, user, router]);

  return (
    <div>
      <section className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-brand-700 via-brand-600 to-violet-600 px-6 py-16 text-white shadow-card sm:px-12 sm:py-24">
        <div className="absolute -right-24 -top-24 h-72 w-72 rounded-full bg-white/10 blur-2xl" />
        <div className="absolute -bottom-24 left-1/3 h-72 w-72 rounded-full bg-fuchsia-400/20 blur-3xl" />
        <div className="relative max-w-2xl">
          <span className="badge bg-white/15 text-white ring-1 ring-white/30">Concerts · Buses · Workshops</span>
          <h1 className="mt-5 text-4xl font-extrabold leading-tight tracking-tight sm:text-5xl">Book the seat.<br />Not the headache.</h1>
          <p className="mt-4 text-lg text-brand-100">Fair, exact seat allocation for limited-capacity events, even when everyone clicks at once.</p>
          <div className="mt-8 flex flex-wrap gap-3">
            <Link href="/login?mode=signup" className="btn bg-white text-brand-700 shadow-sm hover:bg-brand-50">Create a free account</Link>
            <Link href="/login" className="btn border border-white/40 text-white hover:bg-white/10">Sign in</Link>
          </div>
        </div>
      </section>

      <section className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {features.map(({ Icon, title, text }) => (
          <div key={title} className="card p-5">
            <span className="grid h-10 w-10 place-items-center rounded-xl bg-brand-50 text-brand-600"><Icon className="h-5 w-5" /></span>
            <h3 className="mt-4 font-semibold">{title}</h3>
            <p className="mt-1.5 text-sm leading-relaxed text-slate-600">{text}</p>
          </div>
        ))}
      </section>
    </div>
  );
}
