/**
 * The four draft buckets from the source sheet (CSV rows 58-73):
 * inspection required, services required, parts required, customer approval required.
 * Each role works its own bucket: Technician finishes the sheet, the Floor Manager
 * prices services, the Parts Manager quotes parts, and the SC takes the decision.
 */
import { useState } from 'react';
import { formatInr, relativeTime } from '@workshop/shared';
import { endpoints, type DraftRow } from '@/lib/api';
import { useAsync, useNotify, usePolling } from '@/components/common';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { InlineLoading } from '@/components/ui/inline-loading';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Modal, ModalBody, ModalContent, ModalFooter, ModalHeader, ModalTitle } from '@/components/ui/modal';
import { Notification } from '@/components/ui/notification';
import { Tag } from '@/components/ui/tag';
import { TextArea } from '@/components/ui/text-area';
import { cn } from '@/lib/utils';
import { Camera, Receipt, Wrench } from 'lucide-react';

export type DraftBucket = 'inspectionRequired' | 'servicesRequired' | 'partsRequired' | 'customerApprovalRequired';

const BUCKET_COPY: Record<DraftBucket, { label: string; who: string }> = {
  inspectionRequired: { label: 'Inspection required', who: 'Technician' },
  servicesRequired: { label: 'Services required', who: 'Floor Manager prices' },
  partsRequired: { label: 'Parts required', who: 'Parts Manager quotes' },
  customerApprovalRequired: { label: 'Customer approval required', who: 'SC sends to customer' },
};

const BUCKETS: DraftBucket[] = [
  'inspectionRequired',
  'servicesRequired',
  'partsRequired',
  'customerApprovalRequired',
];

export function DraftPipeline({
  role,
  onOpenJob,
  onOpenCustomer,
}: {
  role: string;
  onOpenJob: (jobId: string) => void;
  onOpenCustomer?: (jobId: string) => void;
}) {
  const [bucket, setBucket] = useState<DraftBucket>(pickDefaultBucket(role));
  const pipeline = useAsync(() => endpoints.draftPipeline(), []);
  usePolling(pipeline.reload, 6000);
  const toast = useNotify();
  const [priceRow, setPriceRow] = useState<DraftRow | null>(null);
  const [busy, setBusy] = useState(false);

  async function act(fn: () => Promise<unknown>, label: string) {
    setBusy(true);
    try {
      await fn();
      pipeline.reload();
      toast(label, 'success');
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  }

  /**
   * Approving or rejecting is a decision, so it happens here instead of sending
   * the consultant into the job to hunt for a button. Parts and priced services
   * take different endpoints because they are different records.
   */
  async function decide(row: DraftRow, approved: boolean) {
    if (row.kind === 'SERVICE') {
      await act(
        () => endpoints.decideAdditionalWork(row.id, { approved }),
        approved ? 'Service approved' : 'Service rejected',
      );
      return;
    }
    await act(
      () => endpoints.approveSpare(row.id, { approved, channel: 'WHATSAPP' }),
      approved ? 'Part approved' : 'Part rejected',
    );
  }

  if (pipeline.loading && !pipeline.data) {
    return <InlineLoading status="active" description="Loading draft pipeline" />;
  }
  if (pipeline.error) {
    return (
      <Notification variant="error" title="Could not load the draft pipeline">
        {pipeline.error}
      </Notification>
    );
  }

  const counts = {
    inspectionRequired: pipeline.data?.inspectionRequired.length ?? 0,
    servicesRequired: pipeline.data?.servicesRequired.length ?? 0,
    partsRequired: pipeline.data?.partsRequired.length ?? 0,
    customerApprovalRequired: pipeline.data?.customerApprovalRequired.length ?? 0,
  };
  const rows = pipeline.data?.[bucket] ?? [];

  return (
    <div className="space-y-carbon-04">
      <div className="flex flex-wrap gap-carbon-02">
        {BUCKETS.map((key) => (
          <button
            key={key}
            type="button"
            onClick={() => setBucket(key)}
            className={cn(
              'flex items-center gap-carbon-02 border px-carbon-03 py-carbon-02 text-xs font-medium transition-colors',
              'focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
              bucket === key
                ? 'border-carbon-blue-60 bg-carbon-blue-10 text-carbon-blue-70'
                : 'border-border text-carbon-gray-70 hover:border-carbon-gray-50',
            )}
          >
            {BUCKET_COPY[key].label}
            <span className="tnum text-[10px] opacity-70">{counts[key]}</span>
          </button>
        ))}
      </div>

      <p className="caption-01 text-carbon-gray-60">
        {BUCKET_COPY[bucket].label} — {BUCKET_COPY[bucket].who}
      </p>

      {rows.length === 0 ? (
        <Notification variant="info">Nothing waiting in this step.</Notification>
      ) : (
        <div className="space-y-carbon-03">
          {rows.map((row) => (
            <Card key={`${bucket}-${row.id}`}>
              <CardContent className="pt-carbon-04">
                <div className="flex flex-wrap items-center gap-carbon-03">
                  <span className="font-mono text-xs font-semibold">{row.registrationNo}</span>
                  <span className="text-[11px] text-carbon-gray-60">{row.model}</span>
                  {row.photoCount > 0 ? (
                    <Tag size="sm" variant="teal">
                      <Camera className="mr-1 h-3 w-3" />
                      {row.photoCount}
                    </Tag>
                  ) : null}
                  {row.amountPaise > 0 ? (
                    <Tag size="sm" variant="gray">
                      <Receipt className="mr-1 h-3 w-3" />
                      {formatInr(row.amountPaise)}
                    </Tag>
                  ) : null}
                  <span className="ml-auto caption-01 text-carbon-gray-50">
                    {relativeTime(row.raisedAt, new Date().toISOString())}
                  </span>
                </div>
                <div className="mt-carbon-02 text-sm font-medium">{row.description}</div>
                <div className="caption-01 text-carbon-gray-60">{row.detail}</div>
                {row.kind === 'PART' ? (
                  <div className="mt-carbon-02 flex flex-wrap gap-1">
                    {row.partNumber ? (
                      <Tag size="sm" variant="gray">
                        {row.partNumber}
                      </Tag>
                    ) : (
                      <Tag size="sm" variant="yellow">
                        No SAP part matched
                      </Tag>
                    )}
                    {row.quoted && row.amountPaise > 0 ? (
                      <Tag size="sm" variant="blue">
                        {formatInr(row.amountPaise)}
                      </Tag>
                    ) : null}
                    {row.stockQty !== null && row.stockQty !== undefined ? (
                      <Tag size="sm" variant={row.stockQty > 0 ? 'green' : 'red'}>
                        {row.stockQty > 0 ? `${row.stockQty} in stock` : 'Out of stock'}
                      </Tag>
                    ) : null}
                    {row.binLocation ? (
                      <Tag size="sm" variant="teal">
                        Bin {row.binLocation}
                      </Tag>
                    ) : null}
                  </div>
                ) : null}
                <div className="mt-carbon-03 flex flex-wrap gap-carbon-02">
                  <Button size="sm" variant="ghost" onClick={() => onOpenJob(row.jobId)}>
                    Open job
                  </Button>
                  {bucket === 'servicesRequired' ? (
                    <Button size="sm" disabled={busy} onClick={() => setPriceRow(row)}>
                      <Wrench className="mr-2 h-3.5 w-3.5" />
                      Set labour and price
                    </Button>
                  ) : null}
                  {bucket === 'partsRequired' ? (
                    <Button
                      size="sm"
                      disabled={busy}
                      onClick={() => act(() => endpoints.quoteSpare(row.id), 'Price, stock and bin pulled from SAP')}
                    >
                      Quote from SAP
                    </Button>
                  ) : null}
                  {bucket === 'customerApprovalRequired' ? (
                    <>
                      <Button size="sm" disabled={busy} onClick={() => decide(row, true)}>
                        Approve
                      </Button>
                      <Button size="sm" variant="danger-tertiary" disabled={busy} onClick={() => decide(row, false)}>
                        Reject
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={busy || !onOpenCustomer}
                        onClick={() => onOpenCustomer?.(row.jobId)}
                      >
                        Send to customer
                      </Button>
                    </>
                  ) : null}
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {priceRow ? (
        <PriceServiceModal
          row={priceRow}
          onClose={() => setPriceRow(null)}
          onSaved={() => {
            setPriceRow(null);
            pipeline.reload();
          }}
        />
      ) : null}
    </div>
  );
}

function pickDefaultBucket(role: string): DraftBucket {
  if (role === 'TECHNICIAN') return 'inspectionRequired';
  if (role === 'FLOOR_MANAGER') return 'servicesRequired';
  if (role === 'PARTS_MANAGER') return 'partsRequired';
  return 'customerApprovalRequired';
}

function PriceServiceModal({
  row,
  onClose,
  onSaved,
}: {
  row: DraftRow;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [description, setDescription] = useState(row.description);
  const [minutes, setMinutes] = useState(String(row.minutes || 30));
  const [rupees, setRupees] = useState(String(Math.round(row.amountPaise / 100) || 0));
  const [busy, setBusy] = useState(false);
  const toast = useNotify();

  async function submit() {
    setBusy(true);
    try {
      await endpoints.priceAdditionalWork(row.id, {
        description,
        labourMinutes: Number(minutes) || 0,
        estimatedCostPaise: Math.round((Number(rupees) || 0) * 100),
      });
      toast('Priced and sent for customer approval', 'success');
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
          <ModalTitle>Price the recommended service</ModalTitle>
        </ModalHeader>
        <ModalBody className="space-y-carbon-04">
          <div className="bg-carbon-gray-10 p-carbon-03 font-mono text-xs">
            {row.jobCardNo} · {row.registrationNo}
          </div>
          <p className="text-xs text-carbon-gray-60">
            The technician only described the fault. Set the labour time and the price the customer will see.
          </p>
          <div>
            <Label htmlFor="price-desc" className="label-01 mb-carbon-02 block font-semibold text-carbon-gray-70">
              Service description
            </Label>
            <TextArea id="price-desc" value={description} onChange={(e) => setDescription(e.target.value)} rows={2} />
          </div>
          <div className="grid grid-cols-2 gap-carbon-04">
            <div>
              <Label htmlFor="price-min" className="label-01 mb-carbon-02 block font-semibold text-carbon-gray-70">
                Labour minutes
              </Label>
              <Input id="price-min" inputMode="numeric" value={minutes} onChange={(e) => setMinutes(e.target.value)} />
            </div>
            <div>
              <Label htmlFor="price-amt" className="label-01 mb-carbon-02 block font-semibold text-carbon-gray-70">
                Price (₹)
              </Label>
              <Input id="price-amt" inputMode="numeric" value={rupees} onChange={(e) => setRupees(e.target.value)} />
            </div>
          </div>
        </ModalBody>
        <ModalFooter>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={busy || !description.trim()} onClick={submit}>
            Send for approval
          </Button>
        </ModalFooter>
      </ModalContent>
    </Modal>
  );
}
