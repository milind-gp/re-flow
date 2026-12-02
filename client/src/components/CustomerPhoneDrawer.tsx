/** Customer Smartphone Simulator (AUD-6, INT-6, SPR-1, PAY-1..4). */
import { useState } from 'react';
import { formatInr, formatTime } from '@workshop/shared';
import { cn } from '@/lib/utils';
import { endpoints } from '@/lib/api';
import { useAsync, useNotify } from '@/components/common';
import { Button } from '@/components/ui/button';
import { InlineLoading } from '@/components/ui/inline-loading';
import { Modal, ModalBody, ModalContent, ModalFooter, ModalHeader, ModalTitle } from '@/components/ui/modal';
import { Notification } from '@/components/ui/notification';
import { Tag } from '@/components/ui/tag';
import { TextArea } from '@/components/ui/text-area';
import {
  Tearsheet,
  TearsheetBody,
  TearsheetContent,
  TearsheetHeader,
  TearsheetTitle,
} from '@/components/ui/tearsheet';
import { QrCode } from 'lucide-react';

export function CustomerPhoneDrawer({ jobId, onClose }: { jobId: string | null; onClose: () => void }) {
  const state = useAsync(async () => {
    if (!jobId) return null;
    const [job, thread] = await Promise.all([endpoints.job(jobId), endpoints.customerThread(jobId)]);
    return { job, thread };
  }, [jobId]);
  const toast = useNotify();
  const [busy, setBusy] = useState(false);
  const [showApproval, setShowApproval] = useState(false);
  const [showPayment, setShowPayment] = useState(false);
  const [showVoc, setShowVoc] = useState(false);

  const job = state.data?.job;
  const thread = state.data?.thread ?? [];
  const pendingParts = job?.spareItems.filter((i) => i.state === 'QUOTED') ?? [];
  // A recommended service is a line the customer must accept, exactly like a part.
  const pendingServices = job?.additionalWork.filter((w) => w.state === 'PENDING_APPROVAL') ?? [];
  const pendingApprovals = pendingParts.length + pendingServices.length;
  const pendingPayment = job?.invoice && ['READY_FOR_DELIVERY', 'POST_WASH'].includes(job.stage);
  const gatePass = job?.gatePass;

  async function approve(itemId: string, approved: boolean) {
    setBusy(true);
    try {
      await endpoints.customerDecision(itemId, { approved, channel: 'WHATSAPP' });
      state.reload();
      toast(approved ? 'Item approved' : 'Item rejected', 'success');
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  }

  async function decideService(workId: string, approved: boolean) {
    setBusy(true);
    try {
      await endpoints.decideAdditionalWork(workId, { approved });
      state.reload();
      toast(approved ? 'Service approved' : 'Service declined', 'success');
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  }

  async function pay() {    setBusy(true);
    try {
      const started = await endpoints.startPayment(jobId!);
      const result = await endpoints.settlePayment(started.attemptId, 'SUCCEEDED');
      state.reload();
      toast(
        result.closurePending ? 'Paid. MSD confirmation pending, gate pass held.' : 'Payment successful',
        result.closurePending ? 'warning' : 'success',
      );
      setShowPayment(false);
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  }

  async function submitVoc(complaints: string) {
    setBusy(true);
    try {
      await endpoints.voc(jobId!, {
        complaints: complaints.split(',').map((c) => c.trim()).filter(Boolean),
        mode: 'SELF_INPUT',
      });
      state.reload();
      toast('Voice of customer submitted', 'success');
      setShowVoc(false);
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Tearsheet open onOpenChange={(open) => !open && onClose()}>
      <TearsheetContent size="narrow">
        <TearsheetHeader>
          <div>
            <TearsheetTitle>Customer Smartphone Simulator</TearsheetTitle>
            <p className="mt-1 text-xs text-carbon-gray-60">
              {job ? `${job.registrationNo} · ${job.model} · ${job.customerName}` : 'Select a job first'}
            </p>
          </div>
        </TearsheetHeader>

        <TearsheetBody>
          {!jobId ? (
            <Notification variant="info">Open a job, then use this simulator to see the customer's view.</Notification>
          ) : null}
          {state.loading ? <InlineLoading status="active" description="Loading customer view" /> : null}

          {job ? (
            <>
              <div className="mb-carbon-04 flex flex-wrap items-center gap-carbon-03">
                <Tag variant="yellow">Simulated channels</Tag>
                <span className="caption-01 text-carbon-gray-60">
                  SMS and WhatsApp are rendered on a mock handset
                </span>
              </div>

              <div className="phone-frame mx-auto max-w-[340px]">
                <div className="bg-carbon-gray-90 px-carbon-04 py-1 text-[10px] text-carbon-gray-30">
                  <div className="flex justify-between">
                    <span>{formatTime(new Date().toISOString())}</span>
                    <span>Service updates</span>
                    <span>100%</span>
                  </div>
                </div>

                <div className="max-h-[420px] space-y-carbon-03 overflow-y-auto bg-carbon-gray-10 p-carbon-03">
                  {thread.length === 0 ? (
                    <Bubble>
                      No messages yet. Milestone messages appear here as the job progresses.
                    </Bubble>
                  ) : (
                    thread.map((msg) => (
                      <Bubble key={msg.id}>
                        <div className="mb-1 text-[9px] font-bold uppercase tracking-wide text-carbon-gray-50">
                          {msg.channel} · {msg.templateKey}
                        </div>
                        {msg.body}
                        {msg.attachmentKind ? (
                          <div className="mt-carbon-02 border-t border-dashed border-border pt-carbon-02 text-[11px] font-semibold text-carbon-blue-70">
                            📎 {msg.attachmentKind.replace('_', ' ')} {msg.attachmentRef ?? ''}
                          </div>
                        ) : null}
                        <div className="mt-1 text-right text-[9px] text-carbon-gray-50">{formatTime(msg.createdAt)}</div>
                      </Bubble>
                    ))
                  )}

                  {pendingParts.map((item) => (
                    <Bubble key={item.id} accent="yellow">
                      <strong className="text-[11.5px]">Additional work approval</strong>
                      <div className="mt-1">{item.description}</div>
                      <div className="mt-1 text-[11px] text-carbon-gray-60">
                        {item.quantity} × {formatInr(item.pricePerUnitPaise ?? 0)}
                        {item.binLocation ? ` · Bin ${item.binLocation}` : ''}
                      </div>
                      <div className="mt-carbon-02 flex gap-carbon-02">
                        <Button size="sm" disabled={busy} onClick={() => approve(item.id, true)}>
                          Approve
                        </Button>
                        <Button size="sm" variant="ghost" disabled={busy} onClick={() => approve(item.id, false)}>
                          Decline
                        </Button>
                      </div>
                    </Bubble>
                  ))}

                  {pendingServices.map((work) => (
                    <Bubble key={work.id} accent="yellow">
                      <strong className="text-[11.5px]">Recommended service</strong>
                      <div className="mt-1">{work.description}</div>
                      <div className="mt-1 text-[11px] text-carbon-gray-60">
                        {work.labourMinutes} min · {formatInr(work.estimatedCost)}
                      </div>
                      <div className="mt-carbon-02 flex gap-carbon-02">
                        <Button size="sm" disabled={busy} onClick={() => decideService(work.id, true)}>
                          Approve
                        </Button>
                        <Button size="sm" variant="ghost" disabled={busy} onClick={() => decideService(work.id, false)}>
                          Decline
                        </Button>
                      </div>
                    </Bubble>
                  ))}

                  {gatePass ? (
                    <Bubble accent="green">
                      <div className="flex items-center gap-carbon-02">
                        <QrCode className="h-4 w-4" />
                        <strong className="text-[11.5px]">Gate pass active</strong>
                      </div>
                      <div className="mt-1 font-mono text-[11px]">{gatePass.code}</div>
                      <div className="mt-1 text-[10px] text-carbon-gray-60">Single use, tied to this vehicle and job.</div>
                    </Bubble>
                  ) : null}
                </div>

                <div className="space-y-carbon-02 border-t border-border bg-background p-carbon-03">
                  {job.stage === 'INWARD' && !job.voc ? (
                    <Button size="sm" className="w-full" onClick={() => setShowVoc(true)}>
                      Share what needs attention
                    </Button>
                  ) : null}
                  {pendingApprovals > 0 ? (
                    <Button size="sm" variant="tertiary" className="w-full" onClick={() => setShowApproval(true)}>
                      Review {pendingApprovals} item(s) with photos
                    </Button>
                  ) : null}
                  {pendingPayment && job.invoice ? (
                    <Button size="sm" className="w-full" onClick={() => setShowPayment(true)}>
                      Pay {formatInr(job.invoice.totalPaise)} via UPI
                    </Button>
                  ) : null}
                  {!pendingApprovals && !pendingPayment && job.stage !== 'INWARD' ? (
                    <div className="py-1 text-center text-[11px] text-carbon-gray-60">
                      No action needed from the customer right now
                    </div>
                  ) : null}
                </div>
              </div>

              {job.invoice ? (
                <div className="mt-carbon-05 border border-border">
                  <div className="border-b border-border bg-carbon-gray-10 px-carbon-04 py-carbon-02">
                    <span className="label-01 font-semibold uppercase tracking-wide text-carbon-gray-60">
                      Invoice preview
                    </span>
                  </div>
                  <div className="px-carbon-04 py-carbon-03">
                    <Row label="Labour" value={formatInr(job.invoice.labourTotalPaise)} />
                    <Row label="Parts" value={formatInr(job.invoice.partsTotalPaise)} />
                    <Row label="GST 18%" value={formatInr(job.invoice.taxPaise)} />
                    <div className="mt-carbon-02 flex items-center justify-between border-t border-border pt-carbon-02">
                      <strong className="text-sm">Total</strong>
                      <strong className="text-base tnum">{formatInr(job.invoice.totalPaise)}</strong>
                    </div>
                  </div>
                </div>
              ) : null}
            </>
          ) : null}
        </TearsheetBody>
      </TearsheetContent>

      {showVoc ? (
        <VocSheet busy={busy} onSubmit={submitVoc} onClose={() => setShowVoc(false)} />
      ) : null}

      {showApproval ? (
        <Modal open onOpenChange={(open) => !open && setShowApproval(false)}>
          <ModalContent size="lg">
            <ModalHeader>
              <ModalTitle>Approve additional work</ModalTitle>
            </ModalHeader>
            <ModalBody className="space-y-carbon-03">
              <p className="text-sm text-carbon-gray-60">
                Each item shows the technician's evidence, the price from SAP and any availability constraint.
              </p>
              {pendingParts.map((item) => {
                const photos = (item.linkedPhotoIds ?? [])
                  .map((id) => job?.photos.find((p) => p.id === id))
                  .filter(Boolean);
                return (
                  <div key={item.id} className="border border-border p-carbon-04">
                    <div className="flex flex-wrap items-center gap-carbon-03">
                      <strong className="text-sm">{item.description}</strong>
                      <Tag
                        size="sm"
                        variant={item.isBlocking ? 'yellow' : 'gray'}
                        className="ml-auto"
                      >
                        {item.isBlocking ? 'Blocking' : 'Non-blocking'}
                      </Tag>
                    </div>
                    <div className="mt-1 caption-01 text-carbon-gray-60">
                      {item.partNumber} · qty {item.quantity} · {formatInr(item.pricePerUnitPaise ?? 0)} each
                      {item.binLocation ? ` · bin ${item.binLocation}` : ''}
                    </div>
                    {photos.length > 0 ? (
                      <div className="mt-carbon-03 grid grid-cols-3 gap-carbon-02">
                        {photos.map((p) => (
                          <div key={p!.id} className="aspect-photo overflow-hidden border border-border">
                            <img src={p!.dataUrl} alt={p!.caption ?? 'Inspection evidence'} className="h-full w-full object-cover" />
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="mt-carbon-02 text-xs italic text-carbon-gray-60">
                        No inspection photo attached to this item.
                      </p>
                    )}
                    <div className="mt-carbon-03 flex gap-carbon-02">
                      <Button size="sm" disabled={busy} onClick={() => approve(item.id, true)}>
                        Approve {formatInr((item.pricePerUnitPaise ?? 0) * item.quantity)}
                      </Button>
                      <Button size="sm" variant="ghost" disabled={busy} onClick={() => approve(item.id, false)}>
                        Decline
                      </Button>
                    </div>
                  </div>
                );
              })}
              {pendingServices.map((work) => (
                <div key={work.id} className="border border-border p-carbon-04">
                  <div className="flex flex-wrap items-center gap-carbon-03">
                    <strong className="text-sm">{work.description}</strong>
                    <Tag size="sm" variant="yellow" className="ml-auto">
                      Recommended service
                    </Tag>
                  </div>
                  <div className="mt-1 caption-01 text-carbon-gray-60">
                    {work.labourMinutes} min labour · {formatInr(work.estimatedCost)}
                    {work.isLabourOnly ? ' · labour only' : ''}
                  </div>
                  <div className="mt-carbon-03 flex gap-carbon-02">
                    <Button size="sm" disabled={busy} onClick={() => decideService(work.id, true)}>
                      Approve {formatInr(work.estimatedCost)}
                    </Button>
                    <Button size="sm" variant="ghost" disabled={busy} onClick={() => decideService(work.id, false)}>
                      Decline
                    </Button>
                  </div>
                </div>
              ))}
            </ModalBody>
          </ModalContent>
        </Modal>
      ) : null}

      {showPayment && job?.invoice ? (
        <Modal open onOpenChange={(open) => !open && setShowPayment(false)}>
          <ModalContent>
            <ModalHeader>
              <ModalTitle>Pay by UPI</ModalTitle>
            </ModalHeader>
            <ModalBody className="space-y-carbon-04">
              <div className="border-l-2 border-carbon-blue-60 bg-carbon-gray-10 p-carbon-04">
                <div className="label-01 font-semibold uppercase tracking-wide text-carbon-gray-60">Amount due</div>
                <div className="text-2xl font-semibold tnum">{formatInr(job.invoice.totalPaise)}</div>
                <div className="caption-01 text-carbon-gray-60">Invoice {job.invoice.ref}</div>
              </div>
              <p className="text-sm text-carbon-gray-60">
                This simulates a gateway-verified server callback. A browser redirect or screenshot is never treated as
                proof of payment.
              </p>
              <div className="flex items-center bg-carbon-gray-10 p-carbon-04">
                <span className="font-mono text-xs">smartworkshop.mocked@okaxis</span>
                <Tag size="sm" className="ml-auto">
                  Dealer merchant
                </Tag>
              </div>
            </ModalBody>
            <ModalFooter>
              <Button variant="ghost" onClick={() => setShowPayment(false)}>
                Cancel
              </Button>
              <Button disabled={busy} onClick={pay}>
                {busy ? 'Processing…' : 'Complete payment'}
              </Button>
            </ModalFooter>
          </ModalContent>
        </Modal>
      ) : null}
    </Tearsheet>
  );
}

function Bubble({ children, accent }: { children: React.ReactNode; accent?: 'yellow' | 'green' }) {
  return (
    <div
      className={cn(
        'max-w-[92%] border-l-2 bg-background px-carbon-03 py-carbon-02 text-xs shadow-sm',
        accent === 'yellow' ? 'border-carbon-yellow-40' : accent === 'green' ? 'border-carbon-green-60' : 'border-border',
      )}
    >
      {children}
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between border-b border-border py-carbon-01 text-xs last:border-0">
      <span className="text-carbon-gray-60">{label}</span>
      <span className="tnum">{value}</span>
    </div>
  );
}

function VocSheet({ busy, onSubmit, onClose }: { busy: boolean; onSubmit: (c: string) => void; onClose: () => void }) {
  const [text, setText] = useState('');
  return (
    <Modal open onOpenChange={(open) => !open && onClose()}>
      <ModalContent>
        <ModalHeader>
          <ModalTitle>What needs attention?</ModalTitle>
        </ModalHeader>
        <ModalBody className="space-y-carbon-03">
          <div>
            <label className="label-01 mb-carbon-02 block font-semibold text-carbon-gray-70">
              Describe the concerns, separated by commas
            </label>
            <TextArea
              placeholder="e.g. Brakes, Engine noise, Electricals"
              value={text}
              onChange={(e) => setText(e.target.value)}
              rows={3}
            />
          </div>
          <p className="caption-01 text-carbon-gray-60">
            One submission per link. An SC will review this before work starts.
          </p>
        </ModalBody>
        <ModalFooter>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={busy || !text.trim()} onClick={() => onSubmit(text)}>
            Submit
          </Button>
        </ModalFooter>
      </ModalContent>
    </Modal>
  );
}
