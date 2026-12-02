/** Spare Parts Manager: quote from SAP, allocate bins, issue, atomic return (AUD-5). */
import { useState } from 'react';
import { formatInr, type SessionUser, type SpareItem } from '@workshop/shared';
import { endpoints } from '@/lib/api';
import { useAsync, useNotify, usePolling } from '@/components/common';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { InlineLoading } from '@/components/ui/inline-loading';
import { Modal, ModalBody, ModalContent, ModalFooter, ModalHeader, ModalTitle } from '@/components/ui/modal';
import { Notification } from '@/components/ui/notification';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Tag } from '@/components/ui/tag';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import { DraftPipeline } from '@/components/DraftPipeline';

export function PartsScreen({
  session,
  onOpenJob,
  onOpenCustomer,
}: {
  session: SessionUser;
  onOpenJob: (id: string) => void;
  onOpenCustomer?: (jobId: string) => void;
}) {
  const [tab, setTab] = useState('quote');
  const queue = useAsync(() => endpoints.spareQueue(), [session.centreId]);
  const sap = useAsync(() => endpoints.sap(), []);
  usePolling(queue.reload, 5000);
  const toast = useNotify();
  const [busy, setBusy] = useState(false);
  const [returnItem, setReturnItem] = useState<SpareItem | null>(null);

  const items = queue.data ?? [];
  const toQuote = items.filter((i) => i.state === 'STRUCTURED');
  const toIssue = items.filter((i) => i.state === 'APPROVED' || i.state === 'ISSUE_PENDING');
  const active = items.filter((i) => ['ISSUED', 'PICKED_UP', 'ALLOCATED', 'RETURN_PENDING'].includes(i.state));

  async function act(fn: () => Promise<unknown>, label: string) {
    setBusy(true);
    try {
      await fn();
      queue.reload();
      sap.reload();
      toast(label, 'success');
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  }

  if (queue.loading && !queue.data) return <InlineLoading status="active" description="Loading spare queue" />;
  if (queue.error) {
    return (
      <Notification variant="error" title="Could not load the spare queue">
        {queue.error}
      </Notification>
    );
  }

  const lowStock = (sap.data?.parts ?? []).filter((p) => p.stockQty <= p.minStockLevel);

  return (
    <div className="space-y-carbon-05">
      <header className="flex flex-wrap items-start gap-carbon-03">
        <div>
          <h1 className="heading-04 font-semibold">Spare parts</h1>
          <p className="helper-text-01 text-carbon-gray-60">
            Prices, stock and bin locations come from SAP. Issuing and returning reconcile the MSD job card in the same
            transaction.
          </p>
        </div>
        <Button
          size="sm"
          variant="ghost"
          className="ml-auto"
          onClick={() => {
            queue.reload();
            sap.reload();
          }}
        >
          <RefreshCw className="mr-2 h-3.5 w-3.5" />
          Refresh
        </Button>
      </header>

      <div className="grid grid-cols-2 gap-carbon-03 lg:grid-cols-4">
        <Metric label="To quote" value={toQuote.length} hint="Structured by the floor" />
        <Metric label="To issue" value={toIssue.length} hint="Approved by the customer" />
        <Metric label="Issued" value={active.length} hint="Awaiting pickup or return" />
        <Metric label="Low stock" value={lowStock.length} hint="At or below minimum" warn={lowStock.length > 0} />
      </div>

      {lowStock.length > 0 ? (
        <Notification variant="warning" title={`${lowStock.length} part(s) at or below minimum stock`}>
          <div className="mt-carbon-02 flex flex-wrap gap-carbon-02">
            {lowStock.slice(0, 8).map((p) => (
              <Tag key={p.partNumber} variant="yellow" size="sm">
                {p.partNumber} · {p.stockQty}/{p.minStockLevel}
              </Tag>
            ))}
          </div>
          <p className="mt-carbon-02 text-xs">
            Issuing one of these raises an automatic purchase order in SAP with a vendor ETA.
          </p>
        </Notification>
      ) : null}

      <Tabs value={tab} onValueChange={setTab}>
        <TabsList>
          <TabsTrigger value="quote">Quote ({toQuote.length})</TabsTrigger>
          <TabsTrigger value="issue">Allocate &amp; issue ({toIssue.length})</TabsTrigger>
          <TabsTrigger value="active">Issued &amp; returns ({active.length})</TabsTrigger>
          <TabsTrigger value="drafts">Stage drafts</TabsTrigger>
        </TabsList>

        <TabsContent value="quote" className="mt-carbon-04 space-y-carbon-03">
          {toQuote.length === 0 ? (
            <Notification variant="info">No structured requests are waiting for a quote.</Notification>
          ) : (
            toQuote.map((item) => {
              const part = sap.data?.parts.find((p) => p.partNumber === item.partNumber);
              return (
                <Card key={item.id}>
                  <CardContent className="pt-carbon-05">
                    <div className="flex flex-wrap items-center gap-carbon-03">
                      <Tag size="sm">{item.state}</Tag>
                      <span className="flex-1 text-sm font-medium">{item.description}</span>
                      <Tag size="sm">qty {item.quantity}</Tag>
                    </div>
                    <div className="mt-carbon-03 grid grid-cols-1 gap-carbon-03 sm:grid-cols-3">
                      <Field label="SAP part" value={item.partNumber ?? 'Not matched yet'} mono />
                      <Field
                        label="Price"
                        value={part ? formatInr(part.unitPricePaise) : '—'}
                      />
                      <Field
                        label="Bin (zone / rack / bin)"
                        value={part ? `${part.zoneCode}/${part.rackCode}/${part.binCode}` : '—'}
                        mono
                      />
                    </div>
                    <div className="mt-carbon-03 flex flex-wrap items-center gap-carbon-03">
                      {part ? (
                        <Tag size="sm" variant={part.stockQty >= item.quantity ? 'green' : 'red'}>
                          {part.stockQty >= item.quantity ? `${part.stockQty} in stock` : `Only ${part.stockQty} left`}
                        </Tag>
                      ) : null}
                      <Button
                        size="sm"
                        className="ml-auto"
                        disabled={busy || !item.partNumber}
                        onClick={() => act(() => endpoints.quoteSpare(item.id), 'Quoted from the SAP material master')}
                      >
                        Quote from SAP
                      </Button>
                    </div>
                    {!item.partNumber ? (
                      <span className="mt-carbon-02 block text-xs text-carbon-yellow-70">
                        No part number yet. Describe the part more specifically or structure it again with a part number.
                      </span>
                    ) : null}
                  </CardContent>
                </Card>
              );
            })
          )}
        </TabsContent>

        <TabsContent value="issue" className="mt-carbon-04 space-y-carbon-03">
          {toIssue.length === 0 ? (
            <Notification variant="info">No approved parts are waiting to be issued.</Notification>
          ) : (
            toIssue.map((item) => {
              const part = sap.data?.parts.find((p) => p.partNumber === item.partNumber);
              return (
                <Card key={item.id}>
                  <CardContent className="pt-carbon-05">
                    <div className="flex flex-wrap items-center gap-carbon-03">
                      <Tag variant="green" size="sm">
                        {item.state}
                      </Tag>
                      <span className="flex-1 text-sm font-medium">{item.description}</span>
                      <Tag size="sm">qty {item.quantity}</Tag>
                      {item.isBlocking ? (
                        <Tag variant="yellow" size="sm">
                          Blocking
                        </Tag>
                      ) : null}
                    </div>
                    <div className="mt-carbon-04 grid grid-cols-1 gap-carbon-03 sm:grid-cols-3">
                      <Field label="Part" value={item.partNumber ?? '—'} mono />
                      <Field label="Bin" value={item.binLocation ?? '—'} mono />
                      <div>
                        <div className="label-01 font-semibold uppercase tracking-wide text-carbon-gray-60">Stock</div>
                        <div className="flex items-center gap-carbon-02 text-sm">
                          {part ? (
                            <>
                              <span className="tnum">{part.stockQty} avail</span>
                              {part.stockQty <= part.minStockLevel ? (
                                <Tag variant="yellow" size="sm">
                                  at minimum
                                </Tag>
                              ) : null}
                            </>
                          ) : (
                            '—'
                          )}
                        </div>
                      </div>
                    </div>
                    <div className="mt-carbon-04 flex flex-wrap gap-carbon-03">
                      <Button
                        size="sm"
                        disabled={busy}
                        onClick={() =>
                          act(async () => {
                            const result = await endpoints.issueSpare(item.id);
                            if (result.autoPoRaised) {
                              toast('Stock fell to the minimum. SAP raised an automatic purchase order.', 'info');
                            }
                          }, 'Issued. SAP move 261 recorded and the part added to the MSD job card.')
                        }
                      >
                        Issue part
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => onOpenJob(item.jobId)}>
                        View job
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              );
            })
          )}
        </TabsContent>

        <TabsContent value="active" className="mt-carbon-04">
          {active.length === 0 ? (
            <Notification variant="info">No parts are currently issued.</Notification>
          ) : (
            <Card>
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-border bg-carbon-gray-10 text-left">
                    {['Part', 'Description', 'State', 'Bin', 'SAP doc', ''].map((h) => (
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
                  {active.map((item) => (
                    <tr key={item.id} className="border-b border-border last:border-0 hover:bg-carbon-gray-10">
                      <td className="px-carbon-04 py-carbon-03 font-mono text-[11px]">{item.partNumber}</td>
                      <td className="px-carbon-04 py-carbon-03 text-xs">{item.description}</td>
                      <td className="px-carbon-04 py-carbon-03">
                        <Tag size="sm" variant={item.state === 'RETURN_PENDING' ? 'yellow' : 'green'}>
                          {item.state.replace('_', ' ')}
                        </Tag>
                      </td>
                      <td className="px-carbon-04 py-carbon-03 font-mono text-[11px]">{item.binLocation ?? '—'}</td>
                      <td className="px-carbon-04 py-carbon-03 font-mono text-[11px]">{item.sapDocumentNo ?? '—'}</td>
                      <td className="px-carbon-04 py-carbon-03 text-right">
                        <Button size="sm" variant="ghost" onClick={() => setReturnItem(item)}>
                          Return
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
          )}
        </TabsContent>

        <TabsContent value="drafts" className="mt-carbon-04">
          <DraftPipeline role={session.role} onOpenJob={onOpenJob} onOpenCustomer={onOpenCustomer} />
        </TabsContent>
      </Tabs>

      {returnItem ? (
        <ReturnModal
          item={returnItem}
          onClose={() => setReturnItem(null)}
          onDone={() => {
            setReturnItem(null);
            queue.reload();
            sap.reload();
          }}
        />
      ) : null}
    </div>
  );
}

function ReturnModal({ item, onClose, onDone }: { item: SpareItem; onClose: () => void; onDone: () => void }) {
  const [reason, setReason] = useState('Unused return');
  const [replacement, setReplacement] = useState(false);
  const [partNumber, setPartNumber] = useState(item.partNumber ?? '');
  const [busy, setBusy] = useState(false);
  const toast = useNotify();

  async function submit() {
    setBusy(true);
    try {
      await endpoints.returnSpare(item.id, {
        reason,
        replacement,
        partNumber: replacement ? partNumber : undefined,
        description: replacement ? `${item.description} (replacement)` : undefined,
      });
      toast('Returned. SAP stock restored and the MSD job card credited.', 'success');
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
          <ModalTitle>Return part</ModalTitle>
        </ModalHeader>
        <ModalBody className="space-y-carbon-04">
          <div className="bg-carbon-gray-10 p-carbon-04">
            <div className="flex items-center gap-carbon-02">
              <strong className="text-sm">{item.description}</strong>
              <span className="ml-auto font-mono text-[11px] text-carbon-gray-60">{item.partNumber}</span>
            </div>
          </div>

          <div className="bg-carbon-blue-10 p-carbon-04 text-carbon-blue-70">
            <div className="flex items-center gap-carbon-02">
              <AlertTriangle className="h-4 w-4" />
              <strong className="text-xs">One action, three effects</strong>
            </div>
            <ul className="mt-carbon-02 list-disc pl-5 text-xs leading-relaxed">
              <li>SAP goods return 262 restores stock to the original bin</li>
              <li>The MSD job card line is voided, so the customer is never over-billed</li>
              <li>An audit entry records the reason, actor and documents</li>
            </ul>
          </div>

          <div>
            <Label htmlFor="return-reason" className="label-01 mb-carbon-02 block font-semibold text-carbon-gray-70">
              Reason
            </Label>
            <Select value={reason} onValueChange={setReason}>
              <SelectTrigger id="return-reason">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="Unused return">Unused — no longer required</SelectItem>
                <SelectItem value="Wrong part issued">Wrong part issued</SelectItem>
                <SelectItem value="Damaged part">Damaged on receipt</SelectItem>
                <SelectItem value="Customer declined after fitment check">
                  Customer declined after fitment check
                </SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="flex items-start gap-carbon-03">
            <Checkbox
              id="raise-replacement"
              checked={replacement}
              onCheckedChange={(v) => setReplacement(Boolean(v))}
              className="mt-0.5"
            />
            <Label htmlFor="raise-replacement" className="cursor-pointer">
              <span className="block text-sm font-medium">Raise a replacement item</span>
              <span className="block text-xs font-normal text-carbon-gray-60">
                A wrong part becomes a new structured request so work can continue.
              </span>
            </Label>
          </div>

          {replacement ? (
            <div>
              <Label htmlFor="replacement-part" className="label-01 mb-carbon-02 block font-semibold text-carbon-gray-70">
                Replacement part number
              </Label>
              <Input
                id="replacement-part"
                className="font-mono uppercase"
                value={partNumber}
                onChange={(e) => setPartNumber(e.target.value.toUpperCase())}
              />
            </div>
          ) : null}

          {item.pricePerUnitPaise ? (
            <div className="flex items-center justify-between border-t border-border pt-carbon-03 text-sm">
              <span className="text-carbon-gray-60">Amount removed from the invoice</span>
              <span className="font-semibold tnum">{formatInr(item.pricePerUnitPaise * item.quantity)}</span>
            </div>
          ) : null}
        </ModalBody>
        <ModalFooter>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={busy} onClick={submit}>
            Return part
          </Button>
        </ModalFooter>
      </ModalContent>
    </Modal>
  );
}

function Field({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div>
      <div className="label-01 font-semibold uppercase tracking-wide text-carbon-gray-60">{label}</div>
      <div className={mono ? 'font-mono text-[11px]' : 'text-sm'}>{value}</div>
    </div>
  );
}

function Metric({
  label,
  value,
  hint,
  warn,
}: {
  label: string;
  value: string | number;
  hint: string;
  warn?: boolean;
}) {
  return (
    <div
      className={`border-l-2 bg-carbon-gray-10 px-carbon-04 py-carbon-03 ${
        warn ? 'border-carbon-yellow-40' : 'border-carbon-teal-60'
      }`}
    >
      <div className="label-01 font-semibold uppercase tracking-wide text-carbon-gray-60">{label}</div>
      <div className="text-2xl font-semibold leading-tight tnum">{value}</div>
      <div className="helper-text-01 text-carbon-gray-60">{hint}</div>
    </div>
  );
}
