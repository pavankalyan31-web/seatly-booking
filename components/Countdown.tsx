'use client';
import { useEffect, useRef, useState } from 'react';
import { Timer } from 'lucide-react';

/** Live mm:ss until `expiresAt`. Calls onExpire once when it reaches zero. */
export default function Countdown({ expiresAt, onExpire, totalSeconds = 120 }:
  { expiresAt: string; onExpire?: () => void; totalSeconds?: number }) {
  const target = new Date(expiresAt).getTime();
  const [left, setLeft] = useState(() => Math.max(0, Math.ceil((target - Date.now()) / 1000)));
  const onExpireRef = useRef(onExpire);
  onExpireRef.current = onExpire;      // always call the latest callback without re-subscribing

  useEffect(() => {
    let fired = false;
    const tick = () => {
      const s = Math.max(0, Math.ceil((target - Date.now()) / 1000));
      setLeft(s);
      if (s === 0 && !fired) { fired = true; onExpireRef.current?.(); }
    };
    tick();
    const t = setInterval(tick, 250);
    return () => clearInterval(t);
  }, [target]);

  const mm = String(Math.floor(left / 60)).padStart(2, '0');
  const ss = String(left % 60).padStart(2, '0');
  const pct = Math.min(100, (left / totalSeconds) * 100);
  const urgent = left <= 20;
  return (
    <div className="w-full">
      <div className={`flex items-center gap-1.5 text-sm font-semibold tabular-nums ${urgent ? 'text-rose-600' : 'text-amber-700'}`}>
        <Timer className="h-4 w-4" /> {mm}:{ss} left
      </div>
      <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-slate-100">
        <div className={`h-full rounded-full transition-[width] duration-300 ${urgent ? 'bg-rose-500' : 'bg-amber-400'}`} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}
