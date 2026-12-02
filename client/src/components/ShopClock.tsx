/**
 * Shop clock in the app header.
 *
 * The workshop runs on the server clock (real time plus the simulated offset an
 * admin can set), not on whatever time the viewer's laptop happens to show. We
 * read `/api/health` once and keep the difference, then tick locally so the
 * header does not poll every second. The offset is re-read each minute so a
 * clock shift lands without a reload.
 */
import { useEffect, useState } from 'react';
import { formatDate, formatTime } from '@workshop/shared';
import { endpoints } from '@/lib/api';
import { cn } from '@/lib/utils';

const RESYNC_MS = 60_000;

export function ShopClock({ className }: { className?: string }) {
  const [skewMs, setSkewMs] = useState(0);
  const [offsetMinutes, setOffsetMinutes] = useState(0);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    let alive = true;

    const sync = async () => {
      const sentAt = Date.now();
      try {
        const health = await endpoints.health();
        if (!alive) return;
        const receivedAt = Date.now();
        const serverAt = new Date(health.at).getTime();
        // Midpoint of the round trip, so the clock is not behind by the request.
        setSkewMs(serverAt + (receivedAt - sentAt) / 2 - receivedAt);
        setOffsetMinutes(Number(health.clockOffsetMinutes ?? 0));
      } catch {
        // Unreachable API: fall back to wall time rather than freezing the clock.
        if (alive) setSkewMs(0);
      }
    };

    void sync();
    const resync = setInterval(sync, RESYNC_MS);
    return () => {
      alive = false;
      clearInterval(resync);
    };
  }, []);

  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(tick);
  }, []);

  const iso = new Date(now + skewMs).toISOString();
  const shifted = offsetMinutes !== 0;
  const shiftLabel = shifted
    ? `${offsetMinutes > 0 ? '+' : '-'}${Math.abs(offsetMinutes)}m`
    : null;

  return (
    <div
      className={cn('flex h-12 flex-col justify-center px-carbon-04 text-white', className)}
      title={`Shop time ${formatTime(iso)} IST on ${formatDate(iso)}${
        shiftLabel ? ` (simulated clock ${shiftLabel})` : ''
      }`}
      aria-label={`Shop time ${formatTime(iso)}${shiftLabel ? `, simulated ${shiftLabel}` : ''}`}
    >
      <span className="text-[9px] font-semibold uppercase leading-none tracking-wider text-carbon-gray-30">
        Shop
      </span>
      <span className="mt-0.5 flex items-baseline gap-1 font-mono text-sm leading-none tnum">
        {formatTime(iso)}
        {shiftLabel ? (
          <span className="text-[9px] font-semibold text-carbon-yellow-30">{shiftLabel}</span>
        ) : null}
      </span>
    </div>
  );
}
