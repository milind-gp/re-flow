/** Live workshop board: kanban by stage with blockers surfaced. */
import { useMemo } from 'react';
import {
  JOB_BLOCKERS,
  OPEN_STAGES,
  blockLabel,
  formatTime,
  priorityLabel,
  relativeTime,
  stageLabel,
  type JobBlocker,
  type SessionUser,
} from '@workshop/shared';
import { cn } from '@/lib/utils';
import { endpoints } from '@/lib/api';
import { useAsync, usePolling } from '@/components/common';
import { Button } from '@/components/ui/button';
import { InlineLoading } from '@/components/ui/inline-loading';
import { Notification } from '@/components/ui/notification';
import { Tag } from '@/components/ui/tag';
import { RefreshCw } from 'lucide-react';

const PRIORITY_BORDER: Record<string, string> = {
  HIGH: 'border-l-carbon-red-60',
  MEDIUM: 'border-l-carbon-yellow-30',
  LOW: 'border-l-carbon-green-60',
};

export function LiveBoardScreen({
  session,
  onOpenJob,
}: {
  session: SessionUser;
  onOpenJob: (jobId: string) => void;
}) {
  const state = useAsync(() => endpoints.board(), [session.centreId]);
  usePolling(state.reload, 4000);

  const jobs = state.data?.jobs ?? [];
  const columns = useMemo(
    () => OPEN_STAGES.map((stage) => ({ stage, jobs: jobs.filter((j: any) => j.stage === stage) })),
    [jobs],
  );

  const delayed = jobs.filter((j: any) => j.flags.includes('DELAYED'));
  const blocked = jobs.filter((j: any) => j.blockers.length > 0);
  const pendingSync = state.data?.pendingSync ?? 0;
  const nowIso = new Date().toISOString();

  if (state.loading && !state.data) {
    return (
      <div className="flex h-full items-center justify-center">
        <InlineLoading status="active" description="Loading the workshop board" />
      </div>
    );
  }
  if (state.error) {
    return (
      <div className="p-carbon-05">
        <Notification variant="error" title="Could not load the board">
          {state.error}
        </Notification>
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col">
      {/* Summary band */}
      <div className="shrink-0 border-b border-border bg-background px-carbon-05 py-carbon-04">
        <div className="flex flex-wrap items-center gap-carbon-03">
          <div>
            <h1 className="heading-04 font-semibold">Live workshop board</h1>
            <p className="helper-text-01 text-carbon-gray-60">
              {session.centreName} · {jobs.length} open jobs · updated {formatTime(nowIso)}
            </p>
          </div>
          <Button size="sm" variant="ghost" className="ml-auto" onClick={state.reload}>
            <RefreshCw className="mr-2 h-3.5 w-3.5" />
            Refresh
          </Button>
        </div>

        <div className="mt-carbon-04 grid grid-cols-2 gap-carbon-03 lg:grid-cols-4">
          <Metric
            label="Open jobs"
            value={jobs.length}
            hint={`${columns.find((c) => c.stage === 'IN_PROGRESS')?.jobs.length ?? 0} in progress`}
          />
          <Metric label="Blocked" value={blocked.length} hint="Waiting on a blocker" />
          <Metric label="Delayed" value={delayed.length} hint="Past commitment or threshold" />
          <Metric
            label="Bays free"
            value={`${state.data?.bays.filter((b) => b.status === 'FREE').length ?? 0}/${state.data?.bays.length ?? 0}`}
            hint="Excludes wash bays"
          />
        </div>

        <div className="mt-carbon-04 flex flex-wrap items-center gap-carbon-02">
          <span className="label-01 font-semibold uppercase tracking-wide text-carbon-gray-60">Blockers</span>
          {JOB_BLOCKERS.map((blocker) => {
            const count = blocked.filter((j: any) => j.blockers.includes(blocker)).length;
            return (
              <Tag key={blocker} variant={count > 0 ? 'yellow' : 'gray'} size="sm">
                {blockLabel(blocker)} · {count}
              </Tag>
            );
          })}
          {pendingSync > 0 ? (
            <Tag variant="blue" size="sm">
              {pendingSync} awaiting sync
            </Tag>
          ) : null}
        </div>
      </div>

      {/* Kanban */}
      <div className="scroll-x-hidden flex flex-1 items-start gap-carbon-03 p-carbon-05">
        {columns.map((col) => (
          <div key={col.stage} className="flex w-[220px] shrink-0 flex-col gap-carbon-02">
            <div className="sticky top-0 z-10 flex items-center gap-2 bg-card px-carbon-02 py-carbon-02">
              <span className="label-01 font-semibold uppercase tracking-wide text-carbon-gray-60">
                {stageLabel(col.stage)}
              </span>
              <span className="ml-auto bg-carbon-gray-20 px-1.5 text-[10px] font-semibold text-carbon-gray-70">
                {col.jobs.length}
              </span>
            </div>
            {col.jobs.map((job: any) => (
              <button
                key={job.id}
                onClick={() => onOpenJob(job.id)}
                className={cn(
                  'border border-border border-l-4 bg-background p-carbon-03 text-left transition-colors',
                  'hover:bg-carbon-gray-10 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
                  PRIORITY_BORDER[job.priority] ?? 'border-l-carbon-gray-40',
                )}
              >
                <div className="flex items-center gap-1">
                  <span className="font-mono text-xs font-semibold">{job.registrationNo}</span>
                  {job.fastTrack ? (
                    <span title="Appointment fast-track" className="text-[9px] text-carbon-yellow-40">
                      ⚡
                    </span>
                  ) : null}
                </div>
                <div className="truncate text-[11px] text-carbon-gray-60">{job.model}</div>
                <div className="mt-carbon-02 flex flex-wrap items-center gap-1">
                  <span
                    className={cn(
                      'text-[9px] font-bold uppercase tracking-wide',
                      job.priority === 'HIGH'
                        ? 'text-carbon-red-60'
                        : job.priority === 'MEDIUM'
                          ? 'text-carbon-yellow-60'
                          : 'text-carbon-green-60',
                    )}
                  >
                    {priorityLabel(job.priority)}
                  </span>
                  {job.blockers.slice(0, 1).map((b: JobBlocker) => (
                    <Tag key={b} variant="yellow" size="sm">
                      {blockLabel(b)}
                    </Tag>
                  ))}
                  {job.flags.includes('DELAYED') ? (
                    <Tag variant="red" size="sm">
                      Delayed
                    </Tag>
                  ) : null}
                  {job.flags.includes('SYNC_PENDING') ? (
                    <Tag variant="blue" size="sm">
                      Sync
                    </Tag>
                  ) : null}
                </div>
                <div className="mt-carbon-02 flex items-center justify-between">
                  <span className="text-[9.5px] text-carbon-gray-50">{relativeTime(job.inwardAt, nowIso)}</span>
                  {job.committedPdtIso ? (
                    <span
                      className={cn(
                        'text-[9.5px] font-semibold tnum',
                        new Date(job.committedPdtIso) < new Date() ? 'text-carbon-red-60' : 'text-carbon-gray-60',
                      )}
                    >
                      PDT {formatTime(job.committedPdtIso)}
                    </span>
                  ) : null}
                </div>
              </button>
            ))}
            {col.jobs.length === 0 ? (
              <div className="px-carbon-02 text-[10.5px] text-carbon-gray-40">—</div>
            ) : null}
          </div>
        ))}
      </div>
    </div>
  );
}

function Metric({ label, value, hint }: { label: string; value: string | number; hint: string }) {
  return (
    <div className="border-l-2 border-carbon-blue-60 bg-carbon-gray-10 px-carbon-04 py-carbon-03">
      <div className="label-01 font-semibold uppercase tracking-wide text-carbon-gray-60">{label}</div>
      <div className="text-2xl font-semibold leading-tight tnum">{value}</div>
      <div className="helper-text-01 text-carbon-gray-60">{hint}</div>
    </div>
  );
}
