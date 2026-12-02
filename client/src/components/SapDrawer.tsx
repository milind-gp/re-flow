/** SAP MM/WM Inventory Mirror (AUDIT_ADDENDUM §2.3, AUD-5). */
import { useMemo, useState } from 'react';
import { formatDateTime, formatInr } from '@workshop/shared';
import { endpoints } from '@/lib/api';
import { useAsync } from '@/components/common';
import { Button } from '@/components/ui/button';
import { InlineLoading } from '@/components/ui/inline-loading';
import { Input } from '@/components/ui/input';
import { Notification } from '@/components/ui/notification';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Tag } from '@/components/ui/tag';
import {
  Tearsheet,
  TearsheetBody,
  TearsheetContent,
  TearsheetFooter,
  TearsheetHeader,
  TearsheetTitle,
} from '@/components/ui/tearsheet';
import { RefreshCw, Search } from 'lucide-react';

type TabId = 'parts' | 'movements' | 'po';

export function SapDrawer({ onClose }: { onClose: () => void }) {
  const [tab, setTab] = useState<TabId>('parts');
  const [query, setQuery] = useState('');
  const state = useAsync(() => endpoints.sap(), []);
  const data = state.data;

  const parts = useMemo(() => {
    if (!data) return [];
    const q = query.trim().toLowerCase();
    if (!q) return data.parts;
    return data.parts.filter(
      (p) => p.partNumber.toLowerCase().includes(q) || p.description.toLowerCase().includes(q),
    );
  }, [data, query]);

  const belowMin = data?.parts.filter((p) => p.stockQty <= p.minStockLevel) ?? [];
  const totalValue = data?.parts.reduce((sum, p) => sum + p.stockQty * p.unitPricePaise, 0) ?? 0;

  return (
    <Tearsheet open onOpenChange={(open) => !open && onClose()}>
      <TearsheetContent size="full">
        <TearsheetHeader>
          <div>
            <TearsheetTitle>SAP MM/WM Inventory Mirror</TearsheetTitle>
            <p className="mt-1 text-xs text-carbon-gray-60">
              Material master, bin locations, goods movements and automatic purchase orders
            </p>
          </div>
          <Button size="sm" variant="ghost" className="ml-auto" onClick={state.reload} disabled={state.loading}>
            <RefreshCw className="mr-2 h-3.5 w-3.5" />
            Refresh
          </Button>
        </TearsheetHeader>

        <TearsheetBody>
          <div className="mb-carbon-04 flex flex-wrap items-center gap-carbon-03">
            <Tag variant="yellow">Simulated</Tag>
            <span className="text-xs text-carbon-gray-60">
              Bin locations live in the system, not in a spreadsheet. Returns reverse stock <em>and</em> credit the MSD job
              card.
            </span>
          </div>

          {data ? (
            <div className="mb-carbon-05 grid grid-cols-2 gap-carbon-03 lg:grid-cols-4">
              <Metric label="Materials" value={data.parts.length} />
              <Metric label="At or below min" value={belowMin.length} warn={belowMin.length > 0} />
              <Metric label="Auto POs" value={data.purchaseOrders.length} />
              <Metric label="Stock value" value={formatInr(totalValue)} />
            </div>
          ) : null}

          <Tabs value={tab} onValueChange={(v) => setTab(v as TabId)}>
            <TabsList>
              <TabsTrigger value="parts">Material &amp; bin master ({parts.length})</TabsTrigger>
              <TabsTrigger value="movements">Goods movements ({data?.movements.length ?? 0})</TabsTrigger>
              <TabsTrigger value="po">Purchase orders ({data?.purchaseOrders.length ?? 0})</TabsTrigger>
            </TabsList>

            <TabsContent value="parts" className="mt-carbon-04 space-y-carbon-03">
              <div className="relative max-w-sm">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-carbon-gray-50" />
                <Input
                  className="pl-9"
                  placeholder="Search part number or description"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
              </div>
              <div className="overflow-x-auto border border-border">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-border bg-carbon-gray-10 text-left">
                      {['Part', 'Description', 'Bin', 'Stock', 'Min', 'Price', 'Supplier'].map((h, i) => (
                        <th
                          key={h}
                          className={`whitespace-nowrap px-carbon-04 py-carbon-03 text-[10px] font-semibold uppercase tracking-wide text-carbon-gray-60 ${
                            i > 2 && i < 6 ? 'text-right' : ''
                          }`}
                        >
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {parts.map((p) => {
                      const low = p.stockQty <= p.minStockLevel;
                      return (
                        <tr key={p.partNumber} className="border-b border-border last:border-0 hover:bg-carbon-gray-10">
                          <td className="px-carbon-04 py-carbon-03 font-mono text-[11px]">{p.partNumber}</td>
                          <td className="px-carbon-04 py-carbon-03 text-[11px]">{p.description}</td>
                          <td className="px-carbon-04 py-carbon-03">
                            <span className="bg-carbon-gray-20 px-1.5 py-0.5 font-mono text-[10px]">
                              {p.zoneCode}/{p.rackCode}/{p.binCode}
                            </span>
                          </td>
                          <td
                            className={`px-carbon-04 py-carbon-03 text-right tnum ${
                              low ? 'font-semibold text-carbon-yellow-70' : ''
                            }`}
                          >
                            {p.stockQty}
                          </td>
                          <td className="px-carbon-04 py-carbon-03 text-right tnum text-carbon-gray-60">{p.minStockLevel}</td>
                          <td className="px-carbon-04 py-carbon-03 text-right tnum">{formatInr(p.unitPricePaise)}</td>
                          <td className="px-carbon-04 py-carbon-03 text-[10px] text-carbon-gray-60">{p.supplier}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </TabsContent>

            <TabsContent value="movements" className="mt-carbon-04">
              {data && data.movements.length > 0 ? (
                <div className="overflow-x-auto border border-border">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-border bg-carbon-gray-10 text-left">
                        {['Document', 'Type', 'Part', 'Qty', 'Job card', 'Actor', 'At'].map((h, i) => (
                          <th
                            key={h}
                            className={`whitespace-nowrap px-carbon-04 py-carbon-03 text-[10px] font-semibold uppercase tracking-wide text-carbon-gray-60 ${
                              i === 3 ? 'text-right' : ''
                            }`}
                          >
                            {h}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {data.movements.map((m) => (
                        <tr key={m.documentNo + m.at} className="border-b border-border last:border-0 hover:bg-carbon-gray-10">
                          <td className="px-carbon-04 py-carbon-03 font-mono text-[11px]">{m.documentNo}</td>
                          <td className="px-carbon-04 py-carbon-03">
                            <Tag size="sm" variant={m.type === '261' ? 'teal' : 'yellow'}>
                              {m.type === '261' ? '261 · Issue' : '262 · Return'}
                            </Tag>
                          </td>
                          <td className="px-carbon-04 py-carbon-03 font-mono text-[11px]">{m.partNumber}</td>
                          <td className="px-carbon-04 py-carbon-03 text-right tnum">{m.quantity}</td>
                          <td className="px-carbon-04 py-carbon-03 font-mono text-[11px] text-carbon-gray-60">
                            {m.jobCardNo || '—'}
                          </td>
                          <td className="px-carbon-04 py-carbon-03 text-[11px] text-carbon-gray-60">{m.actorLabel}</td>
                          <td className="whitespace-nowrap px-carbon-04 py-carbon-03 text-[11px] tnum text-carbon-gray-60">
                            {formatDateTime(m.at)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <Notification variant="info">
                  No goods movements yet. Issue a part from the Parts Manager screen.
                </Notification>
              )}
            </TabsContent>

            <TabsContent value="po" className="mt-carbon-04">
              {data && data.purchaseOrders.length > 0 ? (
                <div className="overflow-x-auto border border-border">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-border bg-carbon-gray-10 text-left">
                        {['PO', 'Part', 'Qty', 'Vendor', 'Status', 'Expected'].map((h, i) => (
                          <th
                            key={h}
                            className={`whitespace-nowrap px-carbon-04 py-carbon-03 text-[10px] font-semibold uppercase tracking-wide text-carbon-gray-60 ${
                              i === 2 ? 'text-right' : ''
                            }`}
                          >
                            {h}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {data.purchaseOrders.map((po) => (
                        <tr key={po.poNumber} className="border-b border-border last:border-0 hover:bg-carbon-gray-10">
                          <td className="px-carbon-04 py-carbon-03 font-mono text-[11px]">{po.poNumber}</td>
                          <td className="px-carbon-04 py-carbon-03">
                            <div className="font-mono text-[11px]">{po.partNumber}</div>
                            <div className="text-[10px] text-carbon-gray-60">{po.description}</div>
                          </td>
                          <td className="px-carbon-04 py-carbon-03 text-right tnum">{po.quantity}</td>
                          <td className="px-carbon-04 py-carbon-03 text-[11px] text-carbon-gray-60">{po.vendor}</td>
                          <td className="px-carbon-04 py-carbon-03">
                            <Tag size="sm" variant={po.status === 'AUTO_TRIGGERED' ? 'yellow' : 'green'}>
                              {po.status.replace('_', ' ')}
                            </Tag>
                          </td>
                          <td className="whitespace-nowrap px-carbon-04 py-carbon-03 text-[11px] tnum text-carbon-gray-60">
                            {formatDateTime(po.expectedDeliveryIso)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <Notification variant="info">
                  No purchase orders yet. Issue a part that is at or below its minimum stock level to trigger one
                  automatically.
                </Notification>
              )}
            </TabsContent>
          </Tabs>

          {state.loading && !data ? <InlineLoading status="active" description="Loading SAP data" /> : null}
        </TearsheetBody>

        <TearsheetFooter>
          <span className="caption-01 text-carbon-gray-60">
            Simulated SAP tables: sap_parts, sap_goods_movements, sap_purchase_orders
          </span>
        </TearsheetFooter>
      </TearsheetContent>
    </Tearsheet>
  );
}

function Metric({ label, value, warn }: { label: string; value: string | number; warn?: boolean }) {
  return (
    <div className={`border-l-2 bg-carbon-gray-10 px-carbon-04 py-carbon-03 ${warn ? 'border-carbon-yellow-40' : 'border-carbon-teal-60'}`}>
      <div className="label-01 font-semibold uppercase tracking-wide text-carbon-gray-60">{label}</div>
      <div className="text-xl font-semibold leading-tight tnum">{value}</div>
    </div>
  );
}
