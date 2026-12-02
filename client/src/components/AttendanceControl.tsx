/**
 * Attendance control that lives in the app header, so every role — security,
 * consultant, technician, parts, wash, FQI, manager — can mark their own day
 * without hunting for a screen.
 */
import { useEffect, useRef, useState } from 'react';
import { Clock, LogIn, LogOut, PauseCircle, PlayCircle } from 'lucide-react';
import { formatTime, type SessionUser } from '@workshop/shared';
import { endpoints, type AttendanceRow, type QuitForDayResult } from '@/lib/api';
import { useNotify } from '@/components/common';
import { cn } from '@/lib/utils';

function describeQuit(result: QuitForDayResult): string {
  const bits: string[] = [];
  if (result.reassignedJobs.length > 0) bits.push(`${result.reassignedJobs.length} reassigned`);
  if (result.queuedJobs.length > 0) bits.push(`${result.queuedJobs.length} queued`);
  if (result.releasedJobs.length > 0) bits.push(`${result.releasedJobs.length} bay(s) freed`);
  return bits.length > 0 ? bits.join(', ') : 'no open work';
}

export function AttendanceControl({ session }: { session: SessionUser }) {
  const [row, setRow] = useState<AttendanceRow | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const toast = useNotify();
  const root = useRef<HTMLDivElement | null>(null);

  async function refresh() {
    try {
      setRow(await endpoints.attendanceMe());
    } catch {
      setRow(null);
    }
  }

  useEffect(() => {
    refresh();
    const id = setInterval(refresh, 15000);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session.userId]);

  useEffect(() => {
    if (!open) return;
    const onDown = (event: MouseEvent) => {
      if (root.current && !root.current.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  async function run(fn: () => Promise<unknown>, message: string) {
    setBusy(true);
    try {
      await fn();
      await refresh();
      toast(message, 'success');
      setOpen(false);
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  }

  const onDuty = Boolean(row?.checkedIn);
  const state = row?.staleShift ? 'Shift not closed' : !onDuty ? 'Off duty' : row?.onBreak ? 'On break' : row?.available ? 'On duty' : 'Unavailable';

  return (
    <div className="relative" ref={root}>
      <button
        type="button"
        aria-label="Attendance"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className={cn(
          'flex h-12 items-center gap-2 px-carbon-04 text-xs text-white transition-colors hover:bg-carbon-gray-80',
          'focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
        )}
      >
        <span
          className={cn(
            'h-2 w-2 rounded-full',
            !onDuty ? 'bg-carbon-gray-50' : row?.onBreak ? 'bg-carbon-yellow-40' : row?.available ? 'bg-carbon-green-50' : 'bg-carbon-red-50',
          )}
        />
        <span className="hidden xl:inline">{state}</span>
        <Clock className="h-4 w-4 xl:hidden" />
      </button>

      {open ? (
        <div className="absolute right-0 top-12 z-50 w-72 bg-background p-carbon-04 text-carbon-gray-100 shadow-lg">
          <div className="text-xs font-semibold uppercase tracking-wide text-carbon-gray-60">Attendance</div>
          <div className="mt-carbon-02 text-sm font-medium">{session.name}</div>
          <div className="mt-carbon-02 flex items-center gap-carbon-02 text-xs text-carbon-gray-70">
            <span>{state}</span>
            {row?.checkedIn && row?.checkInAt ? (
              <span className="ml-auto font-mono tnum">in {formatTime(row.checkInAt)}</span>
            ) : null}
          </div>
          {row?.staleShift ? (
            <p className="caption-01 mt-carbon-01 text-carbon-yellow-70">
              Your last shift was never closed. Check in to start today.
            </p>
          ) : null}
          {row?.minutesPresent !== null && row?.minutesPresent !== undefined ? (
            <div className="caption-01 mt-carbon-01 text-carbon-gray-60">
              {Math.floor(row.minutesPresent / 60)}h {row.minutesPresent % 60}m on the floor today
              {row.openJobCount > 0 ? ` · ${row.openJobCount} open job(s)` : ''}
            </div>
          ) : null}

          <div className="mt-carbon-04 flex flex-col gap-carbon-02">
            {!onDuty ? (
              <button
                type="button"
                disabled={busy}
                onClick={() => run(() => endpoints.checkIn(), 'Checked in')}
                className="flex items-center gap-carbon-02 border border-border px-carbon-03 py-carbon-02 text-left text-sm hover:bg-carbon-gray-10 disabled:opacity-50"
              >
                <LogIn className="h-3.5 w-3.5" />
                Check in
              </button>
            ) : (
              <>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => run(() => endpoints.availability(!row?.available), row?.available ? 'Marked unavailable' : 'Marked available')}
                  className="flex items-center gap-carbon-02 border border-border px-carbon-03 py-carbon-02 text-left text-sm hover:bg-carbon-gray-10 disabled:opacity-50"
                >
                  {row?.available ? <PauseCircle className="h-3.5 w-3.5" /> : <PlayCircle className="h-3.5 w-3.5" />}
                  {row?.available ? 'Set unavailable' : 'Set available'}
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    run(
                      async () => describeQuit(await endpoints.quitForDay({ reason: 'Left for the day' })),
                      session.role === 'TECHNICIAN' ? 'Shift ended, work reassigned' : 'Checked out',
                    )
                  }
                  className="flex items-center gap-carbon-02 border border-border px-carbon-03 py-carbon-02 text-left text-sm hover:bg-carbon-gray-10 disabled:opacity-50"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  {session.role === 'TECHNICIAN' ? 'End shift and hand over work' : 'Check out'}
                </button>
              </>
            )}
          </div>
          {session.role === 'TECHNICIAN' ? (
            <p className="caption-01 mt-carbon-03 text-carbon-gray-60">
              Ending your shift pauses running timers, frees your bay and puts unfinished jobs back in the queue for the
              floor manager.
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
