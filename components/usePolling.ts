'use client';
import { useCallback, useEffect, useRef, useState } from 'react';

/** Loads data now and every `ms` while the tab is visible. `reload()` forces a refresh. */
export function usePolling<T>(fn: () => Promise<T>, ms: number, enabled = true) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const fnRef = useRef(fn);
  fnRef.current = fn;

  const reload = useCallback(async () => {
    try { setData(await fnRef.current()); setError(null); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setLoading(false); }
  }, []);

  useEffect(() => {
    if (!enabled) return;
    reload();
    const t = setInterval(() => { if (document.visibilityState === 'visible') reload(); }, ms);
    const onVis = () => { if (document.visibilityState === 'visible') reload(); };
    document.addEventListener('visibilitychange', onVis);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', onVis); };
  }, [ms, enabled, reload]);

  return { data, error, loading, reload };
}
