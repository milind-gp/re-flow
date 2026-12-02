/**
 * Attendance for the whole floor. Everyone sees the roster they are allowed to
 * see; the floor and works manager can act on anyone's row.
 */
import { useState } from 'react';
import { ROLE_LABELS, formatTime, type Role } from '@workshop/shared';
import { endpoints, type AttendanceRow, type QuitForDayResult } from '@/lib/api';
import { useAsync, useNotify, usePolling } from '@/components/common';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { InlineLoading } from '@/components/ui/inline-loading';
import { Notification } from '@/components/ui/notification';
import { Tag } from '@/components/ui/tag';
import { cn } from '@/lib/utils';

function statusOf(row: AttendanceRow): { label: string; variant: 'green' | 'yellow' | 'red' | 'gray' } {
  if (row.staleShift) return { label: 'Unclosed shift', variant: 'yellow' };
  if (!row.checkedIn) return { label: row.checkOutAt ? 'Left for the day' : 'Not checked in', variant: 'gray' };
  if (row.onBreak) return { label: 'On break', variant: 'yellow' };
  if (!row.available) return { label: 'Unavailable', variant: 'red' };
  return { label: 'On duty', variant: 'green' };
}

function describeQuit(result: QuitForDayResult): string {
  const parts: string[] = [];
  if (result.reassignedJobs.length > 0) {
    parts.push(`${result.reassignedJobs.length} handed to another technician`);
  }
  if (result.queuedJobs.length > 0) parts.push(`${result.queuedJobs.length} waiting in the assignment queue`);
  if (result.releasedJobs.length > 0) parts.push(`${result.releasedJobs.length} bay(s) released`);
  if (result.pausedJobs.length > 0) parts.push(`${result.pausedJobs.length} running timer(s) stopped`);
  return parts.length > 0 ? parts.join(', ') : 'No live work was open';
}

export function AttendanceBoard({
  centreId,
  role,
  canAct,
  userId,
  compact,
}: {
  centreId: string;
  role?: Role;
  canAct: boolean;
  userId?: string;
  compact?: boolean;
}) {
  const roster = useAsync(() => endpoints.attendance(centreId, role), [centreId, role]);
  usePolling(roster.reload, 8000);
  const toast = useNotify();
  const [busyId, setBusyId] = useState<string | null>(null);

  const rows = roster.data?.roster ?? [];
  const manageable = canAct && (roster.data?.canManage ?? false);

  async function act(row: AttendanceRow, action: 'checkIn' | 'checkOut' | 'availability') {
    setBusyId(row.userId);
    try {
      if (action === 'checkIn') {
        await endpoints.checkIn(row.userId);
        toast(`${row.name} checked in`, 'success');
      } else if (action === 'checkOut') {
        const result = await endpoints.quitForDay({ userId: row.userId });
        toast(`${row.name}: ${describeQuit(result)}`, result.queuedJobs.length > 0 ? 'warning' : 'success');
      } else {
        await endpoints.availability(!row.available, row.userId);
        toast(`${row.name} marked ${row.available ? 'unavailable' : 'available'}`, 'info');
      }
      roster.reload();
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setBusyId(null);
    }
  }

  if (roster.loading && !roster.data) return <InlineLoading status="active" description="Loading attendance" />;
  if (roster.error) {
    return (
      <Notification variant="error" title="Could not load attendance">
        {roster.error}
      </Notification>
    );
  }

  const present = rows.filter((r) => r.checkedIn).length;

  return (
    <Card>
      <CardHeader className="flex-row flex-wrap items-center gap-carbon-03 border-b border-border">
        <CardTitle>{compact ? 'Who is on the floor' : 'Attendance'}</CardTitle>
        <span className="ml-auto caption-01 text-carbon-gray-60">
          {present} of {rows.length} present
        </span>
      </CardHeader>
      {rows.length === 0 ? (
        <CardContent className="text-sm text-carbon-gray-60">No employees are listed for this centre.</CardContent>
      ) : compact ? (
        // The consultant rail is only 320px wide, so the full eight-column table
        // would need sideways scrolling to read one person. Stack the same facts.
        <div className="divide-y divide-border">
          {rows.map((row) => {
            const status = statusOf(row);
            const isMe = row.userId === userId;
            return (
              <div key={row.userId} className={cn('px-carbon-04 py-carbon-03', isMe && 'bg-carbon-blue-10')}>
                <div className="flex items-start gap-carbon-02">
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-medium">
                      {row.name}
                      {isMe ? <span className="ml-2 text-[10px] uppercase text-carbon-blue-70">you</span> : null}
                    </div>
                    <div className="truncate text-[11px] text-carbon-gray-60">
                      {ROLE_LABELS[row.role]}
                      {row.employeeCode ? ` · ${row.employeeCode}` : ''}
                    </div>
                  </div>
                  <Tag size="sm" variant={status.variant}>
                    {status.label}
                  </Tag>
                </div>
                <div className="mt-carbon-02 flex flex-wrap items-center gap-x-carbon-03 gap-y-1 text-[11px] text-carbon-gray-60">
                  <span className="tnum">in {row.checkInAt ? formatTime(row.checkInAt) : '—'}</span>
                  <span className="tnum">
                    {row.minutesPresent === null
                      ? 'on floor —'
                      : `on floor ${Math.floor(row.minutesPresent / 60)}h ${row.minutesPresent % 60}m`}
                  </span>
                  <span className="tnum">
                    {row.openJobCount} job{row.openJobCount === 1 ? '' : 's'}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border bg-carbon-gray-10 text-left">
                {['Employee', 'Role', 'Status', 'In', 'Out', 'Time on floor', 'Jobs', ''].map((h) => (
                  <th
                    key={h}
                    className="px-carbon-04 py-carbon-03 text-[10px] font-semibold uppercase tracking-wide text-carbon-gray-60"
                  >
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const status = statusOf(row);
                const isMe = row.userId === userId;
                const mayTouch = manageable && (row.role === 'TECHNICIAN' || isMe);
                return (
                  <tr
                    key={row.userId}
                    className={cn(
                      'border-b border-border last:border-0 hover:bg-carbon-gray-10',
                      isMe && 'bg-carbon-blue-10',
                    )}
                  >
                    <td className="px-carbon-04 py-carbon-03">
                      <div className="text-sm font-medium">
                        {row.name}
                        {isMe ? <span className="ml-2 text-[10px] uppercase text-carbon-blue-70">you</span> : null}
                      </div>
                      <div className="font-mono text-[11px] text-carbon-gray-60">{row.employeeCode ?? '—'}</div>
                    </td>
                    <td className="px-carbon-04 py-carbon-03 text-xs text-carbon-gray-70">{ROLE_LABELS[row.role]}</td>
                    <td className="px-carbon-04 py-carbon-03">
                      <Tag size="sm" variant={status.variant}>
                        {status.label}
                      </Tag>
                    </td>
                    <td className="px-carbon-04 py-carbon-03 font-mono text-xs tnum text-carbon-gray-70">
                      {row.checkInAt ? formatTime(row.checkInAt) : '—'}
                    </td>
                    <td className="px-carbon-04 py-carbon-03 font-mono text-xs tnum text-carbon-gray-70">
                      {row.checkOutAt ? formatTime(row.checkOutAt) : '—'}
                    </td>
                    <td className="px-carbon-04 py-carbon-03 tnum text-carbon-gray-70">
                      {row.minutesPresent === null ? '—' : `${Math.floor(row.minutesPresent / 60)}h ${row.minutesPresent % 60}m`}
                    </td>
                    <td className="px-carbon-04 py-carbon-03 tnum">{row.openJobCount}</td>
                    <td className="px-carbon-04 py-carbon-03 text-right">
                      {mayTouch ? (
                        <div className="flex justify-end gap-carbon-02">
                          {!row.checkedIn ? (
                            <Button
                              size="sm"
                              variant="ghost"
                              disabled={busyId === row.userId}
                              onClick={() => act(row, 'checkIn')}
                            >
                              {row.staleShift ? 'Start today' : 'Check in'}
                            </Button>
                          ) : (
                            <>
                              <Button
                                size="sm"
                                variant="ghost"
                                disabled={busyId === row.userId}
                                onClick={() => act(row, 'availability')}
                              >
                                {row.available ? 'Set unavailable' : 'Set available'}
                              </Button>
                              <Button
                                size="sm"
                                variant="tertiary"
                                disabled={busyId === row.userId}
                                onClick={() => act(row, 'checkOut')}
                              >
                                {row.role === 'TECHNICIAN' ? 'End shift' : 'Check out'}
                              </Button>
                            </>
                          )}
                        </div>
                      ) : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}
