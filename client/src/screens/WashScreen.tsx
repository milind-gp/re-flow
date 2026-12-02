/** Washing supervisor: pre-wash and post-wash queues (BUILD_SPEC §7). */
import { useEffect, useState } from 'react';
import { formatTime, stageLabel, type SessionUser } from '@workshop/shared';
import { cn } from '@/lib/utils';
import { endpoints } from '@/lib/api';
import { useAsync, useNotify, usePolling } from '@/components/common';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { InlineLoading } from '@/components/ui/inline-loading';
import { Modal, ModalBody, ModalContent, ModalFooter, ModalHeader, ModalTitle } from '@/components/ui/modal';
import { Notification } from '@/components/ui/notification';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Tag } from '@/components/ui/tag';
import { Camera, Clock, Droplets } from 'lucide-react';
import { placeholderPhoto } from './GateScreen';

export function WashScreen({ session, onOpenJob }: { session: SessionUser; onOpenJob: (id: string) => void }) {
  const [tab, setTab] = useState<'pre' | 'post'>('pre');
  const board = useAsync(() => endpoints.board(), [session.centreId]);
  usePolling(board.reload, 3000);
  const toast = useNotify();
  const [busy, setBusy] = useState(false);
  const [photoFor, setPhotoFor] = useState<{ jobId: string; kind: 'PRE' | 'POST' } | null>(null);

  const jobs = board.data?.jobs ?? [];
  const preQueue = jobs.filter((j: any) => j.stage === 'PRE_WASH');
  const postQueue = jobs.filter((j: any) => j.stage === 'POST_WASH');
  const settings = board.data?.settings;
  const bays = board.data?.bays ?? [];
  const washBays = bays.filter((b) => b.capability === 'WASH');
  const freeWashBays = washBays.filter((b) => b.status === 'FREE').length;

  async function act(fn: () => Promise<unknown>, label: string) {
    setBusy(true);
    try {
      await fn();
      board.reload();
      toast(label, 'success');
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  }

  async function skip(jobId: string, reason: string) {
    await act(
      () => endpoints.command(jobId, 'skipWash', { reason }),
      'Wash skipped. The bike moves on without using a wash bay.',
    );
  }
  if (board.loading && !board.data) return <InlineLoading status="active" description="Loading wash queues" />;
  if (board.error) {
    return (
      <Notification variant="error" title="Could not load the wash queue">
        {board.error}
      </Notification>
    );
  }

  const queue = tab === 'pre' ? preQueue : postQueue;

  return (
    <div className="space-y-carbon-05">
      <header className="flex flex-wrap items-start gap-carbon-03">
        <div>
          <h1 className="heading-04 font-semibold">Washing</h1>
          <p className="helper-text-01 text-carbon-gray-60">
            Pre-wash before technician work and post-wash before delivery. An after photo is required to complete each
            wash.
          </p>
        </div>
        <Tag variant="blue" className="ml-auto">
          {session.centreName}
        </Tag>
      </header>

      <div className="grid grid-cols-2 gap-carbon-03 lg:grid-cols-5">
        <Metric label="Pre-wash queue" value={preQueue.length} hint="Before technician work" />
        <Metric label="Post-wash queue" value={postQueue.length} hint="Before delivery" />
        <Metric
          label="Wash bays free"
          value={`${freeWashBays} / ${washBays.length}`}
          hint={freeWashBays === 0 ? 'Every bay is washing a bike' : 'Ready to take a bike'}
        />
        <Metric label="Skip count" value={settings?.preWashSkipCount ?? 0} hint="Daily arrivals that skip pre-wash" />
        <Metric
          label="Skip when bay free"
          value={settings?.skipWashWhenBayFree ? 'On' : 'Off'}
          hint="Empty service bay beats the wash queue"
        />
      </div>

      <Card>
        <CardHeader className="flex-row items-center gap-carbon-03 border-b border-border">
          <Droplets className="h-4 w-4 text-carbon-cyan-60" />
          <CardTitle>Wash bays</CardTitle>
          <span className="ml-auto caption-01 text-carbon-gray-60">
            {freeWashBays} free of {washBays.length}
          </span>
        </CardHeader>
        <CardContent className="grid grid-cols-1 gap-carbon-03 pt-carbon-04 sm:grid-cols-2">
          {washBays.map((bay) => {
            const inside = jobs.find((j: any) => j.assignedBayId === bay.id && ['PRE_WASH', 'POST_WASH'].includes(j.stage));
            return (
              <div
                key={bay.id}
                className={cn(
                  'border border-border border-l-4 p-carbon-03',
                  inside ? 'border-l-carbon-blue-60 bg-carbon-blue-10' : 'border-l-carbon-green-60 bg-carbon-green-10',
                )}
              >
                <div className="flex items-center gap-carbon-02">
                  <span className="font-mono text-xs font-bold">{bay.code}</span>
                  <Tag size="sm" variant={inside ? 'blue' : 'green'}>
                    {inside ? 'Washing' : 'Free'}
                  </Tag>
                  {inside?.washStartedAt ? (
                    <span className="ml-auto">
                      <WashTimer startedAt={inside.washStartedAt} benchmarkMinutes={inside.stage === 'PRE_WASH' ? settings?.preWashMinutes : settings?.postWashMinutes} />
                    </span>
                  ) : null}
                </div>
                {inside ? (
                  <div className="mt-carbon-02">
                    <div className="font-mono text-sm font-semibold">{inside.registrationNo}</div>
                    <div className="text-[11px] text-carbon-gray-70">
                      {inside.model} · {inside.stage === 'PRE_WASH' ? 'pre-wash' : 'post-wash'}
                      {inside.washStartedAt ? ` · started ${formatTime(inside.washStartedAt)}` : ' · not started yet'}
                    </div>
                    <button
                      type="button"
                      onClick={() => onOpenJob(inside.id)}
                      className="mt-carbon-02 text-[10px] font-semibold text-carbon-blue-70 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      Open job
                    </button>
                  </div>
                ) : (
                  <div className="mt-carbon-02 text-[11px] text-carbon-gray-60">No bike in this bay.</div>
                )}
              </div>
            );
          })}
        </CardContent>
      </Card>

      {settings && (settings.preWashSkipCount > 0 || settings.skipWashWhenBayFree) ? (
        <Notification variant="info">
          {settings.skipWashWhenBayFree ? (
            <>
              A motorbike skips the pre-wash whenever a compatible service bay is standing empty, so a free technician is
              never left waiting for a wash. {settings.preWashSkipCount > 0 ? 'Otherwise the first ' : ''}
              {settings.preWashSkipCount > 0 ? <strong>{settings.preWashSkipCount}</strong> : null}
              {settings.preWashSkipCount > 0 ? ' arrivals each day also go straight to a bay.' : ''}
            </>
          ) : (
            <>
              The first <strong>{settings.preWashSkipCount}</strong> arrivals each day skip the pre-wash and go straight
              to a bay.
            </>
          )}
        </Notification>
      ) : null}

      <Tabs value={tab} onValueChange={(v) => setTab(v as 'pre' | 'post')}>
        <TabsList>
          <TabsTrigger value="pre">Pre-wash ({preQueue.length})</TabsTrigger>
          <TabsTrigger value="post">Post-wash ({postQueue.length})</TabsTrigger>
        </TabsList>

        <TabsContent value={tab} className="mt-carbon-04">
          {queue.length === 0 ? (
            <Card>
              <CardContent className="text-sm text-carbon-gray-60">
                No vehicles in the {tab === 'pre' ? 'pre-wash' : 'post-wash'} queue.
              </CardContent>
            </Card>
          ) : (
            <div className="space-y-carbon-03">
              {queue.map((job: any) => (
                <Card key={job.id}>
                  <CardHeader className="flex-row items-center gap-carbon-03 border-b border-border">
                    <Droplets className="h-4 w-4 text-carbon-cyan-60" />
                    <span className="font-mono text-sm font-semibold">{job.registrationNo}</span>
                    <span className="text-carbon-gray-60">· {job.model}</span>
                    <Tag variant="blue" size="sm" className="ml-auto">
                      {stageLabel(job.stage)}
                    </Tag>
                    <Button size="sm" variant="ghost" onClick={() => onOpenJob(job.id)}>
                      Open
                    </Button>
                  </CardHeader>
                  <CardContent className="flex flex-wrap items-center gap-carbon-03 pt-carbon-04">
                    <span className="caption-01 text-carbon-gray-60">
                      {job.customerName} · inward {formatTime(job.inwardAt)}
                    </span>
                    {job.washStartedAt ? (
                      <WashTimer
                        startedAt={job.washStartedAt}
                        benchmarkMinutes={tab === 'pre' ? settings?.preWashMinutes : settings?.postWashMinutes}
                      />
                    ) : null}
                    <div className="ml-auto flex flex-wrap gap-carbon-02">
                      {job.washStartedAt ? (
                        <Button
                          size="sm"
                          disabled={busy}
                          onClick={() => setPhotoFor({ jobId: job.id, kind: tab === 'pre' ? 'PRE' : 'POST' })}
                        >
                          Complete wash
                        </Button>
                      ) : (
                        <Button
                          size="sm"
                          disabled={busy}
                          onClick={() =>
                            act(
                              () => endpoints.command(job.id, tab === 'pre' ? 'startPreWash' : 'startPostWash'),
                              tab === 'pre' ? 'Pre-wash started in a wash bay' : 'Post-wash started in a wash bay',
                            )
                          }
                        >
                          {tab === 'pre' ? 'Start wash' : 'Start post-wash'}
                        </Button>
                      )}
                      <Button
                        size="sm"
                        variant="tertiary"
                        disabled={busy}
                        onClick={() => setPhotoFor({ jobId: job.id, kind: tab === 'pre' ? 'PRE' : 'POST' })}
                      >
                        <Camera className="mr-2 h-3.5 w-3.5" />
                        Before &amp; after photos
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={busy}
                        onClick={() => skip(job.id, tab === 'pre' ? 'Bike does not need a pre-wash' : 'Bike does not need a post-wash')}
                      >
                        Skip wash
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          )}
        </TabsContent>
      </Tabs>

      {photoFor ? (
        <PhotoCompleteModal
          kind={photoFor.kind}
          jobId={photoFor.jobId}
          onClose={() => setPhotoFor(null)}
          onDone={() => {
            setPhotoFor(null);
            board.reload();
          }}
        />
      ) : null}
    </div>
  );
}

function PhotoCompleteModal({
  kind,
  jobId,
  onClose,
  onDone,
}: {
  kind: 'PRE' | 'POST';
  jobId: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const [before, setBefore] = useState<string | null>(null);
  const [after, setAfter] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const toast = useNotify();

  async function submit() {
    setBusy(true);
    try {
      const beforeMedia = before
        ? await endpoints.media(jobId, {
            ownerKind: 'WASH',
            angle: 'WASH_BEFORE',
            dataUrl: before,
            caption: 'Before wash',
          })
        : null;
      const afterMedia = await endpoints.media(jobId, {
        ownerKind: 'WASH',
        angle: 'WASH_AFTER',
        dataUrl: after,
        caption: 'After wash',
      });
      const startCommand = kind === 'PRE' ? 'startPreWash' : 'startPostWash';
      const completeCommand = kind === 'PRE' ? 'completePreWash' : 'completePostWash';
      // Start is a no-op when the wash is already running, so calling it here is
      // safe and keeps one path for both "start and finish" and "finish".
      await endpoints.command(jobId, startCommand, beforeMedia ? { beforePhotoId: beforeMedia.id } : {});
      await endpoints.command(jobId, completeCommand, { afterPhotoId: afterMedia.id });
      toast(
        kind === 'PRE' ? 'Pre-wash complete. Job is ready for assignment.' : 'Post-wash complete. Job is ready for delivery.',
        'success',
      );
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
          <ModalTitle>Capture wash photos</ModalTitle>
        </ModalHeader>
        <ModalBody>
          <p className="mb-carbon-04 text-sm text-carbon-gray-60">
            The before photo records the vehicle's condition on arrival, so existing scratches are never blamed on the
            washer. The after photo is mandatory and is the proof attached to the job.
          </p>
          <div className="grid grid-cols-2 gap-carbon-03">
            <PhotoSlot
              label="Before wash (condition on arrival)"
              value={before}
              onCapture={() => setBefore(placeholderPhoto('Before wash', 30))}
              onClear={() => setBefore(null)}
            />
            <PhotoSlot
              label="After wash (required)"
              value={after}
              onCapture={() => setAfter(placeholderPhoto('After wash', 190))}
              onClear={() => setAfter(null)}
            />
          </div>
        </ModalBody>
        <ModalFooter>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={busy || !after} onClick={submit}>
            Complete wash
          </Button>
        </ModalFooter>
      </ModalContent>
    </Modal>
  );
}

function PhotoSlot({
  label,
  value,
  onCapture,
  onClear,
}: {
  label: string;
  value: string | null;
  onCapture: () => void;
  onClear: () => void;
}) {
  return (
    <div>
      <div className="label-01 mb-carbon-02 block font-semibold text-carbon-gray-70">{label}</div>
      {value ? (
        <>
          <div className="aspect-photo w-full overflow-hidden border border-border">
            <img src={value} alt={label} className="h-full w-full object-cover" />
          </div>
          <Button size="sm" variant="ghost" className="mt-carbon-02" onClick={onClear}>
            Retake
          </Button>
        </>
      ) : (
        <button
          type="button"
          onClick={onCapture}
          className="flex aspect-video w-full flex-col items-center justify-center gap-carbon-03 border-2 border-dashed border-carbon-gray-40 bg-carbon-gray-10 text-carbon-gray-60 transition-colors hover:border-carbon-blue-60 hover:text-carbon-blue-70 focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <Camera className="h-6 w-6" />
          <span className="text-xs font-semibold">Capture photo</span>
        </button>
      )}
    </div>
  );
}

function WashTimer({ startedAt, benchmarkMinutes }: { startedAt: string; benchmarkMinutes?: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  const elapsedSec = Math.max(0, Math.floor((now - new Date(startedAt).getTime()) / 1000));
  const mm = String(Math.floor(elapsedSec / 60)).padStart(2, '0');
  const ss = String(elapsedSec % 60).padStart(2, '0');
  const over = benchmarkMinutes ? elapsedSec / 60 > benchmarkMinutes : false;
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 border px-carbon-02 py-0.5 font-mono text-xs tnum',
        over ? 'border-carbon-yellow-30 bg-carbon-yellow-10 text-carbon-gray-100' : 'border-carbon-blue-20 bg-carbon-blue-10 text-carbon-blue-70',
      )}
      title={benchmarkMinutes ? `Benchmark ${benchmarkMinutes} min` : undefined}
    >
      <Clock className="h-3 w-3" />
      {mm}:{ss}
      {benchmarkMinutes ? <span className="text-[10px] opacity-70">/ {benchmarkMinutes}m</span> : null}
    </span>
  );
}

function Metric({ label, value, hint }: { label: string; value: string | number; hint: string }) {
  return (
    <div className="border-l-2 border-carbon-cyan-60 bg-carbon-gray-10 px-carbon-04 py-carbon-03">
      <div className="label-01 font-semibold uppercase tracking-wide text-carbon-gray-60">{label}</div>
      <div className="text-2xl font-semibold leading-tight tnum">{value}</div>
      <div className="helper-text-01 text-carbon-gray-60">{hint}</div>
    </div>
  );
}
