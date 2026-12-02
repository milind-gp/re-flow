/** Platform Admin: integrations, chaos simulation, audit and data reset. */
import { useState } from 'react';
import { formatDateTime, formatTime, type SessionUser } from '@workshop/shared';
import { endpoints } from '@/lib/api';
import { useAsync, useNotify } from '@/components/common';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { InlineLoading } from '@/components/ui/inline-loading';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Notification } from '@/components/ui/notification';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Tag } from '@/components/ui/tag';
import { RefreshCw } from 'lucide-react';

export function AdminScreen({ session, onOpenJob }: { session: SessionUser; onOpenJob: (id: string) => void }) {
  const [tab, setTab] = useState('controls');
  const msd = useAsync(() => endpoints.msd(), []);
  const audit = useAsync(() => endpoints.audit(), [session.centreId]);
  const toast = useNotify();
  const [busy, setBusy] = useState(false);
  const [clockOffset, setClockOffset] = useState(0);

  const controls = msd.data?.controls;

  async function toggle(key: string, value: boolean) {
    setBusy(true);
    try {
      await endpoints.setControls({ [key]: String(value) });
      msd.reload();
      toast(`${key.replace(/_/g, ' ')} set to ${value}`, 'success');
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  }

  async function applyClock(minutes: number) {
    setBusy(true);
    try {
      await endpoints.setClock(minutes);
      setClockOffset(minutes);
      toast(`Simulated clock shifted by ${minutes} minutes`, 'success');
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  }

  async function drain() {
    setBusy(true);
    try {
      const result = await endpoints.drainOutbox();
      msd.reload();
      toast(`Processed ${result.processed}, confirmed ${result.confirmed}`, 'success');
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  }

  if (msd.loading && !msd.data) return <InlineLoading status="active" description="Loading integration state" />;
  if (msd.error) {
    return (
      <Notification variant="error" title="Could not load integration state">
        {msd.error}
      </Notification>
    );
  }

  const pending = (msd.data?.outbox ?? []).filter((m) => ['PENDING', 'RETRY'].includes(m.state));
  const failed = (msd.data?.outbox ?? []).filter((m) => m.state === 'FAILED');

  return (
    <div className="space-y-carbon-05">
      <header className="flex flex-wrap items-start gap-carbon-03">
        <div>
          <h1 className="heading-04 font-semibold">Integrations &amp; simulation</h1>
          <p className="helper-text-01 text-carbon-gray-60">
            Everything external is simulated. Use these controls to demonstrate failure handling during a walkthrough.
          </p>
        </div>
        <Tag variant="yellow" className="ml-auto">
          Demo only
        </Tag>
      </header>

      <div className="grid grid-cols-2 gap-carbon-03 lg:grid-cols-4">
        <Metric label="Outbox pending" value={pending.length} hint="Awaiting delivery to MSD" />
        <Metric label="Outbox failed" value={failed.length} hint="Needs the support queue" />
        <Metric label="MSD job cards" value={msd.data?.jobCards.length ?? 0} hint="Simulated system of record" />
        <Metric label="Audit events" value={audit.data?.length ?? 0} hint="Append-only" />
      </div>

      <Tabs value={tab} onValueChange={setTab}>
        <TabsList>
          <TabsTrigger value="controls">Simulation controls</TabsTrigger>
          <TabsTrigger value="audit">Audit trail ({audit.data?.length ?? 0})</TabsTrigger>
          <TabsTrigger value="data">Demo data</TabsTrigger>
        </TabsList>

        <TabsContent value="controls" className="mt-carbon-04 space-y-carbon-05">
          <div className="grid grid-cols-1 gap-carbon-05 lg:grid-cols-2">
            <Card>
              <CardHeader className="flex-row items-center gap-2 border-b border-border">
                <CardTitle>MSD 365 failure simulation</CardTitle>
              </CardHeader>
              <CardContent className="space-y-carbon-04 pt-carbon-05">
                <Toggle
                  id="msd-outage"
                  checked={controls?.msdOutage ?? false}
                  disabled={busy}
                  onChange={(v) => toggle('msd_outage', v)}
                  label="Outage"
                  hint="Floor actions keep working and stay queued. Jobs show sync pending."
                />
                <Toggle
                  id="msd-reject"
                  checked={controls?.msdRejectWrites ?? false}
                  disabled={busy}
                  onChange={(v) => toggle('msd_reject_writes', v)}
                  label="Reject writes"
                  hint="Writes fail permanently and land in the support queue."
                />
                <Toggle
                  id="msd-timeout"
                  checked={controls?.timeoutAfterSuccess ?? false}
                  disabled={busy}
                  onChange={(v) => toggle('msd_timeout_after_success', v)}
                  label="Timeout after success"
                  hint="The write lands but the response is lost. Replay must not duplicate the record."
                />
                <div className="border-t border-border pt-carbon-04">
                  <Button size="sm" variant="tertiary" disabled={busy} onClick={drain}>
                    <RefreshCw className="mr-2 h-3.5 w-3.5" />
                    Process outbox now
                  </Button>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="border-b border-border">
                <CardTitle>External events &amp; clock</CardTitle>
              </CardHeader>
              <CardContent className="space-y-carbon-04 pt-carbon-05">
                <p className="text-sm text-carbon-gray-60">
                  Simulate a change made directly in MSD, or move the app clock to test delay and PDT thresholds.
                </p>
                <div>
                  <Label htmlFor="clock-offset" className="label-01 mb-carbon-02 block font-semibold text-carbon-gray-70">
                    Simulated clock offset (minutes)
                  </Label>
                  <div className="flex flex-wrap items-end gap-carbon-03">
                    <Input
                      id="clock-offset"
                      type="number"
                      className="w-28"
                      value={clockOffset}
                      onChange={(e) => setClockOffset(Number(e.target.value))}
                    />
                    <Button size="sm" disabled={busy} onClick={() => applyClock(clockOffset)}>
                      Apply
                    </Button>
                    {[60, 240, 1440].map((m) => (
                      <Button key={m} size="sm" variant="ghost" disabled={busy} onClick={() => applyClock(m)}>
                        +{m / 60}h
                      </Button>
                    ))}
                  </div>
                </div>
                <p className="caption-01 text-carbon-gray-60">
                  External cancellation and committed-PDT edits can be triggered from a job's drawer. Both are recorded
                  as inbound MSD events in the sync log.
                </p>
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader className="flex-row items-center gap-2 border-b border-border">
              <CardTitle>Latest outbox activity</CardTitle>
            </CardHeader>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-border bg-carbon-gray-10 text-left">
                    {['Job', 'Operation', 'State', 'Attempts', 'Error'].map((h) => (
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
                  {(msd.data?.outbox ?? []).slice(0, 12).map((msg) => (
                    <tr key={msg.id} className="border-b border-border last:border-0 hover:bg-carbon-gray-10">
                      <td className="px-carbon-04 py-carbon-03 font-mono text-[11px]">{msg.job_card_no ?? '—'}</td>
                      <td className="px-carbon-04 py-carbon-03 font-mono text-[11px]">{msg.operation}</td>
                      <td className="px-carbon-04 py-carbon-03">
                        <Tag
                          size="sm"
                          variant={
                            msg.state === 'CONFIRMED'
                              ? 'green'
                              : msg.state === 'FAILED'
                                ? 'red'
                                : msg.state === 'RETRY'
                                  ? 'yellow'
                                  : 'gray'
                          }
                        >
                          {msg.state}
                        </Tag>
                      </td>
                      <td className="px-carbon-04 py-carbon-03 tnum">{msg.attempts}</td>
                      <td className="px-carbon-04 py-carbon-03 text-[11px] text-carbon-gray-60">
                        {msg.last_error ?? '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        </TabsContent>

        <TabsContent value="audit" className="mt-carbon-04">
          {(audit.data ?? []).length === 0 ? (
            <Notification variant="info">No audit events yet.</Notification>
          ) : (
            <Card>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-border bg-carbon-gray-10 text-left">
                      {['At', 'Actor', 'Action', 'Entity', 'Reason', ''].map((h) => (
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
                    {(audit.data ?? []).map((event) => (
                      <tr key={event.id} className="border-b border-border last:border-0 hover:bg-carbon-gray-10">
                        <td className="whitespace-nowrap px-carbon-04 py-carbon-03 text-[11px] tnum text-carbon-gray-60">
                          {formatDateTime(event.at)}
                        </td>
                        <td className="px-carbon-04 py-carbon-03 text-xs">{event.actorLabel}</td>
                        <td className="px-carbon-04 py-carbon-03 font-mono text-[11px]">{event.action}</td>
                        <td className="px-carbon-04 py-carbon-03 font-mono text-[11px] text-carbon-gray-60">
                          {event.entity}
                        </td>
                        <td className="px-carbon-04 py-carbon-03 text-[11px] text-carbon-gray-60">
                          {event.reason ?? '—'}
                        </td>
                        <td className="px-carbon-04 py-carbon-03 text-right">
                          {event.jobId ? (
                            <Button size="sm" variant="ghost" onClick={() => onOpenJob(event.jobId)}>
                              Open
                            </Button>
                          ) : null}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          )}
        </TabsContent>

        <TabsContent value="data" className="mt-carbon-04">
          <Card>
            <CardHeader className="border-b border-border">
              <CardTitle>Demo dataset</CardTitle>
            </CardHeader>
            <CardContent className="space-y-carbon-04 pt-carbon-05">
              <p className="text-sm text-carbon-gray-60">
                Two service centres, 44 SAP material records with bin locations, jobs in every lifecycle stage,
                appointment history and enough completed labour to activate the PDT history factor.
              </p>
              <div className="grid grid-cols-1 gap-carbon-03 sm:grid-cols-3">
                <Field label="Centre" value={session.centreName} />
                <Field label="Simulated time" value={formatTime(new Date().toISOString())} />
                <Field label="Clock offset" value={`${clockOffset} min`} />
              </div>
              <p className="caption-01 text-carbon-gray-60">
                To rebuild the dataset, run <span className="font-mono">npm run reset</span> in the repository root. No
                real customer, vehicle, staff or payment data is ever used.
              </p>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}

function Toggle({
  id,
  checked,
  disabled,
  onChange,
  label,
  hint,
}: {
  id: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (value: boolean) => void;
  label: string;
  hint: string;
}) {
  return (
    <div className="flex items-start gap-carbon-03">
      <Checkbox
        id={id}
        checked={checked}
        disabled={disabled}
        onCheckedChange={(value) => onChange(Boolean(value))}
        className="mt-0.5"
      />
      <Label htmlFor={id} className="cursor-pointer">
        <span className="block text-sm font-medium">{label}</span>
        <span className="block text-xs font-normal text-carbon-gray-60">{hint}</span>
      </Label>
    </div>
  );
}

function Metric({ label, value, hint }: { label: string; value: string | number; hint: string }) {
  return (
    <div className="border-l-2 border-carbon-purple-60 bg-carbon-gray-10 px-carbon-04 py-carbon-03">
      <div className="label-01 font-semibold uppercase tracking-wide text-carbon-gray-60">{label}</div>
      <div className="text-2xl font-semibold leading-tight tnum">{value}</div>
      <div className="helper-text-01 text-carbon-gray-60">{hint}</div>
    </div>
  );
}

function Field({ label, value }: { label: string; value: string }) {
  return (
    <div className="bg-carbon-gray-10 px-carbon-04 py-carbon-03">
      <div className="label-01 font-semibold uppercase tracking-wide text-carbon-gray-60">{label}</div>
      <div className="text-sm">{value}</div>
    </div>
  );
}
