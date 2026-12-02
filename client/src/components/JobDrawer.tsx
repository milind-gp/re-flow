/** Job detail drawer shared by all role screens. */
import { useState } from 'react';
import {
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
    type JobDetail,
    type SessionUser,
} from '@workshop/shared';
import { cn } from '@/lib/utils';
import { endpoints } from '@/lib/api';
import { useAsync, useNotify } from '@/components/common';
import { Button } from '@/components/ui/button';
import { InlineLoading } from '@/components/ui/inline-loading';
import { Notification } from '@/components/ui/notification';
import { Tag } from '@/components/ui/tag';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  Tearsheet,
  TearsheetBody,
  TearsheetContent,
  TearsheetHeader,
  TearsheetTitle,
} from '@/components/ui/tearsheet';
import { Smartphone } from 'lucide-react';

type TabId = 'overview' | 'work' | 'spares' | 'quality' | 'money' | 'history';

export function JobDrawer({
  jobId,
  session,
  onClose,
  onOpenCustomer,
  reloadKey,
}: {
  jobId: string;
  session: SessionUser | null;
  onClose: () => void;
  onOpenCustomer?: (jobId: string) => void;
  reloadKey?: number;
}) {
  const state = useAsync(() => endpoints.job(jobId), [jobId, reloadKey]);
  const [tab, setTab] = useState<TabId>('overview');
  const job = state.data;

  return (
    <Tearsheet open onOpenChange={(open) => !open && onClose()}>
      <TearsheetContent size="full">
        <TearsheetHeader>
          <div>
            <TearsheetTitle>{job ? `${job.jobCardNo} · ${job.registrationNo}` : 'Job'}</TearsheetTitle>
            <p className="mt-1 text-xs text-carbon-gray-60">
              {job ? `${job.model} · ${job.customerName}` : 'Loading…'}
            </p>
          </div>
          {onOpenCustomer && job ? (
            <Button size="sm" variant="tertiary" className="ml-auto" onClick={() => onOpenCustomer(job.id)}>
              <Smartphone className="mr-2 h-3.5 w-3.5" />
              Customer view
            </Button>
          ) : null}
        </TearsheetHeader>

        <TearsheetBody>
          {state.loading && !job ? <InlineLoading status="active" description="Loading job" /> : null}
          {state.error ? <Notification variant="error">{state.error}</Notification> : null}

          {job ? (
            <>
              <div className="mb-carbon-04 flex flex-wrap items-center gap-carbon-02">
                <Tag
                  size="sm"
                  variant={job.priority === 'HIGH' ? 'red' : job.priority === 'MEDIUM' ? 'yellow' : 'gray'}
                >
                  {priorityLabel(job.priority)}
                </Tag>
                <Tag size="sm" variant="blue">
                  {stageLabel(job.stage)}
                </Tag>
                {job.blockers.map((b) => (
                  <Tag key={b} size="sm" variant="yellow">
                    {blockLabel(b)}
                  </Tag>
                ))}
                {job.flags.map((f) => (
                  <Tag key={f} size="sm" variant={f === 'SYNC_FAILED' || f === 'DELAYED' ? 'red' : 'teal'}>
                    {f.replace(/_/g, ' ').toLowerCase()}
                  </Tag>
                ))}
              </div>

              <Tabs value={tab} onValueChange={(v) => setTab(v as TabId)}>
                <TabsList className="h-auto flex-wrap">
                  <TabsTrigger value="overview">Overview</TabsTrigger>
                  <TabsTrigger value="work">Work ({job.operations.length})</TabsTrigger>
                  <TabsTrigger value="spares">Spares ({job.spareItems.length})</TabsTrigger>
                  <TabsTrigger value="quality">Quality ({job.inspections.length})</TabsTrigger>
                  <TabsTrigger value="money">Billing</TabsTrigger>
                  <TabsTrigger value="history">History ({job.events.length})</TabsTrigger>
                </TabsList>

                <TabsContent value="overview" className="mt-carbon-04">
                  <Overview job={job} />
                </TabsContent>
                <TabsContent value="work" className="mt-carbon-04">
                  <WorkTab job={job} session={session} onChanged={state.reload} />
                </TabsContent>
                <TabsContent value="spares" className="mt-carbon-04">
                  <SparesTab job={job} session={session} onChanged={state.reload} />
                </TabsContent>
                <TabsContent value="quality" className="mt-carbon-04">
                  <QualityTab job={job} />
                </TabsContent>
                <TabsContent value="money" className="mt-carbon-04">
                  <MoneyTab job={job} />
                </TabsContent>
                <TabsContent value="history" className="mt-carbon-04">
                  <HistoryTab job={job} />
                </TabsContent>
              </Tabs>
            </>
          ) : null}
        </TearsheetBody>
      </TearsheetContent>
    </Tearsheet>
  );
}

function Overview({ job }: { job: JobDetail }) {
  return (
    <div className="space-y-carbon-05">
      <Section title="Job">
        <Row label="Customer" value={job.customerName} />
        <Row label="Category" value={CUSTOMER_CATEGORY_LABELS[job.customerCategory]} />
        <Row label="Job type" value={jobTypeLabel(job.jobType)} />
        <Row label="Inward" value={formatDateTime(job.inwardAt)} />
        <Row
          label="Committed PDT"
          value={
            job.committedPdtIso
              ? `${formatDateTime(job.committedPdtIso)}${job.committedPdtPending ? ' (awaiting MSD)' : ''}`
              : 'Not committed'
          }
        />
        <Row label="Recommended PDT" value={job.recommendedPdtIso ? formatDateTime(job.recommendedPdtIso) : 'Not available'} />
      </Section>

      {job.voc ? (
        <Section title={`Voice of customer · ${job.voc.mode === 'SELF_INPUT' ? 'self-input' : 'assisted'}`}>
          <div className="flex flex-wrap gap-1">
            {job.voc.complaints.map((c) => (
              <Tag key={c} size="sm">
                {c}
              </Tag>
            ))}
          </div>
          {job.voc.testRideFindings ? (
            <p className="mt-carbon-03 text-xs text-carbon-gray-70">
              <strong>Test ride:</strong> {job.voc.testRideFindings}
            </p>
          ) : null}
        </Section>
      ) : (
        <Section title="Voice of customer">
          <p className="text-xs text-carbon-gray-60">Not captured yet.</p>
        </Section>
      )}

      {job.vehicle && job.vehicle.unsoldRecommendations.length > 0 ? (
        <div className="border border-carbon-yellow-20 bg-carbon-yellow-10 p-carbon-04">
          <div className="label-01 mb-carbon-02 font-semibold uppercase tracking-wide text-carbon-yellow-70">
            Previously declined recommendations
          </div>
          {job.vehicle.unsoldRecommendations.map((rec) => (
            <div key={rec.id} className="border-t border-carbon-yellow-20 py-carbon-02 first:border-0">
              <div className="text-sm font-medium">{rec.description}</div>
              <div className="caption-01 text-carbon-gray-70">
                Raised {formatDateTime(rec.raisedOn)} · {formatInr(rec.estimatedAmount)}
                {rec.declinedReason ? ` · ${rec.declinedReason}` : ''}
              </div>
            </div>
          ))}
        </div>
      ) : null}

      {job.walkaround ? (
        <Section title="Reception walkaround">
          <div className="mb-carbon-03 flex gap-carbon-03 text-xs text-carbon-gray-60">
            <span>Odometer {job.walkaround.odometer.toLocaleString('en-IN')} km</span>
            <span>Fuel {job.walkaround.fuelLevel}%</span>
          </div>
          <div className="grid grid-cols-2 gap-carbon-02 sm:grid-cols-4">
            {job.walkaround.photos.map((photo) => {
              const asset = job.photos.find((p) => p.id === photo.mediaId);
              return (
                <div key={photo.mediaId} className="relative aspect-photo overflow-hidden border border-border">
                  {asset ? <img src={asset.dataUrl} alt={`${photo.angle} view`} className="h-full w-full object-cover" /> : null}
                  <span className="absolute inset-x-0 bottom-0 bg-carbon-gray-100/80 py-0.5 text-center text-[9px] font-bold uppercase tracking-wide text-white">
                    {photo.angle}
                  </span>
                </div>
              );
            })}
          </div>
          {job.walkaround.observations.length > 0 ? (
            <div className="mt-carbon-03 space-y-carbon-02">
              {job.walkaround.observations.map((obs) => (
                <div key={obs.id} className="flex items-center gap-carbon-02 text-xs">
                  <Tag size="sm" variant={obs.severity === 'CRITICAL' ? 'red' : obs.severity === 'MAJOR' ? 'yellow' : 'gray'}>
                    {obs.severity}
                  </Tag>
                  <span>{obs.label}</span>
                  {obs.note ? <span className="text-carbon-gray-60">· {obs.note}</span> : null}
                </div>
              ))}
            </div>
          ) : null}
        </Section>
      ) : null}

      {job.technicalInspection ? <InspectionCard job={job} /> : null}
    </div>
  );
}

function InspectionCard({ job }: { job: JobDetail }) {
  const items = job.technicalInspection?.items ?? [];
  const attention = items.filter((i) => i.result === 'NEEDS_ATTENTION');
  const checked = items.filter((i) => i.result !== 'NOT_CHECKED');
  const groups = Array.from(new Set(items.map((i) => i.group)));
  return (
    <Section title="Technical inspection">
      <div className="mb-carbon-02 flex items-center gap-carbon-03">
        <span className="caption-01 text-carbon-gray-60">
          {checked.length}/{items.length} checked
        </span>
        {attention.length > 0 ? (
          <Tag variant="yellow" size="sm" className="ml-auto">
            {attention.length} need attention
          </Tag>
        ) : null}
      </div>
      <div className="h-1.5 w-full bg-carbon-gray-20">
        <div className="h-full bg-carbon-blue-60" style={{ width: `${items.length ? (checked.length / items.length) * 100 : 0}%` }} />
      </div>
      <div className="mt-carbon-03 space-y-carbon-03">
        {groups.map((group) => (
          <div key={group}>
            <div className="label-01 mb-carbon-01 font-semibold uppercase tracking-wide text-carbon-gray-60">{group}</div>
            {items
              .filter((i) => i.group === group)
              .map((item) => (
                <div key={item.id} className="flex items-center gap-carbon-02 py-0.5 text-xs">
                  <span
                    className={cn(
                      'h-1.5 w-1.5 shrink-0 rounded-full',
                      item.result === 'OK'
                        ? 'bg-carbon-green-60'
                        : item.result === 'NEEDS_ATTENTION'
                          ? 'bg-carbon-red-60'
                          : 'bg-carbon-gray-30',
                    )}
                  />
                  <span className="flex-1">{item.label}</span>
                  {item.note ? <span className="text-[10px] text-carbon-gray-60">{item.note}</span> : null}
                </div>
              ))}
          </div>
        ))}
      </div>
    </Section>
  );
}

function WorkTab({ job, session, onChanged }: { job: JobDetail; session: SessionUser | null; onChanged: () => void }) {
  const toast = useNotify();
  const [busy, setBusy] = useState(false);
  // Only the assigned technician runs the clock. Everyone else reads the board:
  // a consultant starting a technician's timer would falsify the labour record.
  const canRunTasks =
    session?.role === 'TECHNICIAN' &&
    job.assignedTechnicianId === session.userId &&
    ['ASSIGNED', 'IN_PROGRESS', 'FQI_REWORK'].includes(job.stage);

  async function run(command: string, operationId?: string) {
    setBusy(true);
    try {
      await endpoints.command(job.id, command, operationId ? { operationId } : {});
      onChanged();
      toast(`${command} applied`, 'success');
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-carbon-03">
      {!canRunTasks && job.operations.length > 0 ? (
        <Notification variant="info" title="Read-only">
          Tasks are started and completed by the technician assigned to this job. You can see progress here.
        </Notification>
      ) : null}
      {job.operations.map((op) => (
        <div key={op.id} className="border border-border p-carbon-04">
          <div className="flex flex-wrap items-center gap-carbon-03">
            <span className="font-mono text-[10px] text-carbon-gray-50">{op.code}</span>
            <strong className="text-sm">{op.description}</strong>
            <Tag
              size="sm"
              className="ml-auto"
              variant={op.status === 'COMPLETED' ? 'green' : op.status === 'ACTIVE' ? 'blue' : op.status === 'PAUSED' ? 'yellow' : 'gray'}
            >
              {op.status.replace('_', ' ')}
            </Tag>
          </div>
          <div className="mt-1 caption-01 text-carbon-gray-60">
            FRT {formatMinutes(op.frtMinutes)} · actual {formatMinutes(op.actualMinutes)} ·{' '}
            {op.specialisation.toLowerCase()} · {op.minimumLevel.toLowerCase()}
          </div>
          {canRunTasks && op.status !== 'COMPLETED' ? (
            <div className="mt-carbon-03 flex gap-carbon-02">
              {op.status !== 'ACTIVE' ? (
                <Button size="sm" disabled={busy} onClick={() => run('startTask', op.id)}>
                  Start
                </Button>
              ) : null}
              {op.status === 'ACTIVE' ? (
                <Button size="sm" variant="tertiary" disabled={busy} onClick={() => run('pauseTask', op.id)}>
                  Pause
                </Button>
              ) : null}
              <Button size="sm" disabled={busy} onClick={() => run('completeTask', op.id)}>
                Complete
              </Button>
            </div>
          ) : op.status === 'COMPLETED' ? (
            <div className="mt-1 caption-01 text-carbon-gray-60">
              Completed {op.completedAt ? formatDateTime(op.completedAt) : ''}
            </div>
          ) : null}
        </div>
      ))}

      {job.pdtHistory.length > 0 ? (
        <Section title="PDT versions">
          {job.pdtHistory.map((v) => (
            <Row
              key={v.id}
              label={`${v.kind === 'COMMITMENT' ? 'Committed' : 'Recommended'} · ${formatTime(v.createdAt)}`}
              value={v.valueIso ? formatDateTime(v.valueIso) : 'Unable to estimate'}
            />
          ))}
        </Section>
      ) : null}
    </div>
  );
}

function SparesTab({ job, session, onChanged }: { job: JobDetail; session: SessionUser | null; onChanged: () => void }) {
  const toast = useNotify();
  const [busy, setBusy] = useState(false);

  // Each spare action belongs to one role. Showing them all to everyone is how a
  // consultant ended up able to issue stock from a job screen.
  const role = session?.role;
  const canIssue = role === 'PARTS_MANAGER' || role === 'WORKS_MANAGER' || role === 'PLATFORM_ADMIN';
  const canPickup = role === 'TECHNICIAN' && job.assignedTechnicianId === session?.userId;
  const canDecide = role === 'SC' || role === 'WORKS_MANAGER' || role === 'PLATFORM_ADMIN';

  async function act(fn: () => Promise<unknown>, label: string) {
    setBusy(true);
    try {
      await fn();
      onChanged();
      toast(label, 'success');
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  }

  if (job.spareItems.length === 0 && job.additionalWork.filter((w) => w.state === 'PENDING_APPROVAL').length === 0) {
    return <Notification variant="info">No spare items raised for this job.</Notification>;
  }

  return (
    <div className="space-y-carbon-03">
      {job.additionalWork.filter((w) => w.state === 'PENDING_APPROVAL').map((work) => (
        <div key={work.id} className="border border-border border-l-4 border-l-carbon-yellow-30 p-carbon-04">
          <div className="flex flex-wrap items-center gap-carbon-03">
            <strong className="text-sm">{work.description}</strong>
            <Tag size="sm" variant="yellow" className="ml-auto">
              Service awaiting approval
            </Tag>
          </div>
          <div className="mt-1 caption-01 text-carbon-gray-60">
            {work.labourMinutes} min labour · {formatInr(work.estimatedCost)}
            {work.isLabourOnly ? ' · labour only' : ''}
          </div>
          {canDecide ? (
            <div className="mt-carbon-03 flex gap-carbon-02">
              <Button
                size="sm"
                disabled={busy}
                onClick={() => act(() => endpoints.decideAdditionalWork(work.id, { approved: true }), 'Service approved')}
              >
                Approve
              </Button>
              <Button
                size="sm"
                variant="danger-tertiary"
                disabled={busy}
                onClick={() => act(() => endpoints.decideAdditionalWork(work.id, { approved: false }), 'Service rejected')}
              >
                Reject
              </Button>
            </div>
          ) : null}
        </div>
      ))}
      {job.spareItems.map((item) => (
        <div key={item.id} className="border border-border p-carbon-04">
          <div className="flex flex-wrap items-center gap-carbon-02">
            <strong className="text-sm">{item.description}</strong>
            <div className="ml-auto flex gap-1">
              {item.isBlocking ? (
                <Tag variant="yellow" size="sm">
                  Blocking
                </Tag>
              ) : null}
              <Tag
                size="sm"
                variant={
                  ['REJECTED', 'CANCELLED'].includes(item.state)
                    ? 'red'
                    : ['APPROVED', 'ISSUED', 'PICKED_UP'].includes(item.state)
                      ? 'green'
                      : 'yellow'
                }
              >
                {item.state.replace('_', ' ')}
              </Tag>
            </div>
          </div>
          <div className="mt-1 caption-01 text-carbon-gray-60">
            {item.partNumber ?? 'no part number'} · qty {item.quantity}
            {item.pricePerUnitPaise ? ` · ${formatInr(item.pricePerUnitPaise)} each` : ''}
            {item.binLocation ? ` · bin ${item.binLocation}` : ''}
            {item.stockStatus ? ` · ${item.stockStatus.replace('_', ' ').toLowerCase()}` : ''}
          </div>
          {item.etaIso ? <div className="caption-01 text-carbon-gray-60">ETA {formatDateTime(item.etaIso)}</div> : null}
          {item.returnReason ? <div className="caption-01 text-carbon-gray-60">Return: {item.returnReason}</div> : null}

          <div className="mt-carbon-03 flex flex-wrap gap-carbon-02">
            {item.state === 'QUOTED' && canDecide ? (
              <>
                <Button size="sm" disabled={busy} onClick={() => act(() => endpoints.approveSpare(item.id, { approved: true, channel: 'PHONE' }), 'Approved')}>
                  Approve
                </Button>
                <Button size="sm" variant="danger-tertiary" disabled={busy} onClick={() => act(() => endpoints.approveSpare(item.id, { approved: false, channel: 'PHONE' }), 'Rejected')}>
                  Reject
                </Button>
              </>
            ) : null}
            {item.state === 'APPROVED' && canIssue ? (
              <Button size="sm" disabled={busy} onClick={() => act(() => endpoints.issueSpare(item.id), 'Issued and added to the MSD job card')}>
                Allocate &amp; issue
              </Button>
            ) : null}
            {item.state === 'ISSUED' && canPickup ? (
              <Button size="sm" disabled={busy} onClick={() => act(() => endpoints.pickupSpare(item.id), 'Pickup confirmed')}>
                Confirm pickup
              </Button>
            ) : null}
            {['ISSUED', 'PICKED_UP'].includes(item.state) && canIssue ? (
              <>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={busy}
                  onClick={() =>
                    act(
                      () => endpoints.returnSpare(item.id, { reason: 'Unused return', replacement: false }),
                      'Returned: SAP stock restored and the MSD line removed',
                    )
                  }
                >
                  Return unused
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={busy}
                  onClick={() =>
                    act(
                      () =>
                        endpoints.returnSpare(item.id, {
                          reason: 'Wrong part issued',
                          replacement: true,
                          partNumber: item.partNumber,
                          description: `${item.description} (replacement)`,
                        }),
                      'Wrong part returned and a replacement raised',
                    )
                  }
                >
                  Wrong part
                </Button>
              </>
            ) : null}
          </div>
        </div>
      ))}
    </div>
  );
}

function QualityTab({ job }: { job: JobDetail }) {
  if (job.inspections.length === 0) {
    return (
      <Notification variant="info">
        No inspection cycles yet. Quality control opens when all work is complete.
      </Notification>
    );
  }
  return (
    <div className="space-y-carbon-03">
      {job.inspections.map((cycle) => {
        const fails = cycle.answers.filter((a) => a.result === 'FAIL');
        const passes = cycle.answers.filter((a) => a.result === 'PASS');
        const ride = job.testRides.find((r) => r.inspectionCycleId === cycle.id);
        return (
          <div key={cycle.id} className="border border-border p-carbon-04">
            <div className="flex flex-wrap items-center gap-carbon-03">
              <strong className="text-sm">
                Cycle {cycle.cycleNumber} · {cycle.checklistName}
              </strong>
              <Tag
                size="sm"
                className="ml-auto"
                variant={cycle.outcome === 'PASSED' ? 'green' : cycle.outcome === 'REJECTED' ? 'red' : 'yellow'}
              >
                {cycle.outcome ?? 'In progress'}
              </Tag>
            </div>
            <div className="mt-1 caption-01 text-carbon-gray-60">
              {passes.length} pass · {fails.length} fail · started {formatDateTime(cycle.startedAt)}
            </div>
            {cycle.rejectedReason ? <div className="caption-01 text-carbon-red-60">Rejected: {cycle.rejectedReason}</div> : null}
            {ride ? (
              <div className="caption-01 text-carbon-gray-60">
                Test ride {ride.outKm.toLocaleString('en-IN')} → {ride.inKm.toLocaleString('en-IN')} km ({ride.distanceKm} km)
                {ride.flagged ? ' · flagged above 20 km' : ''}
              </div>
            ) : null}
            {cycle.generalRemarks ? <p className="mt-carbon-02 text-xs text-carbon-gray-70">{cycle.generalRemarks}</p> : null}
          </div>
        );
      })}
    </div>
  );
}

function MoneyTab({ job }: { job: JobDetail }) {
  return (
    <div className="space-y-carbon-05">
      {job.invoice ? (
        <Section title={`Invoice ${job.invoice.ref}`}>
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border text-left">
                {['Kind', 'Description', 'Amount'].map((h, i) => (
                  <th
                    key={h}
                    className={cn(
                      'pb-carbon-02 text-[10px] font-semibold uppercase tracking-wide text-carbon-gray-60',
                      i === 2 && 'text-right',
                    )}
                  >
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {job.invoice.lines.map((line, i) => (
                <tr key={i} className="border-b border-border last:border-0">
                  <td className="py-carbon-02">
                    <Tag size="sm" variant={line.kind === 'PART' ? 'teal' : 'gray'}>
                      {line.kind}
                    </Tag>
                  </td>
                  <td className="py-carbon-02 text-xs">{line.description}</td>
                  <td className="py-carbon-02 text-right tnum">{formatInr(line.amountPaise)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="mt-carbon-03 border-t border-border pt-carbon-02">
            <Row label="Subtotal" value={formatInr(job.invoice.totalPaise - job.invoice.taxPaise)} />
            <Row label="GST 18%" value={formatInr(job.invoice.taxPaise)} />
            <div className="flex items-center justify-between pt-carbon-02">
              <strong className="text-sm">Total</strong>
              <strong className="text-base tnum">{formatInr(job.invoice.totalPaise)}</strong>
            </div>
          </div>
        </Section>
      ) : (
        <Notification variant="info">No invoice lines yet.</Notification>
      )}

      {job.payments.length > 0 ? (
        <Section title="Payment attempts">
          {job.payments.map((p) => (
            <div key={p.id} className="border-b border-border py-carbon-02 last:border-0">
              <div className="flex flex-wrap items-center gap-carbon-02">
                <span className="font-mono text-[10px]">{p.id.slice(0, 14)}</span>
                <div className="ml-auto flex gap-1">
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
                  <Tag size="sm" variant={p.state === 'SUCCEEDED' ? 'green' : p.state === 'FAILED' ? 'red' : 'yellow'}>
                    {p.state}
                  </Tag>
                </div>
              </div>
              <div className="caption-01 text-carbon-gray-60">
                {formatInr(p.amountPaise)} · {formatDateTime(p.createdAt)}
              </div>
            </div>
          ))}
        </Section>
      ) : null}

      {job.gatePass ? (
        <Section title="Gate pass">
          <div className="flex items-center gap-carbon-03">
            <span className="font-mono text-sm">{job.gatePass.code}</span>
            <Tag size="sm" variant={job.gatePass.usedAt ? 'gray' : 'green'} className="ml-auto">
              {job.gatePass.usedAt ? 'Used' : 'Active'}
            </Tag>
          </div>
          <div className="caption-01 text-carbon-gray-60">Issued {formatDateTime(job.gatePass.issuedAt)}</div>
        </Section>
      ) : null}
    </div>
  );
}

function HistoryTab({ job }: { job: JobDetail }) {
  if (job.events.length === 0) return <Notification variant="info">No stage events yet.</Notification>;
  return (
    <ol className="relative space-y-carbon-03 border-l border-border pl-carbon-04">
      {job.events.map((event) => (
        <li key={event.id} className="relative">
          <span className="absolute -left-[21px] top-1 h-2 w-2 rounded-full bg-carbon-blue-60" />
          <div className="text-sm font-medium">{event.command}</div>
          <div className="caption-01 text-carbon-gray-60">
            {stageLabel(event.fromStage ?? '—')} → {stageLabel(event.toStage)} · {event.actorLabel} ·{' '}
            {relativeTime(event.at, new Date().toISOString())}
          </div>
          {event.reason ? <div className="caption-01 italic text-carbon-gray-70">“{event.reason}”</div> : null}
        </li>
      ))}
    </ol>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="border border-border">
      <div className="border-b border-border bg-carbon-gray-10 px-carbon-04 py-carbon-02">
        <h3 className="label-01 font-semibold uppercase tracking-wide text-carbon-gray-60">{title}</h3>
      </div>
      <div className="px-carbon-04 py-carbon-03">{children}</div>
    </section>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-start justify-between gap-carbon-04 border-b border-border py-carbon-01 text-xs last:border-0">
      <span className="text-carbon-gray-60">{label}</span>
      <span className="text-right font-medium">{value}</span>
    </div>
  );
}

