/** MSD 365 Live Mirror (AUDIT_ADDENDUM §2.2). */
import { useState } from 'react';
import { formatDateTime, formatInr, formatTime } from '@workshop/shared';
import { endpoints } from '@/lib/api';
import { useAsync, useNotify } from '@/components/common';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { InlineLoading } from '@/components/ui/inline-loading';
import { Label } from '@/components/ui/label';
import { Notification } from '@/components/ui/notification';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Tag } from '@/components/ui/tag';
import { Tearsheet, TearsheetBody, TearsheetContent, TearsheetFooter, TearsheetHeader, TearsheetTitle } from '@/components/ui/tearsheet';
import { RefreshCw } from 'lucide-react';

type TabId = 'cards' | 'outbox' | 'sync' | 'chaos';

export function MsdDrawer({ onClose }: { onClose: () => void }) {
  const [tab, setTab] = useState<TabId>('cards');
  const [selected, setSelected] = useState<string | null>(null);
  const state = useAsync(() => endpoints.msd(), []);
  const toast = useNotify();
  const [busy, setBusy] = useState(false);

  const controls = state.data?.controls;

  async function toggle(key: string, value: boolean) {
    setBusy(true);
    try {
      await endpoints.setControls({ [key]: String(value) });
      state.reload();
      toast(`${key.replace(/_/g, ' ')} → ${value ? 'on' : 'off'}`, 'success');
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
      state.reload();
      toast(`Processed ${result.processed} message(s), ${result.confirmed} confirmed`, 'success');
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  }

  const pending = (state.data?.outbox ?? []).filter((m) => ['PENDING', 'RETRY'].includes(m.state));

  return (
    <Tearsheet open onOpenChange={(open) => !open && onClose()}>
      <TearsheetContent size="full">
        <TearsheetHeader>
          <TearsheetTitle>MSD 365 Live Mirror</TearsheetTitle>
          <Button size="sm" variant="ghost" onClick={state.reload} disabled={state.loading}>
            <RefreshCw className="mr-2 h-3.5 w-3.5" />
            Refresh
          </Button>
        </TearsheetHeader>

        <TearsheetBody>
          <div className="mb-carbon-04 flex flex-wrap items-center gap-carbon-03">
            <Tag variant="yellow">Simulated</Tag>
            <span className="text-xs text-carbon-gray-60">
              Every write from Smart Workshop lands here through the transactional outbox.
            </span>
          </div>

          <Tabs value={tab} onValueChange={(v) => setTab(v as TabId)}>
            <TabsList>
              <TabsTrigger value="cards">Job cards ({state.data?.jobCards.length ?? 0})</TabsTrigger>
              <TabsTrigger value="outbox">Outbox ({state.data?.outbox.length ?? 0})</TabsTrigger>
              <TabsTrigger value="sync">Sync log ({state.data?.syncLog.length ?? 0})</TabsTrigger>
              <TabsTrigger value="chaos">Chaos controls</TabsTrigger>
            </TabsList>

            <TabsContent value="cards" className="mt-carbon-04">
              {state.loading && !state.data ? <InlineLoading status="active" /> : null}
              {state.data ? (
                <div className="overflow-x-auto border border-border">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-border bg-carbon-gray-10 text-left">
                        {['Job card', 'Vehicle', 'Status', 'Technician', 'Bay', 'Committed PDT', 'Estimate'].map((h, i) => (
                          <th
                            key={h}
                            className={`whitespace-nowrap px-carbon-04 py-carbon-03 text-[10px] font-semibold uppercase tracking-wide text-carbon-gray-60 ${
                              i === 6 ? 'text-right' : ''
                            }`}
                          >
                            {h}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {state.data.jobCards.slice(0, 40).map((card) => (
                        <tr
                          key={card.jobCardNo}
                          onClick={() => setSelected(card.jobCardNo)}
                          className="cursor-pointer border-b border-border last:border-0 hover:bg-carbon-blue-10"
                        >
                          <td className="whitespace-nowrap px-carbon-04 py-carbon-03 font-mono text-[11px]">{card.jobCardNo}</td>
                          <td className="px-carbon-04 py-carbon-03">
                            <div className="font-mono text-[11px]">{card.registrationNo}</div>
                            <div className="text-[10px] text-carbon-gray-60">{card.model}</div>
                          </td>
                          <td className="px-carbon-04 py-carbon-03">
                            <Tag
                              size="sm"
                              variant={
                                card.status === 'CLOSED'
                                  ? 'gray'
                                  : card.status === 'CANCELLED'
                                    ? 'red'
                                    : 'blue'
                              }
                            >
                              {card.status}
                            </Tag>
                          </td>
                          <td className="px-carbon-04 py-carbon-03 text-carbon-gray-60">{card.assignedTechnician ?? '—'}</td>
                          <td className="px-carbon-04 py-carbon-03 font-mono text-[11px] text-carbon-gray-60">
                            {card.bayCode ?? '—'}
                          </td>
                          <td className="px-carbon-04 py-carbon-03 tnum">{card.committedPdt ? formatTime(card.committedPdt) : '—'}</td>
                          <td className="px-carbon-04 py-carbon-03 text-right tnum">{formatInr(card.estimatePaise)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : null}
            </TabsContent>

            <TabsContent value="outbox" className="mt-carbon-04">
              <div className="mb-carbon-03 flex flex-wrap items-center gap-carbon-03">
                <span className="text-xs text-carbon-gray-60">
                  Per-job ordering is enforced; retries use backoff 5s → 30s → 2m → 10m → 1h.
                </span>
                <Button size="sm" variant="ghost" className="ml-auto" onClick={drain} disabled={busy}>
                  Process now
                </Button>
              </div>
              {state.data && state.data.outbox.length > 0 ? (
                <div className="overflow-x-auto border border-border">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-border bg-carbon-gray-10 text-left">
                        {['Job', 'Operation', 'State', 'Attempts', 'Last error', 'Created'].map((h) => (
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
                      {state.data.outbox.map((msg) => (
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
                          <td className="max-w-[190px] px-carbon-04 py-carbon-03 text-[11px] text-carbon-gray-60">
                            {msg.last_error ?? '—'}
                          </td>
                          <td className="px-carbon-04 py-carbon-03 text-[11px] tnum text-carbon-gray-60">{formatTime(msg.created_at)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <Notification variant="info">No outbox messages yet. Run a floor action to create one.</Notification>
              )}
            </TabsContent>

            <TabsContent value="sync" className="mt-carbon-04">
              <div className="overflow-x-auto border border-border">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-border bg-carbon-gray-10 text-left">
                      {['At', 'Direction', 'Operation', 'Job card', 'Result'].map((h) => (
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
                    {(state.data?.syncLog ?? []).map((log) => (
                      <tr key={log.id} className="border-b border-border last:border-0 hover:bg-carbon-gray-10">
                        <td className="whitespace-nowrap px-carbon-04 py-carbon-03 text-[11px] tnum text-carbon-gray-60">
                          {formatDateTime(log.at)}
                        </td>
                        <td className="px-carbon-04 py-carbon-03">
                          <Tag size="sm" variant={log.direction === 'INBOUND' ? 'teal' : 'gray'}>
                            {log.direction}
                          </Tag>
                        </td>
                        <td className="px-carbon-04 py-carbon-03 font-mono text-[11px]">{log.operation}</td>
                        <td className="px-carbon-04 py-carbon-03 font-mono text-[11px]">{log.job_card_no ?? '—'}</td>
                        <td className="px-carbon-04 py-carbon-03 text-[11px] text-carbon-gray-60">{log.result}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </TabsContent>

            <TabsContent value="chaos" className="mt-carbon-04 space-y-carbon-05">
              <div className="border border-border">
                <div className="border-b border-border bg-carbon-gray-10 px-carbon-05 py-carbon-03">
                  <h3 className="text-sm font-semibold">Integration failure simulation</h3>
                  <p className="mt-1 text-xs text-carbon-gray-60">
                    Use these to demonstrate that floor work continues during an MSD outage and replays without
                    duplicates.
                  </p>
                </div>
                <div className="space-y-carbon-04 p-carbon-05">
                  <ChaosToggle
                    id="chaos-outage"
                    checked={controls?.msdOutage ?? false}
                    disabled={busy}
                    onChange={(v) => toggle('msd_outage', v)}
                    label="MSD outage"
                    hint="Writes remain queued; jobs show Sync pending."
                  />
                  <ChaosToggle
                    id="chaos-reject"
                    checked={controls?.msdRejectWrites ?? false}
                    disabled={busy}
                    onChange={(v) => toggle('msd_reject_writes', v)}
                    label="MSD rejects writes"
                    hint="Messages move to Failed and the job is flagged Sync failed."
                  />
                  <ChaosToggle
                    id="chaos-timeout"
                    checked={controls?.timeoutAfterSuccess ?? false}
                    disabled={busy}
                    onChange={(v) => toggle('msd_timeout_after_success', v)}
                    label="Timeout after MSD success"
                    hint="MSD accepted the write but the client never saw it. Replay must not duplicate."
                  />
                </div>
              </div>

              <div className="border border-border bg-carbon-gray-10 p-carbon-05">
                <h3 className="mb-carbon-03 text-sm font-semibold">Outbox health</h3>
                <Row label="Pending / retry" value={String(pending.length)} />
                <Row label="Failed" value={String((state.data?.outbox ?? []).filter((m) => m.state === 'FAILED').length)} />
                <Row
                  label="Confirmed"
                  value={String((state.data?.outbox ?? []).filter((m) => m.state === 'CONFIRMED').length)}
                />
              </div>
            </TabsContent>
          </Tabs>

          {selected ? <CardDetail jobCardNo={selected} onClose={() => setSelected(null)} /> : null}
        </TearsheetBody>

        <TearsheetFooter>
          <span className="caption-01 text-carbon-gray-60">
            Simulated MSD tables: msd_job_cards, msd_estimate_lines, msd_sync_log
          </span>
        </TearsheetFooter>
      </TearsheetContent>
    </Tearsheet>
  );
}

function CardDetail({ jobCardNo, onClose }: { jobCardNo: string; onClose: () => void }) {
  const state = useAsync(
    () =>
      fetch(`/api/sim/msd/${jobCardNo}`, {
        headers: { 'X-User-Id': localStorage.getItem('sw.userId') ?? '' },
      }).then((r) => r.json()).then((p) => p.data),
    [jobCardNo],
  );

  return (
    <div className="mt-carbon-05 border border-border">
      <div className="flex items-center gap-carbon-03 border-b border-border bg-carbon-gray-10 px-carbon-04 py-carbon-02">
        <h3 className="font-mono text-xs font-semibold">{jobCardNo}</h3>
        <Button size="sm" variant="ghost" className="ml-auto" onClick={onClose}>
          Close
        </Button>
      </div>
      <div className="p-carbon-04">
        {state.loading ? <InlineLoading status="active" /> : null}
        {state.data ? (
          <div className="grid grid-cols-1 gap-carbon-05 lg:grid-cols-2">
            <div>
              <div className="label-01 mb-carbon-02 font-semibold uppercase tracking-wide text-carbon-gray-60">
                Estimate lines
              </div>
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-border text-left">
                    {['Kind', 'Description', 'Amount', 'State'].map((h, i) => (
                      <th
                        key={h}
                        className={`pb-carbon-02 text-[10px] font-semibold uppercase tracking-wide text-carbon-gray-60 ${
                          i === 2 ? 'text-right' : ''
                        }`}
                      >
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {state.data.estimateLines.map((line: any) => (
                    <tr key={String(line.id)} className="border-b border-border last:border-0">
                      <td className="py-carbon-02">
                        <Tag size="sm" variant={line.kind === 'PART' ? 'teal' : 'gray'}>
                          {String(line.kind)}
                        </Tag>
                      </td>
                      <td className="py-carbon-02 text-[11px]">{String(line.description)}</td>
                      <td className="py-carbon-02 text-right tnum">{formatInr(Number(line.amount_paise))}</td>
                      <td className="py-carbon-02">
                        <Tag size="sm" variant={line.state === 'VOID' ? 'red' : 'green'}>
                          {String(line.state)}
                        </Tag>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div>
              <div className="label-01 mb-carbon-02 font-semibold uppercase tracking-wide text-carbon-gray-60">
                Sync events
              </div>
              <ul className="space-y-carbon-02">
                {state.data.syncLog.slice(0, 8).map((log: any) => (
                  <li key={String(log.id)} className="flex items-center justify-between border-b border-border pb-carbon-02 text-xs">
                    <span className="font-mono text-[11px]">{String(log.operation)}</span>
                    <span className="text-[10px] text-carbon-gray-60">{formatTime(String(log.at))}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}

function ChaosToggle({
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
  onChange: (v: boolean) => void;
  label: string;
  hint: string;
}) {
  return (
    <div className="flex items-start gap-carbon-03">
      <Checkbox id={id} checked={checked} disabled={disabled} onCheckedChange={(v) => onChange(Boolean(v))} className="mt-0.5" />
      <Label htmlFor={id} className="cursor-pointer">
        <span className="block text-sm font-medium">{label}</span>
        <span className="block text-xs font-normal text-carbon-gray-60">{hint}</span>
      </Label>
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between border-b border-border py-carbon-02 text-sm last:border-0">
      <span className="text-carbon-gray-60">{label}</span>
      <span className="font-semibold tnum">{value}</span>
    </div>
  );
}
