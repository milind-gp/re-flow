/**
 * Shared client hooks. Presentation lives in `components/ui/` (CarbonCN).
 * Only behaviour that has no Carbon equivalent belongs here.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useToast as useCarbonToast } from './ui/toaster';

// ---------------------------------------------------------------------------
// Data fetching
// ---------------------------------------------------------------------------

export interface AsyncState<T> {
  data: T | null;
  error: string | null;
  loading: boolean;
  reload: () => void;
}

export function useAsync<T>(loader: () => Promise<T>, deps: unknown[] = []): AsyncState<T> {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [nonce, setNonce] = useState(0);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    setLoading(true);
    loader()
      .then((result) => {
        if (!alive.current) return;
        setData(result);
        setError(null);
      })
      .catch((err: Error) => {
        if (!alive.current) return;
        setError(err.message);
      })
      .finally(() => {
        if (alive.current) setLoading(false);
      });
    return () => {
      alive.current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, nonce]);

  const reload = useCallback(() => setNonce((n) => n + 1), []);
  return { data, error, loading, reload };
}

/** Re-fetches on an interval so boards feel live without a websocket. */
export function usePolling(fn: () => void, intervalMs: number, enabled = true): void {
  const saved = useRef(fn);
  saved.current = fn;
  useEffect(() => {
    if (!enabled) return;
    const id = setInterval(() => saved.current(), intervalMs);
    return () => clearInterval(id);
  }, [intervalMs, enabled]);
}

// ---------------------------------------------------------------------------
// Toast adapter over Carbon's Toaster
// ---------------------------------------------------------------------------

export type ToastKind = 'info' | 'success' | 'warning' | 'error';

/**
 * Screens call `toast('Saved', 'success')`. Carbon's toaster takes an object and
 * its `useToast` throws outside a provider, so this thin adapter keeps call sites
 * terse and gives us one place to change if the vendor API moves.
 */
export function useNotify() {
  const { addToast } = useCarbonToast();
  return useCallback(
    (message: string, kind: ToastKind = 'info', title?: string) => {
      addToast({ variant: kind, description: message, title });
    },
    [addToast],
  );
}

export { useToast as useCarbonToast, Toaster } from './ui/toaster';
