/** Delivery: invoice, UPI payment, receipt, gate pass, handover (BUILD_SPEC §14). */
import { useState } from 'react';
import { formatDateTime, formatInr, stageLabel, type SessionUser } from '@workshop/shared';
import { endpoints } from '@/lib/api';
import { useAsync, useNotify, usePolling } from '@/components/common';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { InlineLoading } from '@/components/ui/inline-loading';
import { Modal, ModalBody, ModalContent, ModalFooter, ModalHeader, ModalTitle } from '@/components/ui/modal';
import { Notification } from '@/components/ui/notification';
import { Tag } from '@/components/ui/tag';
import { cn } from '@/lib/utils';
import { QrCode } from 'lucide-react';

export function DeliveryScreen({ session, onOpenJob }: { session: SessionUser; onOpenJob: (id: string) => void }) {
  const board = useAsync(() => endpoints.board(), [session.centreId]);
  usePolling(board.reload, 5000);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const jobs = (board.data?.jobs ?? []).filter((j: any) =>
    ['READY_FOR_DELIVERY', 'READY_FOR_HANDOVER'].includes(j.stage),
  );
  const selected = selectedId ? (jobs.find((j: any) => j.id === selectedId) ?? null) : (jobs[0] ?? null);

  if (board.loading && !board.data) return <InlineLoading status="active" description="Loading delivery queue" />;
  if (board.error) {
    return (
      <Notification variant="error" title="Could not load the delivery queue">
        {board.error}
      </Notification>
    );
  }

  return (
    <div className="grid h-[calc(100vh-6rem)] grid-cols-1 gap-carbon-05 lg:grid-cols-[320px_1fr]">
      <aside className="min-h-0 overflow-y-auto border border-border bg-background">
        <div className="border-b border-border px-carbon-04 py-carbon-04">
          <h1 className="text-base font-semibold">Payment &amp; handover</h1>
          <p className="caption-01 text-carbon-gray-60">{jobs.length} vehicle(s) ready</p>
        </div>
        {jobs.length === 0 ? (
          <p className="px-carbon-04 py-carbon-05 text-sm text-carbon-gray-60">No vehicles are ready for delivery.</p>
        ) : (
          jobs.map((job: any) => (
            <button
              key={job.id}
              onClick={() => setSelectedId(job.id)}
              className={cn(
                'w-full border-b border-border px-carbon-04 py-carbon-03 text-left transition-colors',
                'hover:bg-carbon-gray-10 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
                selected?.id === job.id && 'bg-carbon-blue-10',
              )}
            >
              <div className="font-mono text-xs font-semibold">{job.registrationNo}</div>
              <div className="text-[11px] text-carbon-gray-60">{job.model}</div>
              <Tag
                size="sm"
                variant={job.stage === 'READY_FOR_HANDOVER' ? 'green' : 'yellow'}
                className="mt-carbon-02"
              >
                {stageLabel(job.stage)}
              </Tag>
            </button>
          ))
        )}
      </aside>

      <div className="min-h-0 overflow-y-auto">
        {!selected ? (
          <Notification variant="info" title="Nothing to collect">
            A job appears here after quality control passes and any post-wash is complete.
          </Notification>
        ) : (
          <DeliveryPanel job={selected} onOpenJob={onOpenJob} onChanged={() => board.reload()} />
        )}
      </div>
    </div>
  );
}

function DeliveryPanel({
  job,
  onOpenJob,
  onChanged,
}: {
  job: any;
  onOpenJob: (id: string) => void;
  onChanged: () => void;
}) {
  const detail = useAsync(() => endpoints.job(job.id), [job.id, job.stage]);
  const toast = useNotify();
  const [busy, setBusy] = useState(false);
  const [showPay, setShowPay] = useState(false);

  const invoice = detail.data?.invoice;
  const payments = detail.data?.payments ?? [];
  const gatePass = detail.data?.gatePass;
  const succeeded = payments.find((p) => p.state === 'SUCCEEDED');
  const pending = payments.find((p) => ['CREATED', 'PENDING'].includes(p.state));

  async function startPayment() {
    setBusy(true);
    try {
      const result = await endpoints.startPayment(job.id);
      toast(`UPI request created for ${formatInr(result.amountPaise)}`, 'success');
      detail.reload();
      setShowPay(true);
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  }

  async function settle(attemptId: string, outcome: 'SUCCEEDED' | 'FAILED') {
    setBusy(true);
    try {
      const result = await endpoints.settlePayment(attemptId, outcome);
      if (outcome === 'SUCCEEDED') {
        if (result.closurePending) {
          toast('Payment captured but MSD has not confirmed. Receipt kept and gate pass held.', 'error');
        } else {
          toast(`Payment confirmed. Gate pass ${result.gatePass?.code ?? ''} issued.`, 'success');
        }
      } else {
        toast('Payment failed. No charge was taken.', 'error');
      }
      detail.reload();
      onChanged();
      setShowPay(false);
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  }

  async function handover() {
    setBusy(true);
    try {
      await endpoints.handover(job.id, gatePass?.code);
      toast('Handover recorded. Job closed.', 'success');
      detail.reload();
      onChanged();
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-carbon-05">
      <Card>
        <CardContent className="flex flex-wrap items-center gap-carbon-03 pt-carbon-05">
          <div>
            <div className="flex items-center gap-carbon-03">
              <span className="font-mono text-base font-semibold">{job.registrationNo}</span>
              <Tag variant={job.stage === 'READY_FOR_HANDOVER' ? 'green' : 'yellow'} size="sm">
                {stageLabel(job.stage)}
              </Tag>
            </div>
            <div className="text-xs text-carbon-gray-60">
              {job.model} · {job.customerName}
            </div>
          </div>
          <Button size="sm" variant="ghost" className="ml-auto" onClick={() => onOpenJob(job.id)}>
            Full view
          </Button>
        </CardContent>
      </Card>

      <div className="grid grid-cols-1 gap-carbon-03 sm:grid-cols-3">
        <Metric label="Invoice" value={invoice ? formatInr(invoice.totalPaise) : '—'} hint={invoice?.ref} />
        <Metric
          label="Payment"
          value={succeeded ? 'Received' : pending ? 'Pending' : 'Not started'}
          hint={
            succeeded?.msdConfirmed
              ? 'MSD confirmed'
              : succeeded
                ? 'MSD confirmation pending'
                : 'Awaiting customer'
          }
        />
        <Metric
          label="Gate pass"
          value={gatePass ? (gatePass.usedAt ? 'Used' : 'Active') : 'Not issued'}
          hint={gatePass?.code}
        />
      </div>

      {invoice ? (
        <Card>
          <CardHeader className="flex-row items-center gap-carbon-03 border-b border-border">
            <CardTitle>Invoice {invoice.ref}</CardTitle>
            <span className="ml-auto caption-01 text-carbon-gray-60">{invoice.lines.length} line(s)</span>
          </CardHeader>
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border bg-carbon-gray-10 text-left">
                {['Kind', 'Description', 'Qty', 'Amount'].map((h, i) => (
                  <th
                    key={h}
                    className={cn(
                      'px-carbon-04 py-carbon-03 text-[10px] font-semibold uppercase tracking-wide text-carbon-gray-60',
                      i > 1 && 'text-right',
                    )}
                  >
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {invoice.lines.map((line, i) => (
                <tr key={i} className="border-b border-border last:border-0">
                  <td className="px-carbon-04 py-carbon-03">
                    <Tag size="sm" variant={line.kind === 'PART' ? 'teal' : 'gray'}>
                      {line.kind}
                    </Tag>
                  </td>
                  <td className="px-carbon-04 py-carbon-03 text-xs">{line.description}</td>
                  <td className="px-carbon-04 py-carbon-03 text-right tnum">{line.quantity}</td>
                  <td className="px-carbon-04 py-carbon-03 text-right tnum">{formatInr(line.amountPaise)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <CardContent className="border-t border-border pt-carbon-04">
            <Row label="Labour" value={formatInr(invoice.labourTotalPaise)} />
            <Row label="Parts" value={formatInr(invoice.partsTotalPaise)} />
            <Row label="GST 18%" value={formatInr(invoice.taxPaise)} />
            <div className="mt-carbon-02 flex items-center justify-between border-t border-border pt-carbon-02">
              <span className="text-sm font-semibold">Total payable</span>
              <span className="text-base font-semibold tnum">{formatInr(invoice.totalPaise)}</span>
            </div>
          </CardContent>
        </Card>
      ) : (
        <Notification variant="info">No invoice lines yet.</Notification>
      )}

      {payments.length > 0 ? (
        <Card>
          <CardHeader className="border-b border-border">
            <CardTitle>Payment attempts</CardTitle>
          </CardHeader>
          <CardContent className="space-y-carbon-03 pt-carbon-04">
            {payments.map((p) => (
              <div key={p.id} className="flex flex-wrap items-center gap-carbon-03 border-b border-border pb-carbon-03 last:border-0 last:pb-0">
                <span className="font-mono text-[11px]">{p.id.slice(0, 16)}</span>
                <div className="ml-auto flex items-center gap-carbon-02">
                  <Tag size="sm" variant={p.state === 'SUCCEEDED' ? 'green' : p.state === 'FAILED' ? 'red' : 'yellow'}>
                    {p.state}
                  </Tag>
                  {p.msdConfirmed ? (
                    <Tag size="sm" variant="green">
                      MSD confirmed
                    </Tag>
                  ) : null}
                  {p.duplicateFlagged ? (
                    <Tag size="sm" variant="red">
                      Review
                    </Tag>
                  ) : null}
                </div>
                <span className="w-full caption-01 text-carbon-gray-60">
                  {formatInr(p.amountPaise)} · {formatDateTime(p.createdAt)}
                </span>
              </div>
            ))}
          </CardContent>
        </Card>
      ) : null}

      <Card>
        <CardHeader className="border-b border-border">
          <CardTitle>Next step</CardTitle>
        </CardHeader>
        <CardContent className="space-y-carbon-04 pt-carbon-04">
          <div className="flex flex-wrap gap-carbon-03">
            {!succeeded && !pending ? (
              <Button size="sm" disabled={busy || !invoice} onClick={startPayment}>
                Start UPI payment
              </Button>
            ) : null}
            {pending ? (
              <>
                <Button size="sm" variant="danger-tertiary" disabled={busy} onClick={() => settle(pending.id, 'FAILED')}>
                  Simulate failure
                </Button>
                <Button size="sm" disabled={busy} onClick={() => settle(pending.id, 'SUCCEEDED')}>
                  Simulate gateway success
                </Button>
              </>
            ) : null}
            {succeeded && gatePass && !gatePass.usedAt ? (
              <Button size="sm" disabled={busy} onClick={handover}>
                Record handover
              </Button>
            ) : null}
          </div>
          <p className="caption-01 text-carbon-gray-60">
            A success only counts once the server verifies the gateway callback and MSD confirms the invoice. The gate
            pass is held until both happen.
          </p>
        </CardContent>
      </Card>

      {gatePass ? (
        <Notification
          variant={gatePass.usedAt ? 'info' : 'success'}
          title={gatePass.usedAt ? 'Gate pass used' : 'Gate pass active'}
        >
          <div className="mt-carbon-02 flex items-center gap-carbon-03">
            <QrCode className="h-5 w-5" />
            <span className="font-mono text-base font-bold tracking-wider">{gatePass.code}</span>
          </div>
          <div className="mt-carbon-02 text-xs">
            Single use, tied to job {job.jobCardNo}. Issued {formatDateTime(gatePass.issuedAt)}.
          </div>
        </Notification>
      ) : null}

      {showPay && pending ? (
        <Modal open onOpenChange={(open) => !open && setShowPay(false)}>
          <ModalContent>
            <ModalHeader>
              <ModalTitle>Awaiting gateway callback</ModalTitle>
            </ModalHeader>
            <ModalBody>
              <p className="mb-carbon-04 text-sm text-carbon-gray-60">
                The customer pays on their phone. The server accepts success only from a verified callback — never from a
                browser redirect or screenshot.
              </p>
              <div className="bg-carbon-gray-10 p-carbon-04">
                <Row label="Amount" value={invoice ? formatInr(invoice.totalPaise) : '—'} />
                <Row label="Merchant" value="smartworkshop.mocked@okaxis" mono />
                <Row label="Attempt" value={pending.id.slice(0, 16)} mono />
              </div>
            </ModalBody>
            <ModalFooter>
              <Button variant="danger-tertiary" disabled={busy} onClick={() => settle(pending.id, 'FAILED')}>
                Fail
              </Button>
              <Button disabled={busy} onClick={() => settle(pending.id, 'SUCCEEDED')}>
                Succeed
              </Button>
            </ModalFooter>
          </ModalContent>
        </Modal>
      ) : null}
    </div>
  );
}

function Row({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="flex items-center justify-between border-b border-border py-carbon-02 last:border-0">
      <span className="text-xs text-carbon-gray-60">{label}</span>
      <span className={cn('text-sm tnum', mono && 'font-mono text-xs')}>{value}</span>
    </div>
  );
}

function Metric({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="border border-border bg-background px-carbon-04 py-carbon-03">
      <div className="label-01 font-semibold uppercase tracking-wide text-carbon-gray-60">{label}</div>
      <div className="text-lg font-semibold leading-tight tnum">{value}</div>
      {hint ? <div className="helper-text-01 truncate text-carbon-gray-60">{hint}</div> : null}
    </div>
  );
}
