/** Service Consultant workspace: VoC, walkaround, PDT commitment, customer approvals. */
import { useState } from 'react';
import {
  COMPLAINT_CATEGORIES,
  CUSTOMER_CATEGORY_LABELS,
  blockLabel,
  formatDateTime,
  formatInr,
  formatMinutes,
  formatTime,
  jobTypeLabel,
  priorityLabel,
  relativeTime,
  stageLabel,
  type CustomerCategory,
  type Job,
  type JobDetail,
  type SessionUser,
} from '@workshop/shared';
import { cn } from '@/lib/utils';
import { endpoints } from '@/lib/api';
import { useAsync, useNotify } from '@/components/common';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { InlineLoading } from '@/components/ui/inline-loading';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Modal, ModalBody, ModalContent, ModalFooter, ModalHeader, ModalTitle } from '@/components/ui/modal';
import { Notification } from '@/components/ui/notification';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Tag } from '@/components/ui/tag';
import { TextArea } from '@/components/ui/text-area';
import { AlertTriangle, Camera, CheckCircle2, Clock, Mic, RefreshCw, ShieldAlert, Sparkles } from 'lucide-react';
import { placeholderPhoto } from './GateScreen';
import { DraftPipeline } from '@/components/DraftPipeline';
import { AttendanceBoard } from '@/components/AttendanceBoard';

type TabId = 'queue' | 'mine' | 'drafts' | 'team';

export function ScScreen({
  session,
  onOpenJob,
  onOpenCustomer,
  reloadKey,
}: {
  session: SessionUser;
  onOpenJob: (id: string) => void;
  onOpenCustomer?: (jobId: string) => void;
  reloadKey: number;
}) {
  const [tab, setTab] = useState<TabId>('queue');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const state = useAsync(() => endpoints.jobs(), [session.centreId, reloadKey]);
  const board = useAsync(() => endpoints.board(), [session.centreId]);

  const jobs = state.data ?? [];
  const queue = jobs.filter((j) => ['INWARD', 'WAITING_FOR_ASSIGNMENT', 'READY_FOR_DELIVERY'].includes(j.stage));
  const mine = jobs.filter((j) => j.ownerScUserId === session.userId && !['CLOSED', 'CANCELLED'].includes(j.stage));
  const visible = tab === 'queue' ? queue : mine;  const selected = selectedId ? (jobs.find((j) => j.id === selectedId) ?? null) : null;

  if (state.loading && !state.data) return <InlineLoading status="active" description="Loading jobs" />;
  if (state.error) {
    return (
      <Notification variant="error" title="Could not load jobs">
        {state.error}
      </Notification>
    );
  }

  return (
    <div className="grid h-[calc(100vh-6rem)] grid-cols-1 gap-carbon-05 lg:grid-cols-[320px_1fr]">
      <aside className="flex min-h-0 flex-col border border-border bg-background">
        <div className="border-b border-border px-carbon-04 py-carbon-04">
          <h1 className="text-base font-semibold">Service consultant</h1>
          <p className="caption-01 text-carbon-gray-60">{session.centreName}</p>
        </div>
        <Tabs value={tab} onValueChange={(v) => setTab(v as TabId)} className="flex min-h-0 flex-1 flex-col">
          {/* The 320px consultant rail cannot fit four tabs on one line, so the
              strip wraps rather than letting Team spill outside the panel. */}
          <TabsList className="w-full shrink-0 justify-start px-carbon-02">
            <TabsTrigger value="queue" className="px-carbon-03 text-xs">
              Centre queue ({queue.length})
            </TabsTrigger>
            <TabsTrigger value="mine" className="px-carbon-03 text-xs">
              My jobs ({mine.length})
            </TabsTrigger>
            <TabsTrigger value="drafts" className="px-carbon-03 text-xs">
              Approvals
            </TabsTrigger>
            <TabsTrigger value="team" className="px-carbon-03 text-xs">
              Team
            </TabsTrigger>
          </TabsList>
          <TabsContent value={tab} className="min-h-0 flex-1 overflow-y-auto">
            {tab === 'drafts' ? (
              <div className="px-carbon-04 py-carbon-04">
                <DraftPipeline role={session.role} onOpenJob={onOpenJob} onOpenCustomer={onOpenCustomer} />
              </div>
            ) : tab === 'team' ? (
              <div className="px-carbon-04 py-carbon-04">
                <AttendanceBoard centreId={session.centreId} canAct={false} userId={session.userId} compact />
              </div>
            ) : visible.length === 0 ? (
              <p className="px-carbon-04 py-carbon-05 text-sm text-carbon-gray-60">
                {tab === 'queue' ? 'The centre queue is empty.' : 'No active jobs are assigned to you.'}
              </p>
            ) : (
              visible.map((job) => (
                <button
                  key={job.id}
                  onClick={() => setSelectedId(job.id)}
                  className={cn(
                    'w-full border-b border-border px-carbon-04 py-carbon-03 text-left transition-colors',
                    'hover:bg-carbon-gray-10 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
                    selectedId === job.id && 'bg-carbon-blue-10',
                  )}
                >
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-xs font-semibold">{job.registrationNo}</span>
                    {job.fastTrack ? (
                      <Tag variant="blue" size="sm">
                        Fast-track
                      </Tag>
                    ) : null}
                    <span className="ml-auto text-[10px] text-carbon-gray-50">
                      {relativeTime(job.updatedAt, new Date().toISOString())}
                    </span>
                  </div>
                  <div className="text-[11px] text-carbon-gray-60">
                    {job.model} · {job.customerName}
                  </div>
                  <div className="mt-carbon-02 flex flex-wrap gap-1">
                    <Tag size="sm">{stageLabel(job.stage)}</Tag>
                    {job.blockers.slice(0, 1).map((b) => (
                      <Tag key={b} variant="yellow" size="sm">
                        {blockLabel(b)}
                      </Tag>
                    ))}
                    {job.flags.includes('PDT_CHANGED') ? (
                      <Tag variant="red" size="sm">
                        PDT changed
                      </Tag>
                    ) : null}
                  </div>
                </button>
              ))
            )}
          </TabsContent>
        </Tabs>
      </aside>

      <div className="min-h-0 overflow-y-auto">
        {!selected ? (
          <Notification variant="info" title="Select a job">
            Reception captures the voice of customer, the four-side walkaround and commits the promised delivery time. The
            recommendation comes from the pdt-v1 engine, not from experience.
          </Notification>
        ) : (
          <ScJobPanel
            job={selected}
            session={session}
            technicians={board.data?.technicians ?? []}
            onOpenJob={onOpenJob}
            onChanged={() => {
              state.reload();
              board.reload();
            }}
          />
        )}
      </div>
    </div>
  );
}

function ScJobPanel({
  job,
  session,
  technicians,
  onOpenJob,
  onChanged,
}: {
  job: Job;
  session: SessionUser;
  technicians: any[];
  onOpenJob: (id: string) => void;
  onChanged: () => void;
}) {
  const detail = useAsync(() => endpoints.job(job.id), [job.id, job.version]);
  const pdt = useAsync(() => endpoints.pdt(job.id), [job.id, job.version]);
  const toast = useNotify();
  const [busy, setBusy] = useState(false);
  const [showVoc, setShowVoc] = useState(false);
  const [showWalkaround, setShowWalkaround] = useState(false);
  const [showCommit, setShowCommit] = useState(false);

  const d = detail.data;
  void technicians;

  async function run(fn: () => Promise<unknown>, label: string) {
    setBusy(true);
    try {
      await fn();
      detail.reload();
      pdt.reload();
      onChanged();
      toast(label, 'success');
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-carbon-05">
      <Card>
        <CardContent className="pt-carbon-05">
          <div className="flex flex-wrap items-start gap-carbon-03">
            <div>
              <div className="flex flex-wrap items-center gap-carbon-02">
                <span className="font-mono text-base font-bold">{job.registrationNo}</span>
                <Tag variant="blue" size="sm">
                  {stageLabel(job.stage)}
                </Tag>
                <Tag
                  size="sm"
                  variant={job.priority === 'HIGH' ? 'red' : job.priority === 'MEDIUM' ? 'yellow' : 'gray'}
                >
                  {priorityLabel(job.priority)}
                </Tag>
              </div>
              <div className="mt-1 text-xs text-carbon-gray-60">
                {job.model} · {job.customerName} · {CUSTOMER_CATEGORY_LABELS[job.customerCategory]}
              </div>
            </div>
            <Button size="sm" variant="ghost" className="ml-auto" onClick={() => onOpenJob(job.id)}>
              Full job view
            </Button>
          </div>

          <div className="mt-carbon-04 grid grid-cols-2 gap-carbon-04 border-t border-border pt-carbon-04 lg:grid-cols-4">
            <Field label="Job card" value={job.jobCardNo} mono />
            <Field label="Job type" value={jobTypeLabel(job.jobType)} />
            <Field
              label="Committed PDT"
              value={job.committedPdtIso ? formatTime(job.committedPdtIso) : 'Not committed'}
              strong
            />
            <Field label="Inward" value={relativeTime(job.inwardAt, new Date().toISOString())} />
          </div>
        </CardContent>
      </Card>

      {d?.vehicle && d.vehicle.unsoldRecommendations.length > 0 ? (
        <Notification variant="warning" title="Previously declined recommendations">
          <p className="mb-carbon-03 text-xs">
            This customer deferred work on an earlier visit. Re-propose it now so it is not missed again.
          </p>
          {d.vehicle.unsoldRecommendations.map((rec) => (
            <div key={rec.id} className="border-t border-carbon-yellow-20 py-carbon-02 first:border-0">
              <div className="text-sm font-medium">{rec.description}</div>
              <div className="caption-01">
                {formatDateTime(rec.raisedOn)} · {formatInr(rec.estimatedAmount)}
                {rec.partNumber ? ` · ${rec.partNumber}` : ''}
              </div>
            </div>
          ))}
        </Notification>
      ) : null}

      {!d?.voc ? (
        <Card>
          <CardContent className="flex flex-wrap items-start gap-carbon-03 pt-carbon-05">
            <Mic className="mt-0.5 h-4 w-4 text-carbon-blue-60" />
            <div className="min-w-[200px] flex-1">
              <h3 className="text-sm font-semibold">Voice of customer</h3>
              <p className="mt-carbon-02 text-xs text-carbon-gray-60">
                Record the complaint in the customer's words, with an optional voice note. This also sets you as the
                owning SC.
              </p>
            </div>
            <Button size="sm" onClick={() => setShowVoc(true)}>
              Capture VoC
            </Button>
          </CardContent>
        </Card>
      ) : (
        <Card>
          <CardHeader className="flex-row items-center gap-carbon-03 border-b border-border">
            <Mic className="h-4 w-4 text-carbon-blue-60" />
            <CardTitle>Voice of customer</CardTitle>
            <Tag variant="green" size="sm">
              {d.voc.mode === 'SELF_INPUT' ? 'Customer self-input' : 'Assisted'}
            </Tag>
            <Button size="sm" variant="ghost" className="ml-auto" onClick={() => setShowVoc(true)}>
              Edit
            </Button>
          </CardHeader>
          <CardContent className="pt-carbon-04">
            <div className="flex flex-wrap gap-1">
              {d.voc.complaints.map((c) => (
                <Tag key={c} size="sm">
                  {c}
                </Tag>
              ))}
            </div>
            {d.voc.testRideFindings ? (
              <p className="mt-carbon-03 text-xs text-carbon-gray-70">
                <strong>Advisor test ride:</strong> {d.voc.testRideFindings}
              </p>
            ) : null}
          </CardContent>
        </Card>
      )}

      {!d?.walkaround ? (
        <Card>
          <CardContent className="flex flex-wrap items-start gap-carbon-03 pt-carbon-05">
            <Camera className="mt-0.5 h-4 w-4 text-carbon-blue-60" />
            <div className="min-w-[200px] flex-1">
              <h3 className="text-sm font-semibold">Reception walkaround</h3>
              <p className="mt-carbon-02 text-xs text-carbon-gray-60">
                Required photos: front, rear, left and right. Observations can be linked to a specific photo so damage is
                never disputed later.
              </p>
            </div>
            <Button size="sm" onClick={() => setShowWalkaround(true)}>
              Capture four-side photos
            </Button>
          </CardContent>
        </Card>
      ) : (
        <Card>
          <CardHeader className="flex-row items-center gap-carbon-03 border-b border-border">
            <Camera className="h-4 w-4 text-carbon-blue-60" />
            <CardTitle>Reception walkaround</CardTitle>
            <span className="caption-01 text-carbon-gray-60">{formatDateTime(d.walkaround.completedAt)}</span>
            <Button size="sm" variant="ghost" className="ml-auto" onClick={() => setShowWalkaround(true)}>
              Update
            </Button>
          </CardHeader>
          <CardContent className="pt-carbon-04">
            <div className="grid grid-cols-2 gap-carbon-03 sm:grid-cols-4">
              {d.walkaround.photos.map((photo) => {
                const asset = d.photos.find((p) => p.id === photo.mediaId);
                return (
                  <div key={photo.mediaId} className="relative aspect-photo overflow-hidden border border-border">
                    {asset ? <img src={asset.dataUrl} alt={`${photo.angle} view`} className="h-full w-full object-cover" /> : null}
                    <span className="absolute inset-x-0 bottom-0 bg-carbon-gray-100/80 px-carbon-02 py-0.5 text-[9px] font-bold uppercase tracking-wide text-white">
                      {photo.angle}
                    </span>
                  </div>
                );
              })}
            </div>
            {d.walkaround.observations.length > 0 ? (
              <div className="mt-carbon-03 space-y-carbon-02">
                {d.walkaround.observations.map((o) => (
                  <div key={o.id} className="flex items-center gap-carbon-02 text-xs">
                    <Tag size="sm" variant={o.severity === 'CRITICAL' ? 'red' : o.severity === 'MAJOR' ? 'yellow' : 'gray'}>
                      {o.severity}
                    </Tag>
                    <span>{o.label}</span>
                  </div>
                ))}
              </div>
            ) : null}
          </CardContent>
        </Card>
      )}

      <PdtPanel job={job} pdt={pdt.data?.computed} history={pdt.data?.history ?? []} onCommit={() => setShowCommit(true)} busy={busy} />

      <RecommendationsPanel job={job} busy={busy} onApplied={() => { detail.reload(); onChanged(); }} />

      {d?.customerCategory === 'ACCIDENTAL_REPAIR' && !job.insuranceApprovedAt ? (
        <Card className="border-l-4 border-l-carbon-red-60">
          <CardContent className="flex flex-wrap items-center gap-carbon-03 pt-carbon-05">
            <ShieldAlert className="h-4 w-4 text-carbon-red-60" />
            <div className="min-w-[200px] flex-1">
              <h3 className="text-sm font-semibold">Insurance survey pending</h3>
              <p className="mt-carbon-02 text-xs text-carbon-gray-60">
                The promised delivery time includes the surveyor's turnaround until approval is recorded.
              </p>
            </div>
            <Button
              size="sm"
              variant="tertiary"
              disabled={busy}
              onClick={() => run(() => endpoints.insuranceApproval(job.id), 'Insurance approval recorded')}
            >
              Record survey approval
            </Button>
          </CardContent>
        </Card>
      ) : null}

      {d ? (
        <ApprovalPanel
          detail={d}
          busy={busy}
          onApprove={(itemId, approved) =>
            run(
              () => endpoints.approveSpare(itemId, { approved, channel: 'PHONE' }),
              approved ? 'Approved' : 'Rejected',
            )
          }
          onDecideWork={(workId, approved) =>
            run(
              () => endpoints.decideAdditionalWork(workId, { approved }),
              approved ? 'Service approved' : 'Service rejected',
            )
          }
        />
      ) : null}

      {job.stage === 'INWARD' ? (
        <Card>
          <CardContent className="flex flex-wrap items-center gap-carbon-03 pt-carbon-05">
            <CheckCircle2 className="h-4 w-4 text-carbon-blue-60" />
            <div className="flex-1">
              <h3 className="text-sm font-semibold">Link MSD job card</h3>
              {!d?.voc ? (
                <p className="mt-carbon-02 text-xs text-carbon-yellow-70">Capture the voice of customer first.</p>
              ) : null}
            </div>
            <Button
              size="sm"
              disabled={busy || !d?.voc}
              onClick={() => run(() => endpoints.linkJobCard(job.id), 'Job card linked and routed to the floor')}
            >
              Link job card
            </Button>
          </CardContent>
        </Card>
      ) : null}

      {job.stage === 'WAITING_FOR_ASSIGNMENT' ? (
        <Card>
          <CardContent className="flex flex-wrap items-start gap-carbon-03 pt-carbon-05">
            <RefreshCw className="mt-0.5 h-4 w-4 text-carbon-blue-60" />
            <div className="min-w-[200px] flex-1">
              <h3 className="text-sm font-semibold">Allocation</h3>
              <p className="mt-carbon-02 text-xs text-carbon-gray-60">
                alloc-v1 checks skill level, shift, availability, capacity and bay capability, then ranks candidates with a
                plain-language reason.
              </p>
            </div>
            <Button size="sm" disabled={busy} onClick={() => run(() => endpoints.allocation(job.id), 'alloc-v1 evaluated this job')}>
              Run allocation
            </Button>
          </CardContent>
        </Card>
      ) : null}

      {showVoc ? (
        <VocModal
          job={job}
          existing={d?.voc ?? null}
          onClose={() => setShowVoc(false)}
          onSaved={() => {
            setShowVoc(false);
            detail.reload();
            onChanged();
          }}
        />
      ) : null}

      {showWalkaround ? (
        <WalkaroundModal
          job={job}
          onClose={() => setShowWalkaround(false)}
          onSaved={() => {
            setShowWalkaround(false);
            detail.reload();
            onChanged();
          }}
        />
      ) : null}

      {showCommit && pdt.data?.computed ? (
        <CommitPdtModal
          job={job}
          computed={pdt.data.computed}
          session={session}
          onClose={() => setShowCommit(false)}
          onCommitted={() => {
            setShowCommit(false);
            detail.reload();
            pdt.reload();
            onChanged();
          }}
        />
      ) : null}
    </div>
  );
}

function PdtPanel({
  job,
  pdt,
  history,
  onCommit,
  busy,
}: {
  job: Job;
  pdt?: import('@workshop/shared').PdtResult;
  history: import('@workshop/shared').PdtVersionRecord[];
  onCommit: () => void;
  busy: boolean;
}) {
  const committed = history.filter((h) => h.kind === 'COMMITMENT');
  const latest = committed[committed.length - 1];
  const drift =
    latest?.valueIso && job.recommendedPdtIso
      ? Math.round((new Date(job.recommendedPdtIso).getTime() - new Date(latest.valueIso).getTime()) / 60_000)
      : null;

  return (
    <Card>
      <CardHeader className="flex-row items-center gap-carbon-03">
        <Clock className="h-4 w-4 text-carbon-blue-60" />
        <CardTitle>Promised delivery time</CardTitle>
        {pdt ? (
          <Tag
            size="sm"
            className="ml-auto"
            variant={pdt.status === 'OK' ? 'green' : pdt.status === 'PROVISIONAL' ? 'yellow' : 'red'}
          >
            {pdt.status.replace('_', ' ')}
          </Tag>
        ) : null}
      </CardHeader>
      <CardContent className="space-y-carbon-04">
        <div className="grid grid-cols-1 gap-carbon-04 sm:grid-cols-2">
          <div>
            <div className="label-01 font-semibold uppercase tracking-wide text-carbon-gray-60">
              Recommended (pdt-v1)
            </div>
            <div className="text-lg font-semibold">
              {pdt?.valueIso ? formatDateTime(pdt.valueIso) : 'Cannot estimate'}
            </div>
            {pdt?.missingItems.length ? (
              <div className="caption-01 text-carbon-yellow-70">Missing: {pdt.missingItems.join(', ')}</div>
            ) : null}
          </div>
          <div>
            <div className="label-01 font-semibold uppercase tracking-wide text-carbon-gray-60">Committed</div>
            <div className="text-lg font-semibold">
              {latest?.valueIso ? formatDateTime(latest.valueIso) : 'Not committed'}
            </div>
            {drift !== null && Math.abs(drift) > 0 ? (
              <div className={cn('caption-01', Math.abs(drift) > 30 ? 'text-carbon-red-60' : 'text-carbon-gray-60')}>
                Recommendation is {Math.abs(drift)} min {drift > 0 ? 'later' : 'earlier'} than the commitment
              </div>
            ) : null}
          </div>
        </div>

        {pdt && pdt.breakdown.length > 0 ? (
          <div>
            <div className="label-01 mb-carbon-02 font-semibold uppercase tracking-wide text-carbon-gray-60">
              How this time was built
            </div>
            {pdt.breakdown.map((line, i) => (
              <div key={i} className="flex items-center justify-between border-b border-border py-carbon-01 text-xs last:border-0">
                <span className="text-carbon-gray-70">
                  {line.label}
                  {line.detail ? <span className="text-carbon-gray-50"> · {line.detail}</span> : null}
                </span>
                <span className="tnum">{line.minutes > 0 ? formatMinutes(line.minutes) : '—'}</span>
              </div>
            ))}
          </div>
        ) : null}

        <div>
          <Button size="sm" disabled={busy || !pdt?.valueIso} onClick={onCommit}>
            {latest ? 'Re-open and commit' : 'Commit this time'}
          </Button>
        </div>
        <p className="caption-01 text-carbon-gray-60">
          A new recommendation never overwrites a commitment. Only you can accept, override or re-open it, and every
          version is kept.
        </p>
      </CardContent>
    </Card>
  );
}

function RecommendationsPanel({ job, busy, onApplied }: { job: Job; busy: boolean; onApplied: () => void }) {
  const recs = useAsync(() => endpoints.recommendations(job.registrationNo), [job.registrationNo]);
  const toast = useNotify();
  const [applying, setApplying] = useState<string | null>(null);
  const packages = recs.data?.packages ?? [];
  if (packages.length === 0) return null;

  async function apply(pkg: { id: string; name: string; operationIds: string[] }) {
    setApplying(pkg.id);
    try {
      const result = await endpoints.applyRecommendation(job.id, {
        name: pkg.name,
        operationIds: pkg.operationIds,
      });
      toast(`${pkg.name} added: ${result.addedOperations} operation(s), ${result.addedParts} part(s)`, 'success');
      recs.reload();
      onApplied();
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setApplying(null);
    }
  }

  return (
    <Card className="border-l-4 border-l-carbon-teal-60">
      <CardHeader className="flex-row items-center gap-carbon-03 border-b border-border">
        <Sparkles className="h-4 w-4 text-carbon-teal-60" />
        <CardTitle>Recommended for this vehicle</CardTitle>
        <Tag variant="teal" size="sm" className="ml-auto">
          {recs.data?.odometerKm ? `${recs.data.odometerKm.toLocaleString('en-IN')} km on record` : 'No odometer on record'}
        </Tag>
      </CardHeader>
      <CardContent className="space-y-carbon-03 pt-carbon-04">
        {packages.map((pkg) => (
          <div key={pkg.id} className="border border-border p-carbon-04">
            <div className="flex flex-wrap items-center gap-carbon-03">
              <Tag size="sm" variant={pkg.source === 'MILEAGE' ? 'blue' : 'green'}>
                {pkg.source === 'MILEAGE' ? 'Mileage' : 'Season'} {pkg.id.replace(/^pkg-|^season-/, '')}
              </Tag>
              <strong className="text-sm">{pkg.name}</strong>
              <Button
                size="sm"
                className="ml-auto"
                disabled={busy || applying === pkg.id}
                onClick={() => apply(pkg)}
              >
                {applying === pkg.id ? 'Adding…' : 'Add to job'}
              </Button>
            </div>
            <p className="mt-carbon-02 text-xs text-carbon-gray-60">{pkg.note}</p>
            {pkg.parts.length > 0 ? (
              <div className="mt-carbon-03 flex flex-wrap gap-1">
                {pkg.parts.slice(0, 6).map((part) => (
                  <Tag key={part.partNumber} size="sm" variant={part.available ? 'gray' : 'yellow'}>
                    {part.partNumber}
                    {part.available ? '' : ' · unavailable'}
                  </Tag>
                ))}
              </div>
            ) : null}
          </div>
        ))}
      </CardContent>
    </Card>
  );
}

function ApprovalPanel({
  detail,
  busy,
  onApprove,
  onDecideWork,
}: {
  detail: JobDetail;
  busy: boolean;
  onApprove: (itemId: string, approved: boolean) => void;
  onDecideWork: (workId: string, approved: boolean) => void;
}) {
  const pendingParts = detail.spareItems.filter((i) => i.state === 'QUOTED');
  // Priced recommended services wait for the same yes as the parts do. Leaving
  // them out here is what left jobs stuck: the customer had nothing to approve.
  const pendingWork = detail.additionalWork.filter((w) => w.state === 'PENDING_APPROVAL');
  const total = pendingParts.length + pendingWork.length;
  if (total === 0) return null;
  return (
    <Card className="border-l-4 border-l-carbon-yellow-30">
      <CardHeader className="flex-row items-center gap-carbon-03 border-b border-border">
        <AlertTriangle className="h-4 w-4 text-carbon-yellow-60" />
        <CardTitle>Customer approval needed</CardTitle>
        <Tag variant="yellow" size="sm" className="ml-auto">
          {total} item(s)
        </Tag>
      </CardHeader>
      <CardContent className="pt-carbon-04">
        <p className="mb-carbon-03 text-xs text-carbon-gray-60">
          Price and availability come from SAP. Record the customer's decision per item, and the channel used.
        </p>
        {pendingParts.map((item) => (
          <div key={item.id} className="flex flex-wrap items-center gap-carbon-03 border-b border-border py-carbon-03 last:border-0">
            <div className="min-w-[180px] flex-1">
              <div className="text-sm font-medium">{item.description}</div>
              <div className="caption-01 text-carbon-gray-60">
                {item.partNumber} · qty {item.quantity} · {formatInr(item.pricePerUnitPaise ?? 0)} each
                {item.binLocation ? ` · bin ${item.binLocation}` : ''}
                {item.stockStatus ? ` · ${item.stockStatus.replace('_', ' ').toLowerCase()}` : ''}
                {item.etaIso ? ` · ETA ${formatDateTime(item.etaIso)}` : ''}
              </div>
            </div>
            <Button size="sm" disabled={busy} onClick={() => onApprove(item.id, true)}>
              Approve
            </Button>
            <Button size="sm" variant="danger-tertiary" disabled={busy} onClick={() => onApprove(item.id, false)}>
              Reject
            </Button>
          </div>
        ))}
        {pendingWork.map((work) => (
          <div key={work.id} className="flex flex-wrap items-center gap-carbon-03 border-b border-border py-carbon-03 last:border-0">
            <div className="min-w-[180px] flex-1">
              <div className="text-sm font-medium">{work.description}</div>
              <div className="caption-01 text-carbon-gray-60">
                Recommended service · {work.labourMinutes} min · {formatInr(work.estimatedCost)}
                {work.isLabourOnly ? ' · labour only' : ''}
              </div>
            </div>
            <Button size="sm" disabled={busy} onClick={() => onDecideWork(work.id, true)}>
              Approve
            </Button>
            <Button size="sm" variant="danger-tertiary" disabled={busy} onClick={() => onDecideWork(work.id, false)}>
              Reject
            </Button>
          </div>
        ))}
      </CardContent>
    </Card>
  );
}

function VocModal({
  job,
  existing,
  onClose,
  onSaved,
}: {
  job: Job;
  existing: import('@workshop/shared').VocRecord | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [selected, setSelected] = useState<string[]>(
    existing?.complaints.filter((c) => COMPLAINT_CATEGORIES.includes(c)) ?? [],
  );
  const [custom, setCustom] = useState(
    existing?.complaints.filter((c) => !COMPLAINT_CATEGORIES.includes(c)).join(', ') ?? '',
  );
  const [testRide, setTestRide] = useState(existing?.testRideFindings ?? '');
  const [voiceMode, setVoiceMode] = useState(false);
  const [transcript, setTranscript] = useState(existing?.voiceTranscript ?? '');
  const [busy, setBusy] = useState(false);
  const toast = useNotify();

  async function save() {
    setBusy(true);
    const complaints = [...selected, ...custom.split(',').map((c) => c.trim()).filter(Boolean)];
    try {
      await endpoints.voc(job.id, {
        complaints,
        testRideFindings: testRide || undefined,
        voiceTranscript: transcript || undefined,
        mode: 'ASSISTED',
      });
      toast('Voice of customer saved', 'success');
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
          <ModalTitle>Capture voice of customer</ModalTitle>
        </ModalHeader>
        <ModalBody className="space-y-carbon-04">
          <div>
            <div className="label-01 mb-carbon-02 font-semibold uppercase tracking-wide text-carbon-gray-60">
              Complaint categories
            </div>
            <div className="flex flex-wrap gap-1">
              {COMPLAINT_CATEGORIES.map((category) => (
                <button
                  key={category}
                  type="button"
                  onClick={() =>
                    setSelected((prev) =>
                      prev.includes(category) ? prev.filter((c) => c !== category) : [...prev, category],
                    )
                  }
                  className={cn(
                    'border px-carbon-03 py-0.5 text-[11px] font-medium transition-colors',
                    'focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
                    selected.includes(category)
                      ? 'border-carbon-blue-60 bg-carbon-blue-60 text-white'
                      : 'border-border text-carbon-gray-70 hover:border-carbon-gray-50',
                  )}
                >
                  {category}
                </button>
              ))}
            </div>
          </div>

          <div>
            <Label htmlFor="voc-custom" className="label-01 mb-carbon-02 block font-semibold text-carbon-gray-70">
              In the customer's words (optional)
            </Label>
            <TextArea
              id="voc-custom"
              placeholder="e.g. Squealing from the front when braking hard, worse in the rain"
              value={custom}
              onChange={(e) => setCustom(e.target.value)}
              rows={2}
            />
          </div>

          <div>
            <Label htmlFor="voc-ride" className="label-01 mb-carbon-02 block font-semibold text-carbon-gray-70">
              Advisor test ride findings (optional)
            </Label>
            <TextArea
              id="voc-ride"
              placeholder="Findings recorded during the reception test ride"
              value={testRide}
              onChange={(e) => setTestRide(e.target.value)}
              rows={2}
            />
          </div>

          <div className="bg-carbon-gray-10 p-carbon-04">
            <div className="flex items-center gap-carbon-02">
              <Mic className="h-3.5 w-3.5" />
              <strong className="text-sm">Voice note</strong>
              <Button size="sm" variant="ghost" className="ml-auto" onClick={() => setVoiceMode((v) => !v)}>
                {voiceMode ? 'Hide transcript' : 'Add transcript'}
              </Button>
            </div>
            <p className="mt-carbon-02 text-xs text-carbon-gray-60">
              The demo uses a mocked speech-to-text adapter. No real speech service is called until an approved provider
              is in place.
            </p>
            {voiceMode ? (
              <TextArea
                className="mt-carbon-03"
                placeholder="Transcript of the customer's description"
                value={transcript}
                onChange={(e) => setTranscript(e.target.value)}
                rows={2}
              />
            ) : null}
          </div>
        </ModalBody>
        <ModalFooter>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={busy || (selected.length === 0 && !custom.trim())} onClick={save}>
            Save VoC
          </Button>
        </ModalFooter>
      </ModalContent>
    </Modal>
  );
}

function WalkaroundModal({ job, onClose, onSaved }: { job: Job; onClose: () => void; onSaved: () => void }) {
  const [odometer, setOdometer] = useState('12000');
  const [fuel, setFuel] = useState(50);
  const [photos, setPhotos] = useState<Record<string, string>>({});
  const [observations, setObservations] = useState<
    { label: string; severity: 'MINOR' | 'MAJOR' | 'CRITICAL'; angle: string; note: string }[]
  >([]);
  const [busy, setBusy] = useState(false);
  const toast = useNotify();

  const angles = ['FRONT', 'REAR', 'LEFT', 'RIGHT'];
  const captured = angles.every((a) => photos[a]);

  function capture(angle: string) {
    const hue = 210 + angles.indexOf(angle) * 18;
    const label = `${angle.charAt(0)}${angle.slice(1).toLowerCase()} view`;
    setPhotos((prev) => ({ ...prev, [angle]: placeholderPhoto(label, hue) }));
  }

  async function save() {
    setBusy(true);
    try {
      await endpoints.walkaround(job.id, {
        odometer: Number(odometer) || 0,
        fuelLevel: fuel,
        photos: angles.map((angle) => ({ angle, dataUrl: photos[angle] })),
        observations: observations.map((o) => ({
          label: o.label,
          severity: o.severity,
          note: o.note,
          photoIndex: angles.indexOf(o.angle),
        })),
      });
      toast('Walkaround saved', 'success');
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
          <ModalTitle>Reception walkaround</ModalTitle>
        </ModalHeader>
        <ModalBody className="space-y-carbon-04">
          <div className="grid grid-cols-1 gap-carbon-04 sm:grid-cols-2">
            <div>
              <Label htmlFor="wa-odo" className="label-01 mb-carbon-02 block font-semibold text-carbon-gray-70">
                Odometer (km)
              </Label>
              <Input id="wa-odo" value={odometer} onChange={(e) => setOdometer(e.target.value)} inputMode="numeric" />
            </div>
            <div>
              <Label htmlFor="wa-fuel" className="label-01 mb-carbon-02 block font-semibold text-carbon-gray-70">
                Fuel level: {fuel}%
              </Label>
              <input
                id="wa-fuel"
                type="range"
                min={0}
                max={100}
                step={5}
                value={fuel}
                onChange={(e) => setFuel(Number(e.target.value))}
                className="w-full accent-carbon-blue-60"
              />
            </div>
          </div>

          <div>
            <div className="label-01 mb-carbon-02 font-semibold uppercase tracking-wide text-carbon-gray-60">
              Four-side photos (all four required)
            </div>
            <div className="grid grid-cols-2 gap-carbon-03 sm:grid-cols-4">
              {angles.map((angle) => (
                <div key={angle}>
                  {photos[angle] ? (
                    <div className="relative aspect-photo overflow-hidden border border-border">
                      <img src={photos[angle]} alt={`${angle} view`} className="h-full w-full object-cover" />
                      <span className="absolute inset-x-0 bottom-0 bg-carbon-gray-100/80 py-0.5 text-center text-[9px] font-bold uppercase tracking-wide text-white">
                        {angle}
                      </span>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => capture(angle)}
                      className="flex aspect-photo w-full flex-col items-center justify-center gap-1 border-2 border-dashed border-carbon-gray-40 bg-carbon-gray-10 text-[10px] font-semibold text-carbon-gray-60 transition-colors hover:border-carbon-blue-60 hover:text-carbon-blue-70 focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <Camera className="h-4 w-4" />
                      {angle}
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>

          <div>
            <div className="mb-carbon-02 flex items-center">
              <div className="label-01 font-semibold uppercase tracking-wide text-carbon-gray-60">
                Condition observations
              </div>
              <Button
                size="sm"
                variant="ghost"
                className="ml-auto"
                onClick={() => setObservations((prev) => [...prev, { label: '', severity: 'MINOR', angle: 'FRONT', note: '' }])}
              >
                Add observation
              </Button>
            </div>
            {observations.length === 0 ? (
              <p className="text-xs text-carbon-gray-60">
                No damage recorded. Add an observation to link a photo to a specific finding.
              </p>
            ) : (
              <div className="space-y-carbon-02">
                {observations.map((obs, index) => (
                  <div key={index} className="flex flex-wrap items-center gap-carbon-02">
                    <Input
                      placeholder="Observation"
                      value={obs.label}
                      onChange={(e) =>
                        setObservations((prev) => prev.map((o, i) => (i === index ? { ...o, label: e.target.value } : o)))
                      }
                      className="min-w-[140px] flex-[2]"
                    />
                    <Select
                      value={obs.severity}
                      onValueChange={(v) =>
                        setObservations((prev) =>
                          prev.map((o, i) => (i === index ? { ...o, severity: v as typeof o.severity } : o)),
                        )
                      }
                    >
                      <SelectTrigger className="min-w-[100px] flex-1">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="MINOR">Minor</SelectItem>
                        <SelectItem value="MAJOR">Major</SelectItem>
                        <SelectItem value="CRITICAL">Critical</SelectItem>
                      </SelectContent>
                    </Select>
                    <Select
                      value={obs.angle}
                      onValueChange={(v) =>
                        setObservations((prev) => prev.map((o, i) => (i === index ? { ...o, angle: v } : o)))
                      }
                    >
                      <SelectTrigger className="min-w-[90px] flex-1">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {angles.map((a) => (
                          <SelectItem key={a} value={a}>
                            {a}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                ))}
              </div>
            )}
          </div>
        </ModalBody>
        <ModalFooter>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={busy || !captured} onClick={save}>
            Save walkaround
          </Button>
        </ModalFooter>
      </ModalContent>
    </Modal>
  );
}

function CommitPdtModal({
  job,
  computed,
  session,
  onClose,
  onCommitted,
}: {
  job: Job;
  computed: import('@workshop/shared').PdtResult;
  session: SessionUser;
  onClose: () => void;
  onCommitted: () => void;
}) {
  const suggested = computed.valueIso ? toLocalInput(computed.valueIso) : '';
  const [value, setValue] = useState(suggested);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const toast = useNotify();
  const overriding = computed.valueIso && toLocalInput(computed.valueIso) !== value;

  async function save() {
    setBusy(true);
    try {
      const iso = new Date(value).toISOString();
      await endpoints.commitPdt(job.id, {
        valueIso: iso,
        reason: overriding ? reason || 'Overridden by SC' : undefined,
      });
      toast('Committed. The customer is notified through MSD.', 'success');
      onCommitted();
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
          <ModalTitle>{job.committedPdtIso ? 'Re-open and commit a new time' : 'Commit the promised delivery time'}</ModalTitle>
        </ModalHeader>
        <ModalBody className="space-y-carbon-04">
          <p className="text-sm text-carbon-gray-60">
            Committing notifies the customer through MSD. A new recommendation never changes a committed time
            automatically, and this commitment can only be changed by re-opening it here.
          </p>
          <div>
            <Label htmlFor="pdt-value" className="label-01 mb-carbon-02 block font-semibold text-carbon-gray-70">
              Committed date and time
            </Label>
            <Input id="pdt-value" type="datetime-local" value={value} onChange={(e) => setValue(e.target.value)} />
          </div>
          {overriding ? (
            <div>
              <Label htmlFor="pdt-reason" className="label-01 mb-carbon-02 block font-semibold text-carbon-gray-70">
                Reason for overriding the recommendation (required)
              </Label>
              <TextArea
                id="pdt-reason"
                placeholder="e.g. Customer needs the vehicle before 17:00 for a family trip"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                rows={2}
              />
            </div>
          ) : null}
          <div className="bg-carbon-gray-10 p-carbon-04">
            <Field label="Recommendation" value={computed.valueIso ? formatDateTime(computed.valueIso) : '—'} />
            <Field label="Status" value={computed.status} />
            <Field label="Committing as" value={session.name} />
          </div>
        </ModalBody>
        <ModalFooter>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={busy || !value} onClick={save}>
            {job.committedPdtIso ? 'Re-commit' : 'Commit'}
          </Button>
        </ModalFooter>
      </ModalContent>
    </Modal>
  );
}

function Field({ label, value, mono, strong }: { label: string; value: string; mono?: boolean; strong?: boolean }) {
  return (
    <div>
      <div className="label-01 font-semibold uppercase tracking-wide text-carbon-gray-60">{label}</div>
      <div className={cn('text-xs', mono && 'font-mono', strong && 'font-semibold')}>{value}</div>
    </div>
  );
}

function toLocalInput(iso: string): string {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
