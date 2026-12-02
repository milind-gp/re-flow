/** Gate & inward (AUD-1.4, AUD-2). Plate/VIN scan, fast-track, gate pass verify. */
import { useState } from 'react';
import {
  CUSTOMER_CATEGORY_LABELS,
  formatDateTime,
  jobTypeLabel,
  stageLabel,
  type CustomerCategory,
  type JobType,
  type SessionUser,
} from '@workshop/shared';
import { endpoints } from '@/lib/api';
import { useAsync, useNotify } from '@/components/common';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { InlineLoading } from '@/components/ui/inline-loading';
import { Input } from '@/components/ui/input';
import { Modal, ModalBody, ModalContent, ModalFooter, ModalHeader, ModalTitle } from '@/components/ui/modal';
import { Notification } from '@/components/ui/notification';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Tag } from '@/components/ui/tag';
import { Camera, QrCode, Search, Shield } from 'lucide-react';
import { cn } from '@/lib/utils';

export function GateScreen({ session, onOpenJob }: { session: SessionUser; onOpenJob: (id: string) => void }) {
  const [query, setQuery] = useState('');
  const [lookup, setLookup] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const [inwardResult, setInwardResult] = useState<any>(null);
  const [gatePassCode, setGatePassCode] = useState('');
  const [verifyResult, setVerifyResult] = useState<any>(null);
  const toast = useNotify();
  const boardState = useAsync(() => endpoints.board(), []);
  const exits = (boardState.data?.jobs ?? []).filter(
    (j: any) => j.stage === 'READY_FOR_HANDOVER' || j.stage === 'READY_FOR_DELIVERY',
  );

  async function runLookup(value: string, source: 'PLATE_SCAN' | 'VIN_SCAN' | 'MANUAL') {
    if (!value.trim()) return;
    setBusy(true);
    setLookup(null);
    try {
      const result = await endpoints.lookup(value.trim());
      setLookup({ ...result, source, typed: value.trim() });
      if (!result.vehicle) {
        toast('No matching vehicle in MSD. You can still create a manual inward.', 'warning');
      }
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  }

  async function createInward(form: {
    registrationNo: string;
    vin: string;
    model: string;
    customerName: string;
    customerPhone: string;
    customerCategory: CustomerCategory;
    jobType: JobType;
  }) {
    setBusy(true);
    try {
      const result = await endpoints.inward({
        ...form,
        appointmentId: lookup?.appointment?.id,
        scanSource: lookup?.source ?? 'MANUAL',
        photoDataUrl: placeholderPhoto(),
      });
      setInwardResult(result);
      setLookup(null);
      boardState.reload();
      toast(`Inward created. MSD job card ${result.job.jobCardNo}`, 'success');
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  }

  async function verifyPass() {
    setBusy(true);
    try {
      const result = await endpoints.verifyGatePass(gatePassCode);
      setVerifyResult(result);
      toast(result.valid ? 'Gate pass valid. Handover can proceed.' : (result.reason ?? 'Gate pass is not valid'), result.valid ? 'success' : 'error');
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-carbon-05">
      <header className="flex flex-wrap items-start gap-carbon-03">
        <div>
          <h1 className="heading-04 font-semibold">Gate &amp; inward</h1>
          <p className="helper-text-01 text-carbon-gray-60">
            Security captures entry evidence and starts the inward. MSD issues the token and job card number.
          </p>
        </div>
        <Tag variant="blue" className="ml-auto">
          {session.centreName}
        </Tag>
      </header>

      <div className="grid grid-cols-1 gap-carbon-05 lg:grid-cols-2">
        <Card>
          <CardHeader className="flex-row items-center gap-2 border-b border-border">
            <Shield className="h-4 w-4 text-carbon-blue-60" />
            <CardTitle>Vehicle identification</CardTitle>
          </CardHeader>
          <CardContent className="pt-carbon-05">
            <div className="relative mb-carbon-04">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-carbon-gray-50" />
              <Input
                className="pl-9 font-mono uppercase"
                placeholder="Registration number or VIN"
                value={query}
                onChange={(e) => setQuery(e.target.value.toUpperCase())}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') runLookup(query, 'MANUAL');
                }}
              />
            </div>
            <div className="flex flex-wrap gap-carbon-03">
              <Button size="sm" variant="tertiary" disabled={busy || !query} onClick={() => runLookup(query, 'PLATE_SCAN')}>
                <Camera className="mr-2 h-3.5 w-3.5" />
                Scan number plate
              </Button>
              <Button size="sm" variant="tertiary" disabled={busy || !query} onClick={() => runLookup(query, 'VIN_SCAN')}>
                <QrCode className="mr-2 h-3.5 w-3.5" />
                Scan VIN barcode
              </Button>
              <Button size="sm" disabled={busy} onClick={() => runLookup(query, 'MANUAL')}>
                Look up
              </Button>
            </div>
            <p className="mt-carbon-04 caption-01 text-carbon-gray-60">
              Plate and VIN scans fetch the vehicle, customer and any appointment for today, so reception never
              re-captures the same data.
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex-row items-center gap-2 border-b border-border">
            <QrCode className="h-4 w-4 text-carbon-blue-60" />
            <CardTitle>Gate pass verification</CardTitle>
          </CardHeader>
          <CardContent className="pt-carbon-05">
            <label className="label-01 mb-carbon-02 block font-semibold text-carbon-gray-70">
              Scan or type the gate pass code
            </label>
            <Input
              className="mb-carbon-04 font-mono"
              placeholder="GP-…"
              value={gatePassCode}
              onChange={(e) => setGatePassCode(e.target.value)}
            />
            <Button size="sm" disabled={busy || !gatePassCode.trim()} onClick={verifyPass}>
              Verify pass
            </Button>

            {verifyResult ? (
              <div className="mt-carbon-04">
                <Notification
                  variant={verifyResult.valid ? 'success' : 'error'}
                  title={verifyResult.valid ? 'Valid gate pass' : 'Not valid'}
                >
                  {verifyResult.valid
                    ? 'This pass has not been used and is not revoked.'
                    : verifyResult.reason}
                  {verifyResult.valid ? (
                    <div className="mt-carbon-03">
                      <Button
                        size="sm"
                        onClick={async () => {
                          try {
                            await endpoints.handover(verifyResult.jobId, gatePassCode);
                            toast('Handover recorded. Job closed.', 'success');
                            setVerifyResult(null);
                            setGatePassCode('');
                            boardState.reload();
                          } catch (err) {
                            toast((err as Error).message, 'error');
                          }
                        }}
                      >
                        Record handover
                      </Button>
                    </div>
                  ) : null}
                </Notification>
              </div>
            ) : null}
          </CardContent>
        </Card>
      </div>

      {lookup ? (
        <InwardForm lookup={lookup} busy={busy} onCancel={() => setLookup(null)} onSubmit={createInward} />
      ) : null}

      {inwardResult ? (
        <Notification
          variant="success"
          title="Inward created"
          dismissible
          onDismiss={() => setInwardResult(null)}
        >
          <div className="mt-carbon-03 grid grid-cols-2 gap-carbon-04 lg:grid-cols-4">
            <Field label="MSD job card" value={inwardResult.job.jobCardNo} mono />
            <Field label="Arrival token" value={inwardResult.token} mono />
            <Field
              label="Category"
              value={CUSTOMER_CATEGORY_LABELS[inwardResult.customerCategory as CustomerCategory]}
            />
            <Field label="Fast-track" value={inwardResult.fastTrack ? 'Yes — appointment' : 'No — walk-in'} />
          </div>
          {inwardResult.unsoldRecommendations?.length > 0 ? (
            <p className="mt-carbon-03 text-xs">
              {inwardResult.unsoldRecommendations.length} previously declined recommendation(s) will surface for the
              service consultant.
            </p>
          ) : null}
          <div className="mt-carbon-03">
            <Button size="sm" variant="tertiary" onClick={() => onOpenJob(inwardResult.job.id)}>
              Open job
            </Button>
          </div>
        </Notification>
      ) : null}

      <Card>
        <CardHeader className="flex-row items-center gap-2 border-b border-border">
          <CardTitle>Vehicles awaiting exit</CardTitle>
          <span className="ml-auto caption-01 text-carbon-gray-60">{exits.length} job(s)</span>
        </CardHeader>
        {boardState.loading ? (
          <CardContent>
            <InlineLoading status="active" description="Loading" />
          </CardContent>
        ) : exits.length === 0 ? (
          <CardContent className="text-sm text-carbon-gray-60">No vehicles are ready for handover right now.</CardContent>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border bg-carbon-gray-10 text-left">
                {['Job card', 'Vehicle', 'Stage', 'Customer', ''].map((h) => (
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
              {exits.map((job: any) => (
                <tr key={job.id} className="border-b border-border last:border-0 hover:bg-carbon-gray-10">
                  <td className="px-carbon-04 py-carbon-03 font-mono text-xs">{job.jobCardNo}</td>
                  <td className="px-carbon-04 py-carbon-03">
                    <div className="font-mono text-xs">{job.registrationNo}</div>
                    <div className="text-[11px] text-carbon-gray-60">{job.model}</div>
                  </td>
                  <td className="px-carbon-04 py-carbon-03">
                    <Tag variant="blue" size="sm">
                      {stageLabel(job.stage)}
                    </Tag>
                  </td>
                  <td className="px-carbon-04 py-carbon-03 text-carbon-gray-70">{job.customerName}</td>
                  <td className="px-carbon-04 py-carbon-03 text-right">
                    <Button size="sm" variant="ghost" onClick={() => onOpenJob(job.id)}>
                      Open
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </div>
  );
}

function Field({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div>
      <div className="label-01 font-semibold uppercase tracking-wide text-carbon-gray-60">{label}</div>
      <div className={cn('text-sm', mono && 'font-mono text-xs')}>{value}</div>
    </div>
  );
}

function InwardForm({
  lookup,
  busy,
  onCancel,
  onSubmit,
}: {
  lookup: any;
  busy: boolean;
  onCancel: () => void;
  onSubmit: (form: any) => void;
}) {
  const [registrationNo, setRegistrationNo] = useState(lookup.vehicle?.registrationNo ?? lookup.typed ?? '');
  const [vin, setVin] = useState(lookup.vehicle?.vin ?? (lookup.source === 'VIN_SCAN' ? lookup.typed : ''));
  const [model, setModel] = useState(lookup.vehicle?.model ?? 'Classic 350');
  const [customerName, setCustomerName] = useState(lookup.vehicle?.customerName ?? '');
  const [customerPhone, setCustomerPhone] = useState(lookup.vehicle?.customerPhone ?? '');
  const [jobType, setJobType] = useState<JobType>(lookup.appointment?.jobType ?? 'SCHEDULED');
  const [customerCategory, setCustomerCategory] = useState<CustomerCategory>(
    lookup.appointment?.serviceCategory ?? 'WALK_IN_FREE',
  );

  return (
    <Modal open onOpenChange={(open) => !open && onCancel()}>
      <ModalContent size="lg">
        <ModalHeader>
          <ModalTitle>{lookup.vehicle ? 'Confirm inward' : 'Create manual inward'}</ModalTitle>
        </ModalHeader>
        <ModalBody>
          <div className="mb-carbon-04 flex flex-wrap items-center gap-carbon-02">
            <Tag variant={lookup.source === 'VIN_SCAN' ? 'teal' : lookup.source === 'PLATE_SCAN' ? 'blue' : 'gray'}>
              {lookup.source.replace('_', ' ')}
            </Tag>
            <Tag variant={lookup.vehicle ? 'green' : 'yellow'}>
              {lookup.vehicle ? 'Vehicle found in MSD' : 'New vehicle'}
            </Tag>
            {lookup.appointment ? <Tag variant="blue">Appointment · fast-track</Tag> : null}
          </div>

          {lookup.appointment ? (
            <div className="mb-carbon-04 bg-carbon-blue-10 p-carbon-04 text-carbon-blue-70">
              <div className="label-01 mb-carbon-02 font-semibold uppercase tracking-wide">Matched appointment</div>
              <div className="grid grid-cols-1 gap-carbon-03 sm:grid-cols-3">
                <div>
                  <div className="caption-01 opacity-80">Scheduled</div>
                  <div className="text-sm">{formatDateTime(lookup.appointment.scheduledAt)}</div>
                </div>
                <div>
                  <div className="caption-01 opacity-80">Booked via</div>
                  <div className="text-sm">{lookup.appointment.source === 'RE_APP' ? 'RE customer app' : 'CRM team'}</div>
                </div>
                <div>
                  <div className="caption-01 opacity-80">Reminders sent</div>
                  <div className="text-sm">{lookup.appointment.remindersSent.join(', ') || 'none'}</div>
                </div>
              </div>
            </div>
          ) : null}

          {lookup.unsoldRecommendations?.length > 0 ? (
            <div className="mb-carbon-04 bg-carbon-yellow-10 p-carbon-04 text-carbon-gray-100">
              <div className="label-01 mb-carbon-02 font-semibold uppercase tracking-wide text-carbon-yellow-70">
                Previously declined work
              </div>
              {lookup.unsoldRecommendations.map((rec: any) => (
                <div key={rec.id} className="border-t border-carbon-yellow-20 py-carbon-02 first:border-0">
                  <div className="text-sm">{rec.description}</div>
                  <div className="caption-01 text-carbon-gray-70">{rec.declinedReason}</div>
                </div>
              ))}
            </div>
          ) : null}

          <div className="grid grid-cols-1 gap-carbon-04 sm:grid-cols-2">
            <div>
              <label className="label-01 mb-carbon-02 block font-semibold text-carbon-gray-70">
                Registration number
              </label>
              <Input
                className="font-mono uppercase"
                value={registrationNo}
                onChange={(e) => setRegistrationNo(e.target.value.toUpperCase())}
              />
            </div>
            <div>
              <label className="label-01 mb-carbon-02 block font-semibold text-carbon-gray-70">
                VIN <span className="font-normal text-carbon-gray-60">(optional)</span>
              </label>
              <Input
                className="font-mono uppercase"
                value={vin}
                onChange={(e) => setVin(e.target.value.toUpperCase())}
                placeholder="Scan or leave blank"
              />
              <p className="mt-carbon-02 caption-01 text-carbon-gray-60">
                {vin.trim()
                  ? 'This VIN is matched against the MSD master before the job card is created.'
                  : 'Blank is fine: a provisional VIN is issued and the plate becomes the identity.'}
              </p>
            </div>
            <div>
              <label className="label-01 mb-carbon-02 block font-semibold text-carbon-gray-70">Model</label>
              <Select value={model} onValueChange={setModel}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {[
                    'Classic 350',
                    'Bullet 350',
                    'Hunter 350',
                    'Meteor 350',
                    'Himalayan 450',
                    'Scram 440',
                    'Interceptor 650',
                    'Continental GT 650',
                    'Super Meteor 650',
                  ].map((m) => (
                    <SelectItem key={m} value={m}>
                      {m}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div>
              <label className="label-01 mb-carbon-02 block font-semibold text-carbon-gray-70">Job type</label>
              <Select value={jobType} onValueChange={(v) => setJobType(v as JobType)}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="SCHEDULED">Scheduled service</SelectItem>
                  <SelectItem value="REPAIR">Repair</SelectItem>
                  <SelectItem value="BREAKDOWN">Breakdown</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div>
              <label className="label-01 mb-carbon-02 block font-semibold text-carbon-gray-70">Customer name</label>
              <Input value={customerName} onChange={(e) => setCustomerName(e.target.value)} />
            </div>
            <div>
              <label className="label-01 mb-carbon-02 block font-semibold text-carbon-gray-70">Customer phone</label>
              <Input value={customerPhone} onChange={(e) => setCustomerPhone(e.target.value)} />
            </div>
            <div className="sm:col-span-2">
              <label className="label-01 mb-carbon-02 block font-semibold text-carbon-gray-70">
                Service category
              </label>
              <Select value={customerCategory} onValueChange={(v) => setCustomerCategory(v as CustomerCategory)}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {(Object.keys(CUSTOMER_CATEGORY_LABELS) as CustomerCategory[]).map((key) => (
                    <SelectItem key={key} value={key}>
                      {CUSTOMER_CATEGORY_LABELS[key]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
        </ModalBody>
        <ModalFooter>
          <Button variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
          <Button
            disabled={busy || !registrationNo.trim()}
            onClick={() =>
              onSubmit({
                registrationNo,
                vin: vin.trim(),
                model,
                customerName: customerName || 'Walk-in customer',
                customerPhone: customerPhone || '0000000000',
                customerCategory,
                jobType,
              })
            }
          >
            Create inward
          </Button>
        </ModalFooter>
      </ModalContent>
    </Modal>
  );
}

/** Deterministic placeholder image so the demo has visible photo evidence. */
export function placeholderPhoto(label = 'Gate photo', hue = 215): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="480" height="360" viewBox="0 0 480 360">
  <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
    <stop offset="0" stop-color="hsl(${hue},32%,88%)"/><stop offset="1" stop-color="hsl(${hue},24%,72%)"/>
  </linearGradient></defs>
  <rect width="480" height="360" fill="url(#g)"/>
  <g stroke="hsl(${hue},30%,45%)" stroke-width="3" fill="none" opacity="0.75">
    <circle cx="150" cy="240" r="42"/><circle cx="345" cy="240" r="42"/>
    <path d="M150 240 L205 165 L300 165 L345 240 M205 165 L228 130 L288 130 L300 165"/>
    <path d="M150 240 L120 200 M345 240 L375 195"/>
  </g>
  <text x="240" y="330" font-family="system-ui,sans-serif" font-size="15" fill="hsl(${hue},30%,32%)" text-anchor="middle" font-weight="600">${label}</text>
</svg>`;
  return `data:image/svg+xml;base64,${btoa(svg)}`;
}

/**
 * Deterministic placeholder video poster. The demo has no camera, so a rendered
 * frame stands in for a damage clip while using the same media pipeline
 * (ownerKind, ownerRef, angle, mediaKind) that a real upload uses.
 */
export function placeholderVideo(label = 'Damage clip', hue = 12): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="480" height="360" viewBox="0 0 480 360">
  <rect width="480" height="360" fill="hsl(${hue},34%,90%)"/>
  <g fill="none" stroke="hsl(${hue},38%,42%)" stroke-width="4" opacity="0.8">
    <circle cx="240" cy="158" r="56"/>
    <path d="M222 134 L268 158 L222 182 Z" fill="hsl(${hue},38%,42%)" stroke="none" opacity="0.85"/>
  </g>
  <text x="240" y="272" font-family="system-ui,sans-serif" font-size="15" fill="hsl(${hue},34%,30%)" text-anchor="middle" font-weight="600">${label}</text>
  <text x="240" y="296" font-family="ui-monospace,monospace" font-size="10" fill="hsl(${hue},26%,44%)" text-anchor="middle">VIDEO CLIP · 0:08</text>
</svg>`;
  return `data:image/svg+xml;base64,${btoa(svg)}`;
}
