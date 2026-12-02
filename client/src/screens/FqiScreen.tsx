/** FQI Inspector: checklist, test ride, health card, pass or reject (BUILD_SPEC §12). */
import { useEffect, useState } from 'react';
import { stageLabel, type InspectionAnswer, type SessionUser } from '@workshop/shared';
import { endpoints } from '@/lib/api';
import { useAsync, useNotify, usePolling } from '@/components/common';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { InlineLoading } from '@/components/ui/inline-loading';
import { Input } from '@/components/ui/input';
import { Modal, ModalBody, ModalContent, ModalFooter, ModalHeader, ModalTitle } from '@/components/ui/modal';
import { Notification } from '@/components/ui/notification';
import { Progress } from '@/components/ui/progress';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Tag } from '@/components/ui/tag';
import { TextArea } from '@/components/ui/text-area';
import { cn } from '@/lib/utils';
import { Camera, Mic } from 'lucide-react';
import { placeholderPhoto } from './GateScreen';

export function FqiScreen({ session, onOpenJob }: { session: SessionUser; onOpenJob: (id: string) => void }) {
  const queue = useAsync(() => endpoints.fqiQueue(), [session.centreId]);
  usePolling(queue.reload, 5000);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const rows = queue.data ?? [];
  const selected = selectedId ? (rows.find((r: any) => r.id === selectedId) ?? null) : (rows[0] ?? null);

  if (queue.loading && !queue.data) return <InlineLoading status="active" description="Loading inspection queue" />;
  if (queue.error) {
    return (
      <Notification variant="error" title="Could not load the inspection queue">
        {queue.error}
      </Notification>
    );
  }

  return (
    <div className="grid h-[calc(100vh-6rem)] grid-cols-1 gap-carbon-05 lg:grid-cols-[300px_1fr]">
      <aside className="min-h-0 overflow-y-auto border border-border bg-background">
        <div className="border-b border-border px-carbon-04 py-carbon-04">
          <h1 className="text-base font-semibold">Quality control</h1>
          <p className="caption-01 text-carbon-gray-60">{rows.length} job(s) awaiting inspection</p>
        </div>
        {rows.length === 0 ? (
          <p className="px-carbon-04 py-carbon-05 text-sm text-carbon-gray-60">No vehicles are waiting for inspection.</p>
        ) : (
          rows.map((job: any) => {
            const flags = JSON.parse(String(job.flags ?? '[]'));
            return (
              <button
                key={job.id}
                onClick={() => setSelectedId(job.id)}
                className={cn(
                  'w-full border-b border-border px-carbon-04 py-carbon-03 text-left transition-colors',
                  'hover:bg-carbon-gray-10 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
                  selected?.id === job.id && 'bg-carbon-blue-10',
                )}
              >
                <div className="font-mono text-xs font-semibold">{job.registration_no}</div>
                <div className="text-[11px] text-carbon-gray-60">{job.model}</div>
                <div className="mt-carbon-02 flex flex-wrap gap-1">
                  <Tag size="sm">{stageLabel(job.stage)}</Tag>
                  {flags.includes('HEALTH_CARD_MISSING') ? (
                    <Tag size="sm" variant="yellow">
                      No health card
                    </Tag>
                  ) : null}
                </div>
              </button>
            );
          })
        )}
      </aside>

      <div className="min-h-0 overflow-y-auto">
        {!selected ? (
          <Notification variant="info" title="Nothing in the queue">
            Jobs arrive here when every task is complete and no spare or approval is open.
          </Notification>
        ) : (
          <FqiPanel job={selected} onOpenJob={onOpenJob} onChanged={() => queue.reload()} />
        )}
      </div>
    </div>
  );
}

function FqiPanel({ job, onOpenJob, onChanged }: { job: any; onOpenJob: (id: string) => void; onChanged: () => void }) {
  const state = useAsync(() => endpoints.fqi(job.id), [job.id, job.stage]);
  const detail = useAsync(() => endpoints.job(job.id), [job.id, job.stage]);
  const board = useAsync(() => endpoints.board(), [job.id]);
  const technicians = board.data?.technicians ?? [];
  const toast = useNotify();
  const [busy, setBusy] = useState(false);
  const [answers, setAnswers] = useState<InspectionAnswer[]>([]);
  const [remarks, setRemarks] = useState('');
  const [showRide, setShowRide] = useState(false);
  const [showReject, setShowReject] = useState(false);
  const [voiceBusy, setVoiceBusy] = useState(false);
  const [capturingId, setCapturingId] = useState<string | null>(null);
  const [evidence, setEvidence] = useState<Record<string, string>>({});

  const cycle = state.data?.currentCycle;
  const checklist = state.data?.checklist;
  const ride = state.data?.testRide;

  useEffect(() => {
    if (cycle?.answers?.length) {
      setAnswers(cycle.answers);
      setRemarks(cycle.generalRemarks ?? '');
    } else if (checklist) {
      setAnswers(checklist.items.map((item) => ({ itemId: item.id, result: 'NA' as const, photoIds: [] })));
      setRemarks('');
    }
  }, [cycle?.id, checklist?.id]);

  async function act(fn: () => Promise<unknown>, label: string) {
    setBusy(true);
    try {
      await fn();
      state.reload();
      detail.reload();
      onChanged();
      toast(label, 'success');
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  }

  async function saveAnswers(next: InspectionAnswer[], nextRemarks = remarks) {
    if (!cycle) return;
    await endpoints.saveFqiAnswers(job.id, { cycleId: cycle.id, answers: next, generalRemarks: nextRemarks });
  }

  /**
   * A QC result is only worth recording with the photo that proves it. The upload
   * goes through the same media pipeline as every other photo, and the id is
   * stored on the checklist answer so the server can refuse an unevidenced pass.
   */
  async function captureCheckPhoto(itemId: string, label: string) {
    if (!cycle) return;
    setCapturingId(itemId);
    try {
      const media = await endpoints.media(job.id, {
        ownerKind: 'FQI',
        ownerRef: itemId,
        angle: 'INSPECTION',
        caption: `${label} — QC check photo`,
        dataUrl: placeholderPhoto(label, 205),
      });
      const next = answers.map((a) =>
        a.itemId === itemId ? { ...a, photoIds: [...(a.photoIds ?? []), media.id] } : a,
      );
      setAnswers(next);
      setEvidence((prev) => ({ ...prev, [itemId]: placeholderPhoto(label, 205) }));
      await saveAnswers(next);
      toast('Check photo attached', 'success');
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setCapturingId(null);
    }
  }

  async function setAnswer(itemId: string, result: 'PASS' | 'FAIL' | 'NA', remark?: string) {
    const next = answers.map((a) => (a.itemId === itemId ? { ...a, result, remark: remark ?? a.remark } : a));
    setAnswers(next);
    if (cycle) {
      try {
        await saveAnswers(next);
      } catch {
        /* the explicit save button reports errors */
      }
    }
  }

  async function draftRemarks() {
    if (!cycle) return;
    setVoiceBusy(true);
    try {
      const result = await endpoints.voiceRemark(job.id, { cycleId: cycle.id, hint: 'brake' });
      setRemarks(result.transcript);
      await saveAnswers(answers, result.transcript);
      toast('Draft remarks generated from the voice note. Edit before saving.', 'success');
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setVoiceBusy(false);
    }
  }

  const passed = answers.filter((a) => a.result === 'PASS').length;
  const failed = answers.filter((a) => a.result === 'FAIL').length;
  const unchecked = answers.filter((a) => a.result === 'NA').length;
  const missingPhotos = answers.filter(
    (a) => (a.result === 'PASS' || a.result === 'FAIL') && (a.photoIds?.filter(Boolean).length ?? 0) === 0,
  ).length;
  const requiresRide = detail.data ? requiresTestRideForJob(detail.data) : false;
  const completion = answers.length ? ((answers.length - unchecked) / answers.length) * 100 : 0;

  return (
    <div className="space-y-carbon-05">
      <Card>
        <CardContent className="flex flex-wrap items-center gap-carbon-03 pt-carbon-05">
          <div>
            <div className="flex items-center gap-carbon-03">
              <span className="font-mono text-base font-semibold">{job.registration_no}</span>
              <Tag variant="blue" size="sm">
                {stageLabel(job.stage)}
              </Tag>
            </div>
            <div className="text-xs text-carbon-gray-60">{job.model}</div>
          </div>
          <div className="ml-auto flex gap-carbon-03">
            <Button size="sm" variant="ghost" onClick={() => onOpenJob(job.id)}>
              Full view
            </Button>
            {job.stage === 'READY_FOR_FQI' ? (
              <Button size="sm" disabled={busy} onClick={() => act(() => endpoints.command(job.id, 'startFqi'), 'Inspection started')}>
                Start inspection
              </Button>
            ) : null}
          </div>
        </CardContent>
      </Card>

      {state.data?.healthCard ? (
        <Notification
          variant={state.data.healthCard.present ? 'success' : 'warning'}
          title={state.data.healthCard.present ? 'Health card available' : 'Health card missing in MSD'}
        >
          {state.data.healthCard.cardNo ? (
            <span className="font-mono text-xs">{state.data.healthCard.cardNo}</span>
          ) : (
            <div className="space-y-carbon-03">
              <p className="text-xs">
                A missing card does not block the inspection, but it is flagged and the works manager is alerted.
              </p>
              <Button
                size="sm"
                variant="tertiary"
                onClick={() =>
                  act(
                    () => endpoints.healthCardMissing(job.id, { reason: 'Not present in the MSD record' }),
                    'Reported to the works manager',
                  )
                }
              >
                Report with reason
              </Button>
            </div>
          )}
        </Notification>
      ) : null}

      {cycle ? (
        <>
          <Card>
            <CardHeader className="flex-row items-center gap-carbon-03">
              <CardTitle>Cycle {cycle.cycleNumber}</CardTitle>
              <Tag
                variant={cycle.outcome === 'PASSED' ? 'green' : cycle.outcome === 'REJECTED' ? 'red' : 'yellow'}
                size="sm"
                className="ml-auto"
              >
                {cycle.outcome ?? 'In progress'}
              </Tag>
            </CardHeader>
            <CardContent>
              <div className="caption-01 mb-carbon-03 text-carbon-gray-60">{cycle.checklistName}</div>
              <div className="mb-carbon-02 flex items-center gap-carbon-04 text-xs">
                <span className="text-carbon-green-60">{passed} pass</span>
                <span className="text-carbon-red-60">{failed} fail</span>
                <span className="text-carbon-gray-60">{unchecked} unchecked</span>
                {missingPhotos > 0 ? (
                  <span className="text-carbon-yellow-70">{missingPhotos} without photo</span>
                ) : (
                  <span className="text-carbon-green-60">all photographed</span>
                )}
              </div>
              <Progress value={completion} status={failed > 0 ? 'error' : completion === 100 ? 'success' : 'default'} />
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex-row items-center gap-carbon-03 border-b border-border">
              <CardTitle>Checklist</CardTitle>
              <span className="ml-auto caption-01 text-carbon-gray-60">{checklist?.items.length ?? 0} items</span>
            </CardHeader>
            <div>
              {checklist?.items.map((item) => {
                const answer = answers.find((a) => a.itemId === item.id);
                const checked = answer?.result === 'PASS' || answer?.result === 'FAIL';
                const photos = answer?.photoIds?.filter(Boolean) ?? [];
                return (
                  <div key={item.id} className="border-b border-border px-carbon-05 py-carbon-03 last:border-0">
                    <div className="flex flex-wrap items-center gap-carbon-03">
                      <span className="flex-1 text-sm">{item.label}</span>
                      <div className="flex gap-1">
                        {(['PASS', 'FAIL', 'NA'] as const).map((option) => (
                          <button
                            key={option}
                            type="button"
                            onClick={() => setAnswer(item.id, option)}
                            className={cn(
                              'border px-carbon-03 py-0.5 text-[11px] font-medium transition-colors',
                              'focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
                              answer?.result === option
                                ? option === 'PASS'
                                  ? 'border-carbon-green-60 bg-carbon-green-60 text-white'
                                  : option === 'FAIL'
                                    ? 'border-carbon-red-60 bg-carbon-red-60 text-white'
                                    : 'border-carbon-gray-60 bg-carbon-gray-60 text-white'
                                : 'border-border text-carbon-gray-70 hover:border-carbon-gray-50',
                            )}
                          >
                            {option === 'NA' ? 'N/A' : option === 'PASS' ? 'Pass' : 'Fail'}
                          </button>
                        ))}
                      </div>
                    </div>
                    {answer?.result === 'FAIL' ? (
                      <Input
                        className="mt-carbon-02"
                        placeholder="Remark required for a failed item"
                        value={answer.remark ?? ''}
                        onChange={(e) => setAnswer(item.id, 'FAIL', e.target.value)}
                      />
                    ) : null}
                    {checked ? (
                      <div className="mt-carbon-02 flex flex-wrap items-center gap-carbon-02">
                        <Button
                          size="sm"
                          variant="tertiary"
                          disabled={capturingId === item.id}
                          onClick={() => captureCheckPhoto(item.id, item.label)}
                        >
                          <Camera className="mr-2 h-3.5 w-3.5" />
                          {photos.length > 0 ? 'Retake check photo' : 'Capture check photo'}
                        </Button>
                        {photos.length > 0 ? (
                          <>
                            <div className="h-9 w-12 overflow-hidden border border-border">
                              <img src={evidence[item.id]} alt={`${item.label} check photo`} className="h-full w-full object-cover" />
                            </div>
                            <Tag variant="green" size="sm">
                              {photos.length} photo{photos.length > 1 ? 's' : ''} attached
                            </Tag>
                          </>
                        ) : (
                          <Tag variant="yellow" size="sm">
                            Photo required to pass
                          </Tag>
                        )}
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </Card>

          <Card>
            <CardHeader className="flex-row items-center gap-carbon-03 border-b border-border">
              <CardTitle>General remarks</CardTitle>
              <Button size="sm" variant="ghost" className="ml-auto" disabled={voiceBusy} onClick={draftRemarks}>
                <Mic className="mr-2 h-3.5 w-3.5" />
                {voiceBusy ? 'Transcribing…' : 'Voice to text'}
              </Button>
            </CardHeader>
            <CardContent className="pt-carbon-04">
              <TextArea
                placeholder="Anything the next person needs to know"
                value={remarks}
                onChange={(e) => setRemarks(e.target.value)}
                rows={3}
              />
              <p className="mt-carbon-02 caption-01 text-carbon-gray-60">
                The demo uses a mocked speech-to-text adapter. Audio and editable text are both kept; no real speech
                service is called.
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex-row items-center gap-carbon-03">
              <CardTitle>Test ride</CardTitle>
              <Tag variant={requiresRide ? 'yellow' : 'gray'} size="sm" className="ml-auto">
                {requiresRide ? 'Required for this job' : 'Optional'}
              </Tag>
            </CardHeader>
            <CardContent>
              {ride ? (
                <>
                  <div className="grid grid-cols-2 gap-carbon-04 text-sm">
                    <div>
                      <div className="label-01 font-semibold uppercase tracking-wide text-carbon-gray-60">
                        Odometer OUT → IN
                      </div>
                      <div className="tnum">
                        {ride.outKm.toLocaleString('en-IN')} → {ride.inKm.toLocaleString('en-IN')} km
                      </div>
                    </div>
                    <div>
                      <div className="label-01 font-semibold uppercase tracking-wide text-carbon-gray-60">Distance</div>
                      <div className="flex items-center gap-carbon-02 tnum">
                        {ride.distanceKm} km
                        {ride.flagged ? (
                          <Tag variant="yellow" size="sm">
                            &gt;20 km flagged
                          </Tag>
                        ) : null}
                      </div>
                    </div>
                  </div>
                  <Button size="sm" variant="ghost" className="mt-carbon-03" onClick={() => setShowRide(true)}>
                    Record another ride
                  </Button>
                </>
              ) : (
                <Button size="sm" onClick={() => setShowRide(true)}>
                  Record test ride
                </Button>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="border-b border-border">
              <CardTitle>Decision</CardTitle>
            </CardHeader>
            <CardContent className="space-y-carbon-03 pt-carbon-04">
              <div className="flex flex-wrap gap-carbon-03">
                <Button variant="danger-tertiary" size="sm" disabled={busy} onClick={() => setShowReject(true)}>
                  Reject
                </Button>
                <Button
                  size="sm"
                  disabled={busy || unchecked > 0 || failed > 0 || missingPhotos > 0}
                  onClick={() => act(() => endpoints.command(job.id, 'passFqi'), 'Inspection passed')}
                >
                  Pass inspection
                </Button>
                <Button size="sm" variant="ghost" disabled={busy} onClick={() => act(() => saveAnswers(answers), 'Checklist saved')}>
                  Save progress
                </Button>
              </div>
              {missingPhotos > 0 ? (
                <p className="caption-01 text-carbon-yellow-70">
                  {missingPhotos} checked item(s) still need a photo of what was inspected.
                </p>
              ) : null}
              {unchecked > 0 ? (
                <p className="caption-01 text-carbon-gray-60">
                  {unchecked} item(s) still need a result before the job can pass.
                </p>
              ) : null}
              {failed > 0 ? (
                <p className="caption-01 text-carbon-red-60">
                  {failed} item(s) fail. Reject the job so the original technician gets the rework.
                </p>
              ) : null}
            </CardContent>
          </Card>
        </>
      ) : (
        <Notification variant="info">
          Start the inspection to open a new checklist cycle. Every cycle is kept so first-pass and repeat rework can be
          measured separately.
        </Notification>
      )}

      {showRide && cycle ? (
        <TestRideModal
          jobId={job.id}
          cycleId={cycle.id}
          onClose={() => setShowRide(false)}
          onDone={() => {
            setShowRide(false);
            state.reload();
          }}
        />
      ) : null}

      {showReject ? (
        <RejectModal
          jobId={job.id}
          technicians={technicians}
          currentTechnicianId={job.assignedTechnicianId}
          onClose={() => setShowReject(false)}
          onDone={() => {
            setShowReject(false);
            state.reload();
            detail.reload();
            onChanged();
          }}
        />
      ) : null}
    </div>
  );
}

function requiresTestRideForJob(detail: import('@workshop/shared').JobDetail): boolean {
  if (detail.jobType === 'BREAKDOWN') return true;
  return (detail.voc?.complaints ?? []).some((c) => /brake|engine/i.test(c));
}

function TestRideModal({
  jobId,
  cycleId,
  onClose,
  onDone,
}: {
  jobId: string;
  cycleId: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const [outKm, setOutKm] = useState('12000');
  const [inKm, setInKm] = useState('12010');
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const toast = useNotify();
  const invalid = Number(inKm) < Number(outKm);
  const distance = Math.max(0, Number(inKm) - Number(outKm));
  const flagged = distance > 20;

  async function submit() {
    setBusy(true);
    try {
      await endpoints.recordTestRide(jobId, { cycleId, outKm: Number(outKm), inKm: Number(inKm), notes });
      toast('Test ride recorded', 'success');
      onDone();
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
          <ModalTitle>Record test ride</ModalTitle>
        </ModalHeader>
        <ModalBody className="space-y-carbon-04">
          <div className="grid grid-cols-2 gap-carbon-04">
            <div>
              <label className="label-01 mb-carbon-02 block font-semibold text-carbon-gray-70">
                Odometer OUT (km)
              </label>
              <Input value={outKm} onChange={(e) => setOutKm(e.target.value)} inputMode="numeric" />
            </div>
            <div>
              <label className="label-01 mb-carbon-02 block font-semibold text-carbon-gray-70">
                Odometer IN (km)
              </label>
              <Input value={inKm} onChange={(e) => setInKm(e.target.value)} inputMode="numeric" error={invalid} />
            </div>
          </div>
          {invalid ? (
            <p className="text-xs text-carbon-red-60">IN km must be greater than or equal to OUT km.</p>
          ) : (
            <p className="text-xs text-carbon-gray-60">
              Distance {distance} km{flagged ? ' — above the 20 km threshold and will be flagged' : ''}
            </p>
          )}
          <div>
            <label className="label-01 mb-carbon-02 block font-semibold text-carbon-gray-70">Notes</label>
            <TextArea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} />
          </div>
        </ModalBody>
        <ModalFooter>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={busy || invalid || !outKm || !inKm} onClick={submit}>
            Save ride
          </Button>
        </ModalFooter>
      </ModalContent>
    </Modal>
  );
}

function RejectModal({
  jobId,
  technicians,
  currentTechnicianId,
  onClose,
  onDone,
}: {
  jobId: string;
  technicians: import('@workshop/shared').Technician[];
  currentTechnicianId: string | null;
  onClose: () => void;
  onDone: () => void;
}) {
  const [reason, setReason] = useState('');
  const [technicianId, setTechnicianId] = useState(currentTechnicianId ?? '');
  const [busy, setBusy] = useState(false);
  const toast = useNotify();

  async function submit() {
    setBusy(true);
    try {
      await endpoints.command(jobId, 'rejectFqi', { reason, technicianId: technicianId || undefined });
      toast('Rejected. Rework is queued with a technician and the floor manager is alerted.', 'success');
      onDone();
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
          <ModalTitle>Reject at inspection</ModalTitle>
        </ModalHeader>
        <ModalBody className="space-y-carbon-03">
          <div>
            <label className="label-01 mb-carbon-02 block font-semibold text-carbon-gray-70">Reason (required)</label>
            <TextArea
              placeholder="e.g. Brake pedal free play is 28 mm against the 15–20 mm specification"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              rows={3}
            />
          </div>
          <div>
            <label className="label-01 mb-carbon-02 block font-semibold text-carbon-gray-70">
              Send the rework to
            </label>
            <Select value={technicianId || 'auto'} onValueChange={(v) => setTechnicianId(v === 'auto' ? '' : v)}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="auto">Best available technician</SelectItem>
                {technicians.map((tech) => (
                  <SelectItem key={tech.userId} value={tech.userId}>
                    {tech.name}
                    {tech.userId === currentTechnicianId ? ' (original)' : ''}
                    {tech.checkedIn ? '' : ' — absent'}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <p className="caption-01 text-carbon-gray-60">
            The rework goes to the technician you choose, with a service bay reserved. The floor manager and that
            technician are notified immediately.
          </p>
        </ModalBody>
        <ModalFooter>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="danger" disabled={busy || !reason.trim()} onClick={submit}>
            Reject and assign rework
          </Button>
        </ModalFooter>
      </ModalContent>
    </Modal>
  );
}
