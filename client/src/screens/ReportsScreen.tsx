/** Reports (BUILD_SPEC §18) — provisional formulas, CSV export, Carbon charts. */
import { useMemo, useState } from 'react';
import type { SessionUser } from '@workshop/shared';
import { getCurrentUserId, endpoints } from '@/lib/api';
import { useAsync } from '@/components/common';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { InlineLoading } from '@/components/ui/inline-loading';
import { Notification } from '@/components/ui/notification';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Tag } from '@/components/ui/tag';
import { CarbonBarChart } from '@/components/ui/charts/bar-chart';
import { Download } from 'lucide-react';

const CHARTABLE = new Set(['daily-revenue', 'technician-productivity', 'bay-utilisation', 'stage-distribution', 'tat']);

export function ReportsScreen({ session }: { session: SessionUser }) {
  const state = useAsync(() => endpoints.reports(), [session.centreId]);
  const [active, setActive] = useState<string | null>(null);

  if (state.loading && !state.data) return <InlineLoading status="active" description="Loading reports" />;
  if (state.error) {
    return (
      <Notification variant="error" title="Could not load reports">
        {state.error}
      </Notification>
    );
  }

  const reports = state.data ?? [];
  const selected = active ? (reports.find((r) => r.key === active) ?? reports[0]) : reports[0];

  function download(key: string) {
    const userId = getCurrentUserId();
    fetch(`/api/reports/${key}.csv`, { headers: userId ? { 'X-User-Id': userId } : {} })
      .then((res) => res.blob())
      .then((blob) => {
        const url = URL.createObjectURL(blob);
        const anchor = document.createElement('a');
        anchor.href = url;
        anchor.download = `${key}.csv`;
        anchor.click();
        URL.revokeObjectURL(url);
      });
  }

  return (
    <div className="space-y-carbon-05">
      <header className="flex flex-wrap items-start gap-carbon-03">
        <div>
          <h1 className="heading-04 font-semibold">Reports</h1>
          <p className="helper-text-01 text-carbon-gray-60">
            {session.centreName} · formulas are proposed for review and labelled provisional until signed off
          </p>
        </div>
        <Tag variant="yellow" className="ml-auto">
          Provisional
        </Tag>
      </header>

      <Tabs value={selected?.key ?? ''} onValueChange={setActive}>
        <TabsList className="h-auto flex-wrap">
          {reports.map((r) => (
            <TabsTrigger key={r.key} value={r.key} className="text-xs">
              {r.title}
              {r.provisional ? <span className="ml-1 text-carbon-yellow-60">*</span> : null}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>

      {!selected ? (
        <Notification variant="info">No reports available for this centre.</Notification>
      ) : (
        <>
          <Card>
            <CardHeader className="flex-row items-center gap-carbon-03 border-b border-border">
              <CardTitle>{selected.title}</CardTitle>
              <div className="ml-auto flex items-center gap-carbon-03">
                {selected.provisional ? (
                  <Tag variant="yellow" size="sm">
                    Provisional formula
                  </Tag>
                ) : null}
                <Button size="sm" variant="ghost" onClick={() => download(selected.key)}>
                  <Download className="mr-2 h-3.5 w-3.5" />
                  Export CSV
                </Button>
              </div>
            </CardHeader>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-border bg-carbon-gray-10 text-left">
                    {selected.columns.map((col, i) => (
                      <th
                        key={col}
                        className={`px-carbon-04 py-carbon-03 text-[10px] font-semibold uppercase tracking-wide text-carbon-gray-60 ${
                          i > 0 ? 'text-right' : ''
                        }`}
                      >
                        {col}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {selected.rows.map((row, i) => (
                    <tr key={i} className="border-b border-border last:border-0 hover:bg-carbon-gray-10">
                      <td className="px-carbon-04 py-carbon-03">{row.label}</td>
                      {row.values.map((value, j) => (
                        <td key={j} className="px-carbon-04 py-carbon-03 text-right tnum">
                          {value === null ? <span className="text-carbon-gray-40">—</span> : String(value)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {selected.footnote ? (
              <CardContent className="border-t border-border pt-carbon-04">
                <p className="caption-01 text-carbon-gray-60">{selected.footnote}</p>
              </CardContent>
            ) : null}
            {selected.rows.length === 0 ? (
              <CardContent className="text-sm text-carbon-gray-60">No data for this report yet.</CardContent>
            ) : null}
          </Card>

          <ReportChart report={selected} />
        </>
      )}

      <Notification variant="info" title="About these numbers">
        Every report except live status is marked provisional. Formulas, billable-hour sources and cancellation
        treatment must be agreed before these are used for management decisions. Revenue figures come from MSD invoices
        and payment records.
      </Notification>
    </div>
  );
}

function ReportChart({ report }: { report: NonNullable<Awaited<ReturnType<typeof endpoints.reports>>>[number] }) {
  const data = useMemo(() => {
    if (!CHARTABLE.has(report.key)) return [];
    return report.rows
      .filter((row) => row.values.some((v) => typeof v === 'number'))
      .slice(0, 12)
      .map((row) => {
        const entry: Record<string, unknown> = { label: shorten(row.label) };
        report.columns.slice(1).forEach((col, i) => {
          const value = row.values[i];
          if (typeof value === 'number') entry[col] = value;
        });
        return entry;
      });
  }, [report]);

  const yKeys = useMemo(() => report.columns.slice(1).filter((_, i) => report.rows.some((r) => typeof r.values[i] === 'number')), [report]);

  if (data.length === 0 || yKeys.length === 0) return null;

  return (
    <Card>
      <CardHeader className="border-b border-border">
        <CardTitle>Visual comparison</CardTitle>
        <p className="caption-01 text-carbon-gray-60">
          Same values as the table, shown against each other. Charts are indicative only while formulas are provisional.
        </p>
      </CardHeader>
      <CardContent className="pt-carbon-05">
        <CarbonBarChart data={data} xKey="label" yKeys={yKeys} height={280} variant="grouped" />
      </CardContent>
    </Card>
  );
}

function shorten(label: string): string {
  return label.length > 22 ? `${label.slice(0, 20)}…` : label;
}
