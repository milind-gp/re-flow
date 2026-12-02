/** Floor Manager: bay board, allocation exceptions, reassignment, spare structuring. */
import { useState } from 'react';
import {
  SPECIALISATION_LABELS,
  priorityLabel,
  stageLabel,
  type Bay,
  type SessionUser,
  type SpareItem,
  type Technician,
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
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Tag } from '@/components/ui/tag';
import { TextArea } from '@/components/ui/text-area';
import { RefreshCw, Wrench } from 'lucide-react';
import { DraftPipeline } from '@/components/DraftPipeline';
import { AttendanceBoard } from '@/components/AttendanceBoard';

const BAY_STYLE: Record<string, string> = {
  OCCUPIED: 'border-l-carbon-blue-60 bg-carbon-blue-10',
  RESERVED: 'border-l-carbon-yellow-30 bg-carbon-yellow-10',
  BLOCKED: 'border-l-carbon-red-60 bg-carbon-red-10',
  FREE: 'border-l-carbon-green-60 bg-carbon-green-10',
};

export function FloorScreen({
  session,
  onOpenJob,
  onOpenCustomer,
}: {
  session: SessionUser;
  onOpenJob: (id: string) => void;
  onOpenCustomer?: (jobId: string) => void;
}) {
  const [tab, setTab] = useState('bays');
  const board = useAsync(() => endpoints.board(), [session.centreId]);
  const spares = useAsync(() => endpoints.spareQueue(), [session.centreId]);
  usePolling(() => {
    board.reload();
    spares.reload();
  }, 5000);
  const toast = useNotify();
  const [busy, setBusy] = useState(false);
  const [reassignJob, setReassignJob] = useState<any>(null);
  const [structure, setStructure] = useState<SpareItem | null>(null);

  const jobs = board.data?.jobs ?? [];
  const bays = board.data?.bays ?? [];
  const technicians = board.data?.technicians ?? [];

  const exceptions = jobs.filter(
    (j: any) =>
      j.flags.includes('MANUAL_CONFIRMATION_NEEDED') ||
      j.flags.includes('TECHNICIAN_UNAVAILABLE') ||
      j.blockers.includes('WAITING_FOR_BAY') ||
      (j.stage === 'WAITING_FOR_ASSIGNMENT' && !j.assignedTechnicianId),
  );

  const structuring = (spares.data ?? []).filter((s) => ['REQUESTED', 'STRUCTURED'].includes(s.state));

  async function sweep() {
    setBusy(true);
    try {
      const results = await endpoints.sweep();
      board.reload();
      toast(`alloc-v1 evaluated ${results.length} job(s)`, 'success');
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  }

  async function setBayStatus(bay: Bay, status: string) {
    setBusy(true);
    try {
      await endpoints.bayStatus(bay.id, {
        status,
        reason: status === 'BLOCKED' ? 'Blocked by floor manager' : undefined,
      });
      board.reload();
      toast(`${bay.code} set to ${status.toLowerCase()}`, 'success');
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  }

  if (board.loading && !board.data) return <InlineLoading status="active" description="Loading bay board" />;
  if (board.error) {
    return (
      <Notification variant="error" title="Could not load the bay board">
        {board.error}
      </Notification>
    );
  }

  return (
    <div className="space-y-carbon-05">
      <header className="flex flex-wrap items-start gap-carbon-03">
        <div>
          <h1 className="heading-04 font-semibold">Floor &amp; bays</h1>
          <p className="helper-text-01 text-carbon-gray-60">
            Bay occupancy, allocation exceptions and spare request structuring — without the paper job card.
          </p>
        </div>
        <Button size="sm" variant="tertiary" className="ml-auto" onClick={sweep} disabled={busy}>
          <RefreshCw className="mr-2 h-3.5 w-3.5" />
          Run allocation sweep
        </Button>
      </header>

      <div className="grid grid-cols-2 gap-carbon-03 lg:grid-cols-4">
        <Metric label="Occupied" value={bays.filter((b) => b.status === 'OCCUPIED').length} hint={`of ${bays.length} bays`} />
        <Metric label="Free" value={bays.filter((b) => b.status === 'FREE').length} hint="Ready for reservation" />
        <Metric label="Exceptions" value={exceptions.length} hint="Need a manual decision" />
        <Metric label="Parts to structure" value={structuring.length} hint="From technician requests" />
      </div>

      <Tabs value={tab} onValueChange={setTab}>
        <TabsList>
          <TabsTrigger value="bays">Bay board ({bays.length})</TabsTrigger>
          <TabsTrigger value="exceptions">Exceptions ({exceptions.length})</TabsTrigger>
          <TabsTrigger value="spares">Structure requests ({structuring.length})</TabsTrigger>
          <TabsTrigger value="drafts">Stage drafts</TabsTrigger>
          <TabsTrigger value="team">Team &amp; attendance</TabsTrigger>
        </TabsList>

        <TabsContent value="bays" className="mt-carbon-04 space-y-carbon-05">
          <div className="grid grid-cols-2 gap-carbon-03 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6">
            {bays.map((bay) => {
              const job = jobs.find((j: any) => j.assignedBayId === bay.id);
              const holder = job ? technicians.find((t: any) => t.userId === job.assignedTechnicianId) : null;
              const isWash = bay.capability === 'WASH';
              const washRunning = Boolean(job?.washStartedAt);
              return (
                <div
                  key={bay.id}
                  className={cn(
                    'flex min-h-[86px] flex-col border border-border border-l-4 p-carbon-03',
                    isWash && bay.status === 'FREE' ? 'border-l-carbon-cyan-60 bg-carbon-cyan-10' : BAY_STYLE[bay.status] ?? '',
                  )}
                >
                  <div className="flex items-center">
                    <span className="font-mono text-xs font-bold">{bay.code}</span>
                    <span className="ml-auto text-[9px] font-semibold uppercase tracking-wide text-carbon-gray-60">
                      {bay.capability}
                    </span>
                  </div>
                  {job ? (
                    <>
                      <div className="mt-auto font-mono text-[11px] font-semibold">{job.registrationNo}</div>
                      <div className="text-[10px] text-carbon-gray-60">{job.model}</div>
                      {/* Who has the bike, and what it is doing, without leaving the board. */}
                      <div className="mt-carbon-01 text-[10px] text-carbon-gray-70">
                        {holder ? holder.name : 'No technician yet'}
                        {isWash && washRunning ? ' · washing' : ''}
                      </div>
                      <div className="mt-carbon-01 flex flex-wrap gap-1">
                        <Tag size="sm" variant="blue">
                          {stageLabel(job.stage)}
                        </Tag>
                        {job.blockers.slice(0, 1).map((b: any) => (
                          <Tag key={b} size="sm" variant="yellow">
                            {b.replace(/_/g, ' ').toLowerCase()}
                          </Tag>
                        ))}
                      </div>
                      <button
                        type="button"
                        onClick={() => onOpenJob(job.id)}
                        className="mt-carbon-02 self-start text-[10px] font-semibold text-carbon-blue-70 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        Open job
                      </button>
                    </>
                  ) : (
                    <>
                      <div className="mt-auto text-[11px] text-carbon-gray-60">
                        {bay.status === 'BLOCKED' ? (bay.blockedReason ?? 'Blocked') : bay.status.toLowerCase()}
                      </div>
                      <button
                        type="button"
                        onClick={() => setBayStatus(bay, bay.status === 'BLOCKED' ? 'FREE' : 'BLOCKED')}
                        className="mt-carbon-02 self-start text-[10px] font-semibold text-carbon-blue-70 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        {bay.status === 'BLOCKED' ? 'Unblock' : 'Block'}
                      </button>
                    </>
                  )}
                </div>
              );
            })}
          </div>

          <Card>
            <CardHeader className="border-b border-border">
              <CardTitle>Technician availability</CardTitle>
            </CardHeader>
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border bg-carbon-gray-10 text-left">
                  {['Technician', 'Skills', 'Status', 'Working on', 'Open jobs'].map((h) => (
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
                {technicians.map((tech: Technician) => {
                  const open = jobs.filter(
                    (j: any) =>
                      j.assignedTechnicianId === tech.userId &&
                      ['ASSIGNED', 'IN_PROGRESS', 'FQI_REWORK', 'PRE_WASH', 'POST_WASH'].includes(j.stage),
                  );
                  return (
                    <tr key={tech.userId} className="border-b border-border last:border-0 hover:bg-carbon-gray-10">
                      <td className="px-carbon-04 py-carbon-03">
                        <div className="text-sm font-medium">{tech.name}</div>
                        <div className="font-mono text-[11px] text-carbon-gray-60">{tech.employeeCode}</div>
                      </td>
                      <td className="px-carbon-04 py-carbon-03">
                        <div className="flex flex-wrap gap-1">
                          {tech.skills.map((skill) => (
                            <Tag
                              key={skill.specialisation}
                              size="sm"
                              title={SPECIALISATION_LABELS[skill.specialisation]}
                            >
                              {skill.specialisation.slice(0, 4)} · {skill.level.slice(0, 3)}
                            </Tag>
                          ))}
                        </div>
                      </td>
                      <td className="px-carbon-04 py-carbon-03">
                        <Tag
                          size="sm"
                          variant={
                            !tech.checkedIn ? 'gray' : tech.onBreak ? 'yellow' : tech.available ? 'green' : 'red'
                          }
                        >
                          {!tech.checkedIn ? 'Not checked in today' : tech.onBreak ? 'On break' : tech.available ? 'Available' : 'Unavailable'}
                        </Tag>
                      </td>
                      <td className="px-carbon-04 py-carbon-03">
                        {open.length === 0 ? (
                          <span className="text-xs text-carbon-gray-50">Idle</span>
                        ) : (
                          <div className="space-y-1">
                            {open.map((j: any) => {
                              const bay = bays.find((b) => b.id === j.assignedBayId);
                              return (
                                <button
                                  key={j.id}
                                  type="button"
                                  onClick={() => onOpenJob(j.id)}
                                  className="flex w-full items-center gap-carbon-02 text-left text-[11px] hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                                >
                                  <span className="font-mono font-semibold">{j.registrationNo}</span>
                                  <span className="text-carbon-gray-60">{bay ? bay.code : 'no bay'}</span>
                                  <Tag size="sm" variant="blue">
                                    {stageLabel(j.stage)}
                                  </Tag>
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </td>
                      <td className="px-carbon-04 py-carbon-03 tnum">{open.length}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </Card>
        </TabsContent>

        <TabsContent value="exceptions" className="mt-carbon-04 space-y-carbon-03">
          {exceptions.length === 0 ? (
            <Notification variant="info">
              No allocation exceptions. Every ready job has a technician and a bay.
            </Notification>
          ) : (
            exceptions.map((job: any) => {
              const needsBay = job.blockers.includes('WAITING_FOR_BAY');
              const needsSkill = job.flags.includes('MANUAL_CONFIRMATION_NEEDED');
              const needsTech = !job.assignedTechnicianId;
              return (
                <Card key={job.id} className="border-l-4 border-l-carbon-yellow-30">
                  <CardContent className="pt-carbon-05">
                    <div className="flex flex-wrap items-center gap-carbon-03">
                      <span className="font-mono text-sm font-semibold">{job.registrationNo}</span>
                      <Tag variant="blue" size="sm">
                        {stageLabel(job.stage)}
                      </Tag>
                      <Tag
                        size="sm"
                        variant={job.priority === 'HIGH' ? 'red' : job.priority === 'MEDIUM' ? 'yellow' : 'gray'}
                      >
                        {priorityLabel(job.priority)}
                      </Tag>
                      <div className="ml-auto flex gap-carbon-02">
                        <Button size="sm" variant="ghost" onClick={() => onOpenJob(job.id)}>
                          Open
                        </Button>
                        <Button size="sm" onClick={() => setReassignJob(job)}>
                          <Wrench className="mr-2 h-3.5 w-3.5" />
                          Assign
                        </Button>
                      </div>
                    </div>
                    <div className="mt-carbon-02 text-xs text-carbon-gray-60">
                      {job.model} · {job.customerName}
                    </div>
                    <div className="mt-carbon-03 flex flex-wrap gap-1">
                      {needsSkill ? (
                        <Tag variant="red" size="sm">
                          No exact skill match — confirm the closest technician
                        </Tag>
                      ) : null}
                      {needsBay ? (
                        <Tag variant="yellow" size="sm">
                          Waiting for a compatible bay
                        </Tag>
                      ) : null}
                      {needsTech && !needsSkill ? (
                        <Tag variant="teal" size="sm">
                          Unassigned in the queue
                        </Tag>
                      ) : null}
                      {job.flags.includes('TECHNICIAN_UNAVAILABLE') ? (
                        <Tag variant="red" size="sm">
                          Technician unavailable
                        </Tag>
                      ) : null}
                    </div>
                  </CardContent>
                </Card>
              );
            })
          )}
        </TabsContent>

        <TabsContent value="spares" className="mt-carbon-04 space-y-carbon-03">
          {structuring.length === 0 ? (
            <Notification variant="info">No spare requests are waiting to be structured.</Notification>
          ) : (
            structuring.map((item) => (
              <Card key={item.id}>
                <CardContent className="flex flex-wrap items-center gap-carbon-03 pt-carbon-05">
                  <Tag size="sm" variant={item.state === 'REQUESTED' ? 'yellow' : 'gray'}>
                    {item.state}
                  </Tag>
                  <span className="flex-1 text-sm">{item.description}</span>
                  <Button size="sm" onClick={() => setStructure(item)}>
                    Structure
                  </Button>
                  <span className="w-full caption-01 text-carbon-gray-60">
                    Job {item.jobId.slice(0, 12)} · qty {item.quantity}
                  </span>
                </CardContent>
              </Card>
            ))
          )}
        </TabsContent>

        <TabsContent value="drafts" className="mt-carbon-04">
          <DraftPipeline role={session.role} onOpenJob={onOpenJob} onOpenCustomer={onOpenCustomer} />
        </TabsContent>

        <TabsContent value="team" className="mt-carbon-04">
          <AttendanceBoard centreId={session.centreId} canAct userId={session.userId} />
        </TabsContent>
      </Tabs>

      {reassignJob ? (
        <AssignModal
          job={reassignJob}
          technicians={technicians}
          bays={bays}
          onClose={() => setReassignJob(null)}
          onDone={() => {
            setReassignJob(null);
            board.reload();
          }}
        />
      ) : null}

      {structure ? (
        <StructureModal
          item={structure}
          onClose={() => setStructure(null)}
          onDone={() => {
            setStructure(null);
            spares.reload();
          }}
        />
      ) : null}
    </div>
  );
}

function AssignModal({
  job,
  technicians,
  bays,
  onClose,
  onDone,
}: {
  job: any;
  technicians: Technician[];
  bays: Bay[];
  onClose: () => void;
  onDone: () => void;
}) {
  const [technicianId, setTechnicianId] = useState(job.assignedTechnicianId ?? '');
  const [bayId, setBayId] = useState(job.assignedBayId ?? '');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const toast = useNotify();

  const isReassign = Boolean(job.assignedTechnicianId);
  const freeBays = bays.filter((b) => b.capability !== 'WASH' && (b.status === 'FREE' || b.id === job.assignedBayId));

  async function submit() {
    setBusy(true);
    try {
      if (isReassign) {
        await endpoints.command(job.id, 'reassign', {
          technicianId,
          reason: reason || 'Floor manager reassignment',
          expectedVersion: job.version,
        });
      } else {
        await endpoints.command(job.id, 'assign', {
          technicianId,
          bayId: bayId || undefined,
          reason: reason || undefined,
          expectedVersion: job.version,
        });
      }
      toast(isReassign ? 'Job reassigned' : 'Job assigned', 'success');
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
          <ModalTitle>{isReassign ? 'Reassign job' : 'Assign job'}</ModalTitle>
        </ModalHeader>
        <ModalBody className="space-y-carbon-04">
          <div className="flex flex-wrap items-center gap-carbon-03 bg-carbon-gray-10 p-carbon-03">
            <span className="font-mono text-xs font-bold">{job.registrationNo}</span>
            <span className="text-carbon-gray-60">· {job.model}</span>
            <Tag variant="blue" size="sm" className="ml-auto">
              {stageLabel(job.stage)}
            </Tag>
          </div>

          <div>
            <Label htmlFor="assign-tech" className="label-01 mb-carbon-02 block font-semibold text-carbon-gray-70">
              Technician
            </Label>
            <Select value={technicianId} onValueChange={setTechnicianId}>
              <SelectTrigger id="assign-tech">
                <SelectValue placeholder="Select a technician" />
              </SelectTrigger>
              <SelectContent>
                {technicians.map((tech) => (
                  <SelectItem key={tech.userId} value={tech.userId} disabled={!tech.checkedIn}>
                    {tech.name}
                    {tech.checkedIn ? '' : ' (absent)'} —{' '}
                    {tech.skills.map((s) => `${s.specialisation.slice(0, 4)}:${s.level.slice(0, 3)}`).join(', ')}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {!isReassign ? (
            <div>
              <Label htmlFor="assign-bay" className="label-01 mb-carbon-02 block font-semibold text-carbon-gray-70">
                Bay (optional)
              </Label>
              <Select value={bayId || 'auto'} onValueChange={(v) => setBayId(v === 'auto' ? '' : v)}>
                <SelectTrigger id="assign-bay">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="auto">Let the system reserve one</SelectItem>
                  {freeBays.map((bay) => (
                    <SelectItem key={bay.id} value={bay.id}>
                      {bay.code} · {bay.capability}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          ) : null}

          <div>
            <Label htmlFor="assign-reason" className="label-01 mb-carbon-02 block font-semibold text-carbon-gray-70">
              Reason {isReassign ? '(required)' : '(optional)'}
            </Label>
            <TextArea
              id="assign-reason"
              placeholder="Every change of technician or priority needs a reason and is audited"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              rows={2}
            />
          </div>
        </ModalBody>
        <ModalFooter>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={busy || !technicianId} onClick={submit}>
            {isReassign ? 'Reassign' : 'Assign'}
          </Button>
        </ModalFooter>
      </ModalContent>
    </Modal>
  );
}

function StructureModal({ item, onClose, onDone }: { item: SpareItem; onClose: () => void; onDone: () => void }) {
  const [description, setDescription] = useState(item.description);
  const [partNumber, setPartNumber] = useState(item.partNumber ?? '');
  const [quantity, setQuantity] = useState(item.quantity);
  const [isBlocking, setIsBlocking] = useState(item.isBlocking);
  const [busy, setBusy] = useState(false);
  const toast = useNotify();

  async function submit() {
    setBusy(true);
    try {
      await endpoints.structureSpare(item.id, {
        description,
        partNumber: partNumber || undefined,
        quantity,
        isBlocking,
      });
      toast('Structured. Sent to parts for a quote.', 'success');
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
          <ModalTitle>Structure spare request</ModalTitle>
        </ModalHeader>
        <ModalBody className="space-y-carbon-04">
          <div>
            <Label htmlFor="struct-desc" className="label-01 mb-carbon-02 block font-semibold text-carbon-gray-70">
              Description
            </Label>
            <Input id="struct-desc" value={description} onChange={(e) => setDescription(e.target.value)} />
          </div>
          <div className="grid grid-cols-2 gap-carbon-04">
            <div>
              <Label htmlFor="struct-part" className="label-01 mb-carbon-02 block font-semibold text-carbon-gray-70">
                Part number
              </Label>
              <Input
                id="struct-part"
                className="font-mono uppercase"
                value={partNumber}
                onChange={(e) => setPartNumber(e.target.value.toUpperCase())}
                placeholder="RE-…"
              />
            </div>
            <div>
              <Label htmlFor="struct-qty" className="label-01 mb-carbon-02 block font-semibold text-carbon-gray-70">
                Quantity
              </Label>
              <Input
                id="struct-qty"
                type="number"
                min={1}
                value={quantity}
                onChange={(e) => setQuantity(Number(e.target.value))}
              />
            </div>
          </div>
          <div className="flex items-start gap-carbon-03">
            <Checkbox
              id="struct-blocking"
              checked={isBlocking}
              onCheckedChange={(v) => setIsBlocking(Boolean(v))}
              className="mt-0.5"
            />
            <Label htmlFor="struct-blocking" className="cursor-pointer">
              <span className="block text-sm font-medium">Blocks the job until this part is fitted</span>
              <span className="block text-xs font-normal text-carbon-gray-60">
                Non-blocking items still prevent Ready for FQI until they are terminal.
              </span>
            </Label>
          </div>
        </ModalBody>
        <ModalFooter>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={busy || !description.trim()} onClick={submit}>
            Send for quote
          </Button>
        </ModalFooter>
      </ModalContent>
    </Modal>
  );
}

function Metric({ label, value, hint }: { label: string; value: string | number; hint: string }) {
  return (
    <div className="border-l-2 border-carbon-gray-50 bg-carbon-gray-10 px-carbon-04 py-carbon-03">
      <div className="label-01 font-semibold uppercase tracking-wide text-carbon-gray-60">{label}</div>
      <div className="text-2xl font-semibold leading-tight tnum">{value}</div>
      <div className="helper-text-01 text-carbon-gray-60">{hint}</div>
    </div>
  );
}
