/** Works Manager: oversight, attendance, alerts, escalations (PRD §10). */
import { useState } from 'react';
import {
  JOB_BLOCKERS,
  blockLabel,
  formatDateTime,
  formatTime,
  relativeTime,
  stageLabel,
  type SessionUser,
} from '@workshop/shared';
import { endpoints } from '@/lib/api';
import { useAsync, useNotify, usePolling } from '@/components/common';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { InlineLoading } from '@/components/ui/inline-loading';
import { Notification } from '@/components/ui/notification';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Tag } from '@/components/ui/tag';
import { RefreshCw } from 'lucide-react';
import { AttendanceBoard } from '@/components/AttendanceBoard';

export function ManagerScreen({ session, onOpenJob }: { session: SessionUser; onOpenJob: (id: string) => void }) {
  const [tab, setTab] = useState('exceptions');
  const board = useAsync(() => endpoints.board(), [session.centreId]);
  const notifications = useAsync(() => endpoints.notifications(), [session.centreId]);
  usePolling(() => {
    board.reload();
    notifications.reload();
  }, 6000);
  const toast = useNotify();
  const [busy, setBusy] = useState(false);

  const jobs = board.data?.jobs ?? [];
  const technicians = board.data?.technicians ?? [];
  const delayed = jobs.filter((j: any) => j.flags.includes('DELAYED'));
  const unacked = (notifications.data ?? []).filter((n) => n.status !== 'ACKED');

  async function act(fn: () => Promise<unknown>, label: string) {
    setBusy(true);
    try {
      await fn();
      board.reload();
      notifications.reload();
      toast(label, 'success');
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  }

  if (board.loading && !board.data) return <InlineLoading status="active" description="Loading workshop control" />;
  if (board.error) {
    return (
      <Notification variant="error" title="Could not load workshop control">
        {board.error}
      </Notification>
    );
  }

  const byStage = jobs.reduce<Record<string, any[]>>((acc, job: any) => {
    acc[job.stage] = [...(acc[job.stage] ?? []), job];
    return acc;
  }, {});

  return (
    <div className="space-y-carbon-05">
      <header className="flex flex-wrap items-start gap-carbon-03">
        <div>
          <h1 className="heading-04 font-semibold">Workshop control</h1>
          <p className="helper-text-01 text-carbon-gray-60">{session.centreName} · exceptions first, then everything else</p>
        </div>
        <Button
          size="sm"
          variant="ghost"
          className="ml-auto"
          onClick={() => {
            board.reload();
            notifications.reload();
          }}
        >
          <RefreshCw className="mr-2 h-3.5 w-3.5" />
          Refresh
        </Button>
      </header>

      <div className="grid grid-cols-2 gap-carbon-03 lg:grid-cols-4">
        <Metric
          label="Open jobs"
          value={jobs.length}
          hint={`${technicians.filter((t) => t.available).length} technicians available`}
        />
        <Metric label="Delayed" value={delayed.length} hint="Past commitment or threshold" />
        <Metric label="Unacknowledged alerts" value={unacked.length} hint="In-app inbox" />
        <Metric label="Awaiting sync" value={board.data?.pendingSync ?? 0} hint="MSD outbox" />
      </div>

      <Tabs value={tab} onValueChange={setTab}>
        <TabsList>
          <TabsTrigger value="exceptions">Exceptions</TabsTrigger>
          <TabsTrigger value="alerts">Alert inbox ({unacked.length})</TabsTrigger>
          <TabsTrigger value="team">Team &amp; attendance</TabsTrigger>
        </TabsList>

        <TabsContent value="exceptions" className="mt-carbon-04 space-y-carbon-05">
          {delayed.length > 0 ? (
            <Card>
              <CardHeader className="flex-row items-center gap-carbon-03 border-b border-border">
                <CardTitle className="text-carbon-red-60">Delayed jobs</CardTitle>
                <Tag variant="red" size="sm" className="ml-auto">
                  {delayed.length}
                </Tag>
              </CardHeader>
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-border bg-carbon-gray-10 text-left">
                    {['Job', 'Stage', 'Committed', 'Blockers', ''].map((h) => (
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
                  {delayed.map((job: any) => (
                    <tr key={job.id} className="border-b border-border last:border-0 hover:bg-carbon-gray-10">
                      <td className="px-carbon-04 py-carbon-03">
                        <div className="font-mono text-xs">{job.registrationNo}</div>
                        <div className="text-[11px] text-carbon-gray-60">{job.model}</div>
                      </td>
                      <td className="px-carbon-04 py-carbon-03">
                        <Tag variant="blue" size="sm">
                          {stageLabel(job.stage)}
                        </Tag>
                      </td>
                      <td className="px-carbon-04 py-carbon-03 font-semibold tnum text-carbon-red-60">
                        {job.committedPdtIso ? formatTime(job.committedPdtIso) : '—'}
                      </td>
                      <td className="px-carbon-04 py-carbon-03">
                        <div className="flex flex-wrap gap-1">
                          {job.blockers.length > 0 ? (
                            job.blockers.map((b: any) => (
                              <Tag key={b} variant="yellow" size="sm">
                                {blockLabel(b)}
                              </Tag>
                            ))
                          ) : (
                            <span className="text-carbon-gray-50">—</span>
                          )}
                        </div>
                      </td>
                      <td className="px-carbon-04 py-carbon-03 text-right">
                        <Button size="sm" variant="ghost" onClick={() => onOpenJob(job.id)}>
                          Open
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
          ) : null}

          <Card>
            <CardHeader className="border-b border-border">
              <CardTitle>Jobs by stage and age</CardTitle>
            </CardHeader>
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border bg-carbon-gray-10 text-left">
                  {['Stage', 'Jobs', 'Oldest', 'Blockers present'].map((h) => (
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
                {Object.entries(byStage).map(([stage, list]) => {
                  const oldest = list.reduce(
                    (min, j) => (new Date(j.inwardAt) < new Date(min) ? j.inwardAt : min),
                    list[0].inwardAt,
                  );
                  const blockers = Array.from(new Set(list.flatMap((j) => j.blockers)));
                  return (
                    <tr key={stage} className="border-b border-border last:border-0 hover:bg-carbon-gray-10">
                      <td className="px-carbon-04 py-carbon-03">
                        <Tag size="sm">{stageLabel(stage)}</Tag>
                      </td>
                      <td className="px-carbon-04 py-carbon-03 tnum">{list.length}</td>
                      <td className="px-carbon-04 py-carbon-03 tnum text-carbon-gray-60">
                        {relativeTime(oldest, new Date().toISOString())}
                      </td>
                      <td className="px-carbon-04 py-carbon-03">
                        <div className="flex flex-wrap gap-1">
                          {blockers.length > 0 ? (
                            blockers.map((b: any) => (
                              <Tag key={b} variant="yellow" size="sm">
                                {blockLabel(b)}
                              </Tag>
                            ))
                          ) : (
                            <span className="text-carbon-gray-50">—</span>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </Card>

          <Card>
            <CardContent className="pt-carbon-05">
              <div className="label-01 mb-carbon-03 font-semibold uppercase tracking-wide text-carbon-gray-60">
                Blocked jobs by reason
              </div>
              <div className="flex flex-wrap gap-carbon-02">
                {JOB_BLOCKERS.map((blocker) => {
                  const count = jobs.filter((j: any) => j.blockers.includes(blocker)).length;
                  return (
                    <Tag key={blocker} variant={count > 0 ? 'yellow' : 'gray'}>
                      {blockLabel(blocker)} · {count}
                    </Tag>
                  );
                })}
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="alerts" className="mt-carbon-04 space-y-carbon-03">
          {(notifications.data ?? []).length === 0 ? (
            <Notification variant="info">No alerts in the inbox.</Notification>
          ) : (
            (notifications.data ?? []).map((n) => (
              <Card key={n.id} className={n.status === 'ACKED' ? 'opacity-60' : undefined}>
                <CardContent className="pt-carbon-05">
                  <div className="flex flex-wrap items-center gap-carbon-03">
                    <span className="text-sm font-semibold">{n.title}</span>
                    <div className="ml-auto flex items-center gap-carbon-02">
                      <Tag size="sm" variant={n.channel === 'WHATSAPP' ? 'green' : n.channel === 'SMS' ? 'teal' : 'gray'}>
                        {n.channel}
                      </Tag>
                      <Tag size="sm" variant={n.status === 'ACKED' ? 'gray' : 'yellow'}>
                        {n.status}
                      </Tag>
                    </div>
                  </div>
                  <p className="mt-carbon-02 text-sm text-carbon-gray-70">{n.body}</p>
                  <div className="mt-carbon-03 flex flex-wrap items-center gap-carbon-03">
                    <span className="caption-01 text-carbon-gray-60">{formatDateTime(n.createdAt)}</span>
                    <div className="ml-auto flex gap-carbon-02">
                      {n.jobId ? (
                        <Button size="sm" variant="ghost" onClick={() => onOpenJob(n.jobId)}>
                          Open job
                        </Button>
                      ) : null}
                      {n.status !== 'ACKED' ? (
                        <Button
                          size="sm"
                          variant="tertiary"
                          disabled={busy}
                          onClick={() => act(() => endpoints.ackNotification(n.id), 'Acknowledged')}
                        >
                          Acknowledge
                        </Button>
                      ) : null}
                    </div>
                  </div>
                </CardContent>
              </Card>
            ))
          )}
        </TabsContent>

        <TabsContent value="team" className="mt-carbon-04">
          <AttendanceBoard centreId={session.centreId} canAct userId={session.userId} />
        </TabsContent>
      </Tabs>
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
