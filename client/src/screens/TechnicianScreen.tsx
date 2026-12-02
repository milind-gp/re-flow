/** Technician workspace: queue, timers, digital inspection, recommendations, pickup. */
import { useEffect, useMemo, useState } from 'react';
import {
  TECHNICAL_INSPECTION_TEMPLATE,
  formatMinutes,
  formatTime,
  priorityLabel,
  stageLabel,
  type Job,
  type SessionUser,
  type TechnicalInspectionItem,
} from '@workshop/shared';
import { cn } from '@/lib/utils';
import { endpoints } from '@/lib/api';
import { useAsync, useNotify, usePolling } from '@/components/common';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { InlineLoading } from '@/components/ui/inline-loading';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Modal, ModalBody, ModalContent, ModalFooter, ModalHeader, ModalTitle } from '@/components/ui/modal';
import { Notification } from '@/components/ui/notification';
import { Progress } from '@/components/ui/progress';
import { Tag } from '@/components/ui/tag';
import { TextArea } from '@/components/ui/text-area';
import { Camera, Clock, Package, Plus, Video, Wrench } from 'lucide-react';
import { placeholderPhoto, placeholderVideo } from './GateScreen';

export function TechnicianScreen({
  session,
  onOpenJob,
  reloadKey,
}: {
  session: SessionUser;
  onOpenJob: (id: string) => void;
  reloadKey: number;
}) {
  const state = useAsync(() => endpoints.jobs(), [session.centreId, reloadKey]);
  usePolling(state.reload, 5000);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const jobs = (state.data ?? []).filter((j) => !['CLOSED', 'CANCELLED'].includes(j.stage));
  const selected = selectedId ? (jobs.find((j) => j.id === selectedId) ?? null) : (jobs[0] ?? null);

  if (state.loading && !state.data) return <InlineLoading status="active" description="Loading your work" />;

  return (
    <div className="grid h-[calc(100vh-6rem)] grid-cols-1 gap-carbon-05 lg:grid-cols-[300px_1fr]">
      <aside className="min-h-0 overflow-y-auto border border-border bg-background">
        <div className="border-b border-border px-carbon-04 py-carbon-04">
          <h1 className="text-base font-semibold">My work</h1>
          <p className="caption-01 text-carbon-gray-60">{jobs.length} active job(s), ordered by queue rules</p>
        </div>
        {jobs.length === 0 ? (
          <p className="px-carbon-04 py-carbon-05 text-sm text-carbon-gray-60">
            No jobs are assigned to you. The floor manager will assign work when it is ready.
          </p>
        ) : (
          jobs.map((job: Job) => (
            <button
              key={job.id}
              onClick={() => setSelectedId(job.id)}
              className={cn(
                'w-full border-b border-border px-carbon-04 py-carbon-03 text-left transition-colors',
                'hover:bg-carbon-gray-10 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
                selected?.id === job.id && 'bg-carbon-blue-10',
              )}
            >
              <div className="flex items-center gap-2">
                <span className="font-mono text-xs font-semibold">{job.registrationNo}</span>
                <span
                  className={cn(
                    'text-[9px] font-bold uppercase',
                    job.priority === 'HIGH'
                      ? 'text-carbon-red-60'
                      : job.priority === 'MEDIUM'
                        ? 'text-carbon-yellow-60'
                        : 'text-carbon-green-60',
                  )}
                >
                  {priorityLabel(job.priority)}
                </span>
                {job.committedPdtIso ? (
                  <span className="ml-auto font-mono text-[10px] tnum text-carbon-gray-60">
                    {formatTime(job.committedPdtIso)}
                  </span>
                ) : null}
              </div>
              <div className="text-[11px] text-carbon-gray-60">{job.model}</div>
              <div className="mt-carbon-02 flex flex-wrap gap-1">
                <Tag size="sm">{stageLabel(job.stage)}</Tag>
                {job.blockers.slice(0, 1).map((b) => (
                  <Tag key={b} size="sm" variant="yellow">
                    {b.replace(/_/g, ' ').toLowerCase()}
                  </Tag>
                ))}
              </div>
            </button>
          ))
        )}
      </aside>

      <div className="min-h-0 overflow-y-auto">
        {!selected ? (
          <Notification variant="info" title="Nothing assigned">
            Your queue fills from alloc-v1 or a manual floor assignment. Only one timer can run at a time.
          </Notification>
        ) : (
          <TechnicianJobPanel job={selected} onOpenJob={onOpenJob} onChanged={() => state.reload()} />
        )}
      </div>
    </div>
  );
}

function TechnicianJobPanel({
  job,
  onOpenJob,
  onChanged,
}: {
  job: Job;
  onOpenJob: (id: string) => void;
  onChanged: () => void;
}) {
  const detail = useAsync(() => endpoints.job(job.id), [job.id, job.version]);
  const inspection = useAsync(() => endpoints.technicalInspection(job.id), [job.id, job.version]);
  const toast = useNotify();
  const [busy, setBusy] = useState(false);
  const [showSpare, setShowSpare] = useState(false);
  const [showInspection, setShowInspection] = useState(false);
  const [showService, setShowService] = useState(false);
  const [showLms, setShowLms] = useState<string | null>(null);

  const d = detail.data;
  const activeOp = d?.operations.find((o) => o.status === 'ACTIVE');
  const pendingOps = d?.operations.filter((o) => o.status !== 'COMPLETED') ?? [];
  const blocked = (d?.blockers ?? []).filter((b) => b !== 'PAUSED');

  async function run(fn: () => Promise<unknown>, label: string) {
    setBusy(true);
    try {
      await fn();
      detail.reload();
      inspection.reload();
      onChanged();
      toast(label, 'success');
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  }

  if (detail.loading && !d) return <InlineLoading status="active" description="Loading job" />;
  if (detail.error) {
    return (
      <Notification variant="error" title="Could not load this job">
        {detail.error}
      </Notification>
    );
  }

  return (
    <div className="space-y-carbon-05">
      <Card>
        <CardContent className="pt-carbon-05">
          <div className="flex flex-wrap items-center gap-carbon-03">
            <div>
              <div className="flex items-center gap-carbon-03">
                <span className="font-mono text-base font-semibold">{job.registrationNo}</span>
                <Tag variant="blue" size="sm">
                  {stageLabel(job.stage)}
                </Tag>
                {d?.assignedBayId ? (
                  <Tag variant="teal" size="sm">
                    Bay assigned
                  </Tag>
                ) : null}
              </div>
              <div className="text-xs text-carbon-gray-60">
                {job.model} · {job.customerName}
              </div>
            </div>
            <Button size="sm" variant="ghost" className="ml-auto" onClick={() => onOpenJob(job.id)}>
              Full view
            </Button>
          </div>

          {blocked.length > 0 ? (
            <div className="mt-carbon-04">
              <Notification variant="warning" title="Work is blocked">
                You can start the next unblocked job instead. This job keeps its queue position.
              </Notification>
            </div>
          ) : null}

          {d?.voc ? (
            <div className="mt-carbon-04">
              <div className="label-01 mb-carbon-02 font-semibold uppercase tracking-wide text-carbon-gray-60">
                Customer complaint
              </div>
              <div className="flex flex-wrap gap-1">
                {d.voc.complaints.map((c) => (
                  <Tag key={c} size="sm">
                    {c}
                  </Tag>
                ))}
              </div>
            </div>
          ) : null}
        </CardContent>
      </Card>

      {activeOp ? (
        <ActiveTimer
          operation={activeOp}
          busy={busy}
          onPause={() => run(() => endpoints.command(job.id, 'pauseTask', { operationId: activeOp.id }), 'Timer paused')}
          onComplete={() => run(() => endpoints.command(job.id, 'completeTask', { operationId: activeOp.id }), 'Task completed')}
        />
      ) : null}

      <DiagnosisCard job={job} operations={d?.operations ?? []} busy={busy} activeOpId={activeOp?.id ?? null} onRun={run} />

      <Card>
        <CardHeader className="flex-row items-center gap-carbon-03 border-b border-border">
          <Wrench className="h-4 w-4 text-carbon-blue-60" />
          <CardTitle>Tasks</CardTitle>
          <span className="ml-auto caption-01 text-carbon-gray-60">{pendingOps.length} remaining</span>
        </CardHeader>
        {d?.operations.map((op) => (
          <div key={op.id} className="border-b border-border px-carbon-05 py-carbon-03 last:border-0">
            <div className="flex flex-wrap items-center gap-carbon-03">
              <span className="font-mono text-[10px] text-carbon-gray-50">{op.code}</span>
              <span className="flex-1 text-sm">{op.description}</span>
              <Tag
                size="sm"
                variant={
                  op.status === 'COMPLETED' ? 'green' : op.status === 'ACTIVE' ? 'blue' : op.status === 'PAUSED' ? 'yellow' : 'gray'
                }
              >
                {op.status.replace('_', ' ')}
              </Tag>
            </div>
            <div className="mt-carbon-02 flex items-center gap-carbon-03">
              <span className="caption-01 text-carbon-gray-60">
                FRT {formatMinutes(op.frtMinutes)} · actual {formatMinutes(op.actualMinutes)}
              </span>
              <div className="ml-auto flex gap-carbon-02">
                {op.status !== 'COMPLETED' && !activeOp ? (
                  <Button
                    size="sm"
                    disabled={busy || blocked.length > 0}
                    onClick={() => run(() => endpoints.command(job.id, 'startTask', { operationId: op.id }), 'Timer started')}
                  >
                    Start timer
                  </Button>
                ) : null}
                {op.status === 'PAUSED' && !activeOp ? (
                  <Button
                    size="sm"
                    variant="tertiary"
                    disabled={busy}
                    onClick={() => run(() => endpoints.command(job.id, 'resumeTask', { operationId: op.id }), 'Resumed')}
                  >
                    Resume
                  </Button>
                ) : null}
              </div>
            </div>
          </div>
        ))}
        {d?.operations.length === 0 ? (
          <CardContent className="text-sm text-carbon-gray-60">No tasks on this job.</CardContent>
        ) : null}
      </Card>

      {d?.spareItems.length ? (
        <Card>
          <CardHeader className="flex-row items-center gap-carbon-03 border-b border-border">
            <Package className="h-4 w-4 text-carbon-teal-60" />
            <CardTitle>Parts for this job</CardTitle>
            <span className="ml-auto caption-01 text-carbon-gray-60">
              {d.spareItems.filter((i) => i.state === 'ISSUED').length} ready to collect
            </span>
          </CardHeader>
          <div>
            {d.spareItems.map((item) => (
              <div key={item.id} className="border-b border-border px-carbon-05 py-carbon-03 last:border-0">
                <div className="flex flex-wrap items-center gap-carbon-03">
                  <span className="flex-1 text-sm">{item.description}</span>
                  <Tag size="sm" variant={spareStageVariant(item.state)}>
                    {item.state.replace(/_/g, ' ')}
                  </Tag>
                  {item.state === 'ISSUED' ? (
                    <Button
                      size="sm"
                      disabled={busy}
                      onClick={() => run(() => endpoints.pickupSpare(item.id), 'Pickup confirmed')}
                    >
                      Confirm pickup
                    </Button>
                  ) : null}
                </div>
                <div className="mt-carbon-01 flex flex-wrap items-center gap-carbon-03 caption-01 text-carbon-gray-60">
                  {item.partNumber ? <span className="font-mono">{item.partNumber}</span> : null}
                  <span>×{item.quantity}</span>
                  {item.binLocation ? <span className="font-mono">Bin {item.binLocation}</span> : null}
                  <span>{spareStageHint(item.state)}</span>
                </div>
              </div>
            ))}
          </div>
        </Card>
      ) : null}

      <div className="flex flex-wrap gap-carbon-03">
        <Button size="sm" variant="tertiary" onClick={() => setShowInspection(true)}>
          Digital inspection
          {inspection.data?.items.filter((i) => i.result === 'NEEDS_ATTENTION').length ? (
            <Tag variant="yellow" size="sm" className="ml-2">
              {inspection.data.items.filter((i) => i.result === 'NEEDS_ATTENTION').length}
            </Tag>
          ) : null}
        </Button>
        <Button size="sm" variant="tertiary" onClick={() => setShowSpare(true)}>
          <Plus className="mr-2 h-3.5 w-3.5" />
          Request parts
        </Button>
        <Button size="sm" variant="tertiary" onClick={() => setShowService(true)}>
          <Plus className="mr-2 h-3.5 w-3.5" />
          Recommend a service
        </Button>
      </div>

      {showService ? (
        <ServiceDraftModal
          job={job}
          onClose={() => setShowService(false)}
          onSaved={() => {
            setShowService(false);
            onChanged();
          }}
        />
      ) : null}

      {showSpare ? (
        <SpareRequestModal
          job={job}
          items={inspection.data?.items ?? []}
          onClose={() => setShowSpare(false)}
          onSaved={() => {
            setShowSpare(false);
            detail.reload();
            onChanged();
          }}
        />
      ) : null}

      {showInspection ? (
        <InspectionModal
          job={job}
          existing={inspection.data?.items ?? []}
          onClose={() => setShowInspection(false)}
          onSaved={() => {
            setShowInspection(false);
            inspection.reload();
          }}
          onOpenLms={(link) => setShowLms(link)}
        />
      ) : null}

      {showLms ? (
        <Modal open onOpenChange={(open) => !open && setShowLms(null)}>
          <ModalContent>
            <ModalHeader>
              <ModalTitle>LMS guide {showLms}</ModalTitle>
            </ModalHeader>
            <ModalBody className="space-y-carbon-04">
              <p className="text-sm text-carbon-gray-60">
                This links out to the Learning Manual System so the technician can check torque values and procedures
                without leaving the job.
              </p>
              <div className="bg-carbon-gray-10 p-carbon-04">
                <div className="label-01 mb-carbon-02 font-semibold uppercase tracking-wide text-carbon-gray-60">
                  Procedure excerpt
                </div>
                <ol className="list-decimal space-y-1 pl-5 text-sm">
                  <li>Support the motorcycle and remove the relevant fasteners.</li>
                  <li>Inspect the component against the wear limits in the manual.</li>
                  <li>Torque fasteners to specification and mark them.</li>
                  <li>Record the finding on the inspection sheet before reassembly.</li>
                </ol>
              </div>
            </ModalBody>
          </ModalContent>
        </Modal>
      ) : null}
    </div>
  );
}

/** Where a part is in the pipeline, in words the technician can act on. */
function spareStageHint(state: string): string {
  switch (state) {
    case 'REQUESTED':
      return 'Waiting for the floor manager to structure it';
    case 'STRUCTURED':
      return 'Waiting for the parts manager to price it';
    case 'QUOTED':
      return 'Waiting for the customer to approve it';
    case 'APPROVED':
      return 'Approved. Waiting for the parts manager to issue it';
    case 'ISSUE_PENDING':
      return 'Parts manager is issuing it now';
    case 'ISSUED':
      return 'Ready. Collect it from the bin and confirm';
    case 'PICKED_UP':
      return 'Collected';
    case 'RETURN_PENDING':
      return 'Being returned to stock';
    case 'RETURNED':
      return 'Returned to stock';
    case 'REJECTED':
      return 'Rejected. Work cannot start on this line';
    case 'CANCELLED':
      return 'Cancelled';
    default:
      return '';
  }
}

function spareStageVariant(state: string): 'green' | 'yellow' | 'red' | 'gray' | 'blue' {
  if (state === 'PICKED_UP' || state === 'ISSUED') return 'green';
  if (state === 'REJECTED' || state === 'CANCELLED') return 'red';
  if (state === 'APPROVED' || state === 'ISSUE_PENDING') return 'blue';
  if (state === 'RETURNED' || state === 'RETURN_PENDING') return 'gray';
  return 'yellow';
}

function DiagnosisCard({
  job,
  operations,
  busy,
  activeOpId,
  onRun,
}: {
  job: Job;
  operations: import('@workshop/shared').JobOperation[];
  busy: boolean;
  activeOpId: string | null;
  onRun: (fn: () => Promise<unknown>, label: string) => void;
}) {
  const diagnosis = operations.find((op) => op.operationId === 'op-initial-diag');
  if (!diagnosis) return null;

  const done = diagnosis.status === 'COMPLETED';
  const overBenchmark = done && diagnosis.actualMinutes > diagnosis.frtMinutes;

  return (
    <Card className="border-l-4 border-l-carbon-blue-60">
      <CardContent className="pt-carbon-05">
        <div className="flex flex-wrap items-center gap-carbon-03">
          <Clock className="h-4 w-4 text-carbon-blue-60" />
          <div className="min-w-[200px] flex-1">
            <h3 className="text-sm font-semibold">Diagnosis and inspection clock</h3>
            <p className="mt-carbon-02 text-xs text-carbon-gray-60">
              Every minute spent finding the fault is recorded against the job. Benchmark{' '}
              {formatMinutes(diagnosis.frtMinutes)}, actual {formatMinutes(diagnosis.actualMinutes)}.
            </p>
          </div>
          {done ? (
            <Tag variant={overBenchmark ? 'yellow' : 'green'} size="sm">
              {overBenchmark ? 'Over benchmark' : 'Within benchmark'}
            </Tag>
          ) : (
            <div className="flex gap-carbon-02">
              {diagnosis.status === 'ACTIVE' ? (
                <Button
                  size="sm"
                  variant="tertiary"
                  disabled={busy}
                  onClick={() => onRun(() => endpoints.command(job.id, 'pauseTask', { operationId: diagnosis.id }), 'Diagnosis clock paused')}
                >
                  Pause
                </Button>
              ) : (
                <Button
                  size="sm"
                  disabled={busy}
                  onClick={() => onRun(() => endpoints.command(job.id, 'startTask', { operationId: diagnosis.id }), 'Diagnosis clock started')}
                >
                  Start diagnosis
                </Button>
              )}
              <Button
                size="sm"
                disabled={busy || (activeOpId !== null && activeOpId !== diagnosis.id)}
                onClick={() => onRun(() => endpoints.command(job.id, 'completeTask', { operationId: diagnosis.id }), 'Diagnosis recorded')}
              >
                Stop and record
              </Button>
            </div>
          )}
        </div>
        {done ? (
          <p className="mt-carbon-02 caption-01 text-carbon-gray-60">
            The diagnosis stays billable even if the customer declines the repairs it uncovered.
          </p>
        ) : null}
      </CardContent>
    </Card>
  );
}

function ActiveTimer({
  operation,
  busy,
  onPause,
  onComplete,
}: {
  operation: import('@workshop/shared').JobOperation;
  busy: boolean;
  onPause: () => void;
  onComplete: () => void;
}) {
  const [elapsed, setElapsed] = useState(0);

  useEffect(() => {
    const startedAt = operation.startedAt ? new Date(operation.startedAt).getTime() : Date.now();
    const tick = () => setElapsed(Math.floor((Date.now() - startedAt) / 1000));
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [operation.startedAt]);

  const mm = String(Math.floor(elapsed / 60)).padStart(2, '0');
  const ss = String(elapsed % 60).padStart(2, '0');
  const pct = Math.min(100, (elapsed / 60 / Math.max(1, operation.frtMinutes)) * 100);

  return (
    <div className="border border-carbon-blue-20 border-l-4 border-l-carbon-blue-60 bg-carbon-blue-10 p-carbon-04 text-carbon-blue-70">
      <div className="flex items-center gap-carbon-03">
        <Clock className="h-4 w-4" />
        <strong className="text-sm">Running</strong>
        <span className="ml-auto font-mono text-xl font-bold tnum">
          {mm}:{ss}
        </span>
      </div>
      <div className="mt-carbon-02 text-sm font-medium">{operation.description}</div>
      <div className="mt-carbon-03">
        <Progress value={pct} />
      </div>
      <div className="mt-carbon-02 flex items-center justify-between caption-01">
        <span>FRT {formatMinutes(operation.frtMinutes)}</span>
        <span>{Math.round(pct)}% of FRT</span>
      </div>
      <div className="mt-carbon-04 flex gap-carbon-03">
        <Button size="sm" variant="tertiary" disabled={busy} onClick={onPause}>
          Pause
        </Button>
        <Button size="sm" disabled={busy} onClick={onComplete}>
          Complete task
        </Button>
      </div>
    </div>
  );
}

function InspectionModal({
  job,
  existing,
  onClose,
  onSaved,
  onOpenLms,
}: {
  job: Job;
  existing: TechnicalInspectionItem[];
  onClose: () => void;
  onSaved: () => void;
  onOpenLms: (link: string) => void;
}) {
  const initial = useMemo(
    () =>
      TECHNICAL_INSPECTION_TEMPLATE.map((tmpl) => {
        const found = existing.find((e) => e.id === tmpl.id);
        return (
          found ?? {
            id: tmpl.id,
            group: tmpl.group,
            label: tmpl.label,
            result: 'NOT_CHECKED' as const,
            lmsLink: tmpl.lmsLink,
          }
        );
      }),
    [existing],
  );
  const [items, setItems] = useState<TechnicalInspectionItem[]>(initial);
  const [busy, setBusy] = useState(false);
  const [capturing, setCapturing] = useState<{ itemId: string; kind: 'PHOTO' | 'VIDEO' } | null>(null);
  const [evidence, setEvidence] = useState<Record<string, { photoId?: string; videoId?: string }>>({});
  const toast = useNotify();

  const groups = Array.from(new Set(items.map((i) => i.group)));
  const checked = items.filter((i) => i.result !== 'NOT_CHECKED').length;

  function setResult(id: string, result: TechnicalInspectionItem['result']) {
    setItems((prev) => prev.map((item) => (item.id === id ? { ...item, result } : item)));
  }

  /** Uploads real evidence for the flagged item and links it to the inspection row. */
  async function capture(itemId: string, kind: 'PHOTO' | 'VIDEO') {
    setCapturing({ itemId, kind });
    try {
      const item = items.find((i) => i.id === itemId);
      const media = await endpoints.media(job.id, {
        ownerKind: 'INSPECTION',
        ownerRef: itemId,
        angle: 'INSPECTION',
        caption: `${item?.label ?? 'Inspection'} — ${kind === 'PHOTO' ? 'damage photo' : 'damage video'}`,
        dataUrl: kind === 'PHOTO' ? placeholderPhoto(item?.label ?? 'Damage', 12) : placeholderVideo(item?.label ?? 'Damage'),
        mediaKind: kind,
      });
      setEvidence((prev) => ({
        ...prev,
        [itemId]: { ...prev[itemId], [kind === 'PHOTO' ? 'photoId' : 'videoId']: media.id },
      }));
      setItems((prev) =>
        prev.map((i) => (i.id === itemId ? { ...i, photoId: kind === 'PHOTO' ? media.id : (i.photoId ?? media.id) } : i)),
      );
      toast(kind === 'PHOTO' ? 'Damage photo attached' : 'Damage video attached', 'success');
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setCapturing(null);
    }
  }

  async function save() {
    setBusy(true);
    try {
      await endpoints.saveTechnicalInspection(job.id, { items, completed: checked === items.length });
      toast(`Inspection saved (${checked}/${items.length} points)`, 'success');
      onSaved();
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open onOpenChange={(open) => !open && onClose()}>
      <ModalContent size="lg">
        <ModalHeader>
          <ModalTitle>Digital technical inspection</ModalTitle>
        </ModalHeader>
        <ModalBody>
          <div className="mb-carbon-04 flex items-center gap-carbon-03">
            <span className="flex-1 text-sm text-carbon-gray-60">
              Mark anything that needs replacement, then attach a photo or a short video of the fault. Evidence travels
              with the customer approval request.
            </span>
            <span className="font-mono text-xs tnum">
              {checked}/{items.length}
            </span>
          </div>
          <Progress value={(checked / Math.max(1, items.length)) * 100} className="mb-carbon-05" />

          {groups.map((group) => (
            <div key={group} className="mb-carbon-04">
              <div className="label-01 mb-carbon-02 font-semibold uppercase tracking-wide text-carbon-gray-60">
                {group}
              </div>
              {items
                .filter((i) => i.group === group)
                .map((item) => (
                  <div key={item.id} className="border-b border-border py-carbon-02 last:border-0">
                    <div className="flex flex-wrap items-center gap-carbon-03">
                      <span className="flex-1 text-sm">{item.label}</span>
                      {item.lmsLink ? (
                        <Button size="sm" variant="ghost" onClick={() => onOpenLms(item.lmsLink!)}>
                          LMS
                        </Button>
                      ) : null}
                      <div className="flex gap-1">
                        {(['OK', 'NEEDS_ATTENTION', 'NOT_CHECKED'] as const).map((option) => (
                          <button
                            key={option}
                            type="button"
                            onClick={() => setResult(item.id, option)}
                            className={cn(
                              'border px-carbon-03 py-0.5 text-[11px] font-medium transition-colors',
                              'focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
                              item.result === option
                                ? option === 'OK'
                                  ? 'border-carbon-green-60 bg-carbon-green-60 text-white'
                                  : option === 'NEEDS_ATTENTION'
                                    ? 'border-carbon-red-60 bg-carbon-red-60 text-white'
                                    : 'border-carbon-gray-60 bg-carbon-gray-60 text-white'
                                : 'border-border text-carbon-gray-70 hover:border-carbon-gray-50',
                            )}
                          >
                            {option === 'NEEDS_ATTENTION' ? 'Attention' : option === 'NOT_CHECKED' ? '—' : 'OK'}
                          </button>
                        ))}
                      </div>
                    </div>
                    {item.result === 'NEEDS_ATTENTION' ? (
                      <div className="mt-carbon-02 flex flex-wrap items-center gap-carbon-02">
                        <Button
                          size="sm"
                          variant="tertiary"
                          disabled={capturing?.itemId === item.id}
                          onClick={() => capture(item.id, 'PHOTO')}
                        >
                          <Camera className="mr-2 h-3.5 w-3.5" />
                          {evidence[item.id]?.photoId ? 'Retake photo' : 'Damage photo'}
                        </Button>
                        <Button
                          size="sm"
                          variant="tertiary"
                          disabled={capturing?.itemId === item.id}
                          onClick={() => capture(item.id, 'VIDEO')}
                        >
                          <Video className="mr-2 h-3.5 w-3.5" />
                          {evidence[item.id]?.videoId ? 'Retake video' : 'Damage video'}
                        </Button>
                        {evidence[item.id]?.photoId ? (
                          <Tag variant="green" size="sm">
                            photo attached
                          </Tag>
                        ) : null}
                        {evidence[item.id]?.videoId ? (
                          <Tag variant="green" size="sm">
                            video attached
                          </Tag>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                ))}
            </div>
          ))}
        </ModalBody>
        <ModalFooter>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={busy} onClick={save}>
            Save ({checked}/{items.length})
          </Button>
        </ModalFooter>
      </ModalContent>
    </Modal>
  );
}

function ServiceDraftModal({
  job,
  onClose,
  onSaved,
}: {
  job: Job;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [description, setDescription] = useState('');
  const [photoId, setPhotoId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const toast = useNotify();

  async function attachPhoto() {
    try {
      const media = await endpoints.media(job.id, {
        ownerKind: 'INSPECTION',
        ownerRef: 'service-draft',
        angle: 'INSPECTION',
        caption: `${description || 'Recommended service'} — evidence`,
        dataUrl: placeholderPhoto(description || 'Recommended service', 340),
      });
      setPhotoId(media.id);
      toast('Evidence attached', 'success');
    } catch (err) {
      toast((err as Error).message, 'error');
    }
  }

  async function save() {
    setBusy(true);
    try {
      await endpoints.additionalWork(job.id, {
        description,
        linkedPhotoIds: photoId ? [photoId] : [],
        isLabourOnly: true,
      });
      toast('Sent to the floor manager to price', 'success');
      onSaved();
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open onOpenChange={(open) => !open && onClose()}>
      <ModalContent>
        <ModalHeader>
          <ModalTitle>Recommend a service</ModalTitle>
        </ModalHeader>
        <ModalBody className="space-y-carbon-04">
          <p className="text-xs text-carbon-gray-60">
            Describe the fault you found. The floor manager prices it, the SC sends it to the customer, and the work only
            starts after approval.
          </p>
          <div>
            <Label htmlFor="svc-desc" className="label-01 mb-carbon-02 block font-semibold text-carbon-gray-70">
              What needs doing
            </Label>
            <TextArea
              id="svc-desc"
              placeholder="e.g. Front brake pads at 1.8 mm — replacement recommended"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              rows={3}
            />
          </div>
          <div className="flex items-center gap-carbon-03">
            <Button size="sm" variant="tertiary" onClick={attachPhoto}>
              <Camera className="mr-2 h-3.5 w-3.5" />
              {photoId ? 'Replace evidence photo' : 'Attach evidence photo'}
            </Button>
            {photoId ? (
              <Tag variant="green" size="sm">
                photo attached
              </Tag>
            ) : null}
          </div>
        </ModalBody>
        <ModalFooter>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={busy || !description.trim()} onClick={save}>
            Send for pricing
          </Button>
        </ModalFooter>
      </ModalContent>
    </Modal>
  );
}

function SpareRequestModal({  job,
  items,
  onClose,
  onSaved,
}: {
  job: Job;
  items: TechnicalInspectionItem[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const attention = items.filter((i) => i.result === 'NEEDS_ATTENTION');
  const [mode, setMode] = useState<'form' | 'voice'>(attention.length > 0 ? 'form' : 'voice');
  const [lines, setLines] = useState(
    attention.length > 0
      ? attention.map((i) => ({ description: i.label, partNumber: '', quantity: 1, isBlocking: true }))
      : [{ description: '', partNumber: '', quantity: 1, isBlocking: true }],
  );
  const [voice, setVoice] = useState('');
  const [busy, setBusy] = useState(false);
  const [attaching, setAttaching] = useState<number | null>(null);
  const [evidence, setEvidence] = useState<Record<number, { photoId?: string; videoId?: string }>>({});
  const toast = useNotify();

  const linkedPhotoIds = Object.values(evidence).flatMap((e) => [e.photoId, e.videoId].filter(Boolean) as string[]);

  async function attach(lineIndex: number, kind: 'PHOTO' | 'VIDEO') {
    setAttaching(lineIndex);
    try {
      const line = lines[lineIndex];
      const media = await endpoints.media(job.id, {
        ownerKind: 'SPARE',
        ownerRef: line?.description || `line-${lineIndex}`,
        angle: 'INSPECTION',
        caption: `${line?.description || 'Spare part'} — ${kind === 'PHOTO' ? 'damage photo' : 'damage video'}`,
        dataUrl:
          kind === 'PHOTO'
            ? placeholderPhoto(line?.description || 'Spare part', 20)
            : placeholderVideo(line?.description || 'Spare part'),
        mediaKind: kind,
      });
      setEvidence((prev) => ({
        ...prev,
        [lineIndex]: { ...prev[lineIndex], [kind === 'PHOTO' ? 'photoId' : 'videoId']: media.id },
      }));
      toast(kind === 'PHOTO' ? 'Photo attached to the request' : 'Video attached to the request', 'success');
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setAttaching(null);
    }
  }

  async function save() {
    setBusy(true);
    try {
      if (mode === 'voice') {
        await endpoints.requestSpares(job.id, { voiceTranscript: voice, voiceNote: 'recorded on device' });
      } else {
        await endpoints.requestSpares(job.id, {
          items: lines.filter((l) => l.description.trim()),
          linkedPhotoIds,
        });
      }
      toast('Spare request sent to the floor manager', 'success');
      onSaved();
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open onOpenChange={(open) => !open && onClose()}>
      <ModalContent size="lg">
        <ModalHeader>
          <ModalTitle>Request parts</ModalTitle>
        </ModalHeader>
        <ModalBody>
          <div className="mb-carbon-04 flex border-b border-border">
            {(['form', 'voice'] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setMode(m)}
                className={cn(
                  'border-b-2 px-carbon-04 py-carbon-03 text-sm font-medium transition-colors',
                  mode === m
                    ? 'border-carbon-blue-60 text-carbon-blue-70'
                    : 'border-transparent text-carbon-gray-60 hover:text-foreground',
                )}
              >
                {m === 'form' ? 'Structured request' : 'Voice request'}
              </button>
            ))}
          </div>

          {mode === 'form' ? (
            <>
              <p className="mb-carbon-04 text-sm text-carbon-gray-60">
                Items marked as needing attention on the inspection sheet are pre-filled here. The floor manager turns
                these into a priced request.
              </p>
              <div className="space-y-carbon-03">
                {lines.map((line, index) => (
                  <div key={index} className="flex flex-wrap items-center gap-carbon-03">
                    <Input
                      placeholder="Description"
                      value={line.description}
                      onChange={(e) =>
                        setLines((prev) =>
                          prev.map((l, i) => (i === index ? { ...l, description: e.target.value } : l)),
                        )
                      }
                      className="min-w-[140px] flex-[2]"
                    />
                    <Input
                      className="min-w-[90px] flex-1 font-mono"
                      placeholder="Part no."
                      value={line.partNumber}
                      onChange={(e) =>
                        setLines((prev) =>
                          prev.map((l, i) => (i === index ? { ...l, partNumber: e.target.value } : l)),
                        )
                      }
                    />
                    <Input
                      type="number"
                      min={1}
                      value={line.quantity}
                      onChange={(e) =>
                        setLines((prev) =>
                          prev.map((l, i) => (i === index ? { ...l, quantity: Number(e.target.value) } : l)),
                        )
                      }
                      className="w-16"
                    />
                    <label className="flex items-center gap-carbon-02 whitespace-nowrap text-xs">
                      <Checkbox
                        checked={line.isBlocking}
                        onCheckedChange={(v) =>
                          setLines((prev) =>
                            prev.map((l, i) => (i === index ? { ...l, isBlocking: Boolean(v) } : l)),
                          )
                        }
                      />
                      Blocking
                    </label>
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={attaching === index}
                      onClick={() => attach(index, 'PHOTO')}
                      title="Attach a damage photo to this line"
                    >
                      <Camera className={cn('h-3.5 w-3.5', evidence[index]?.photoId && 'text-carbon-green-60')} />
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={attaching === index}
                      onClick={() => attach(index, 'VIDEO')}
                      title="Attach a damage video to this line"
                    >
                      <Video className={cn('h-3.5 w-3.5', evidence[index]?.videoId && 'text-carbon-green-60')} />
                    </Button>
                  </div>
                ))}
              </div>
              <Button
                size="sm"
                variant="ghost"
                className="mt-carbon-03"
                onClick={() =>
                  setLines((prev) => [...prev, { description: '', partNumber: '', quantity: 1, isBlocking: true }])
                }
              >
                <Plus className="mr-2 h-3.5 w-3.5" />
                Add line
              </Button>
            </>
          ) : (
            <>
              <Label htmlFor="voice-req" className="label-01 mb-carbon-02 block font-semibold text-carbon-gray-70">
                Describe the requirement
              </Label>
              <TextArea
                id="voice-req"
                placeholder="e.g. Front brake pads worn, need a set"
                value={voice}
                onChange={(e) => setVoice(e.target.value)}
                rows={3}
              />
              <div className="mt-carbon-04 bg-carbon-gray-10 p-carbon-04">
                <div className="flex items-center gap-carbon-02">
                  <span className="text-sm font-medium">Voice request</span>
                  <Tag variant="yellow" size="sm" className="ml-auto">
                    Fake transcription
                  </Tag>
                </div>
                <p className="mt-carbon-02 text-xs text-carbon-gray-60">
                  A voice request creates one placeholder item. The floor manager structures it into a part number and
                  quantity before anything is quoted.
                </p>
              </div>
            </>
          )}
        </ModalBody>
        <ModalFooter>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={busy || (mode === 'voice' ? !voice.trim() : lines.every((l) => !l.description.trim()))}
            onClick={save}
          >
            Send request
          </Button>
        </ModalFooter>
      </ModalContent>
    </Modal>
  );
}

