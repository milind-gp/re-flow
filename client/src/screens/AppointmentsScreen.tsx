/** Appointments & capacity-led slot planning (AUD-1). */
import { CUSTOMER_CATEGORY_LABELS, formatDateTime, jobTypeLabel, localDateKey, type SessionUser } from '@workshop/shared';
import { endpoints } from '@/lib/api';
import { useAsync } from '@/components/common';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { InlineLoading } from '@/components/ui/inline-loading';
import { Notification } from '@/components/ui/notification';
import { Tag } from '@/components/ui/tag';

export function AppointmentsScreen({
  session,
  onOpenJob,
}: {
  session: SessionUser;
  onOpenJob: (id: string) => void;
}) {
  const state = useAsync(() => endpoints.appointments(), [session.centreId]);
  const board = useAsync(() => endpoints.board(), [session.centreId]);

  const appts = state.data?.appointments ?? [];
  const capacity = state.data?.capacity;
  const today = localDateKey(new Date());
  const todayAppts = appts.filter((a) => localDateKey(new Date(a.scheduledAt)) === today);
  const upcoming = appts.filter((a) => localDateKey(new Date(a.scheduledAt)) > today);

  const resolved = (capacity?.arrived ?? 0) + (capacity?.noShow ?? 0);
  const noShowRate = resolved > 0 ? Math.round(((capacity?.noShow ?? 0) / resolved) * 100) : 0;
  const utilisation =
    capacity && capacity.capacity > 0 ? Math.min(100, Math.round((capacity.booked / capacity.capacity) * 100)) : 0;

  if (state.loading && !state.data) return <InlineLoading status="active" description="Loading appointments" />;
  if (state.error) {
    return (
      <Notification variant="error" title="Could not load appointments">
        {state.error}
      </Notification>
    );
  }

  return (
    <div className="space-y-carbon-05">
      <header className="flex flex-wrap items-start gap-carbon-03">
        <div>
          <h1 className="heading-04 font-semibold">Appointments &amp; capacity</h1>
          <p className="helper-text-01 text-carbon-gray-60">
            Slots are sized from bays, technicians and the walk-in allowance instead of team judgement.
          </p>
        </div>
        <Tag variant="blue" className="ml-auto">
          {session.centreName}
        </Tag>
      </header>

      <div className="grid grid-cols-2 gap-carbon-03 lg:grid-cols-4">
        <Metric label="Slots open today" value={capacity?.capacity ?? '—'} hint={`${capacity?.booked ?? 0} booked`} />
        <Metric label="Arrived" value={capacity?.arrived ?? 0} hint={`${capacity?.noShow ?? 0} no-show`} />
        <Metric label="Walk-in allowance" value={capacity?.walkInAllowance ?? '—'} hint="Kept free for arrivals" />
        <Metric label="No-show rate" value={`${noShowRate}%`} hint={`${resolved} resolved bookings`} />
      </div>

      <Card>
        <CardHeader className="flex-row items-center gap-carbon-03">
          <CardTitle>Slot capacity</CardTitle>
          <span className="ml-auto font-mono text-xs text-carbon-gray-70">
            {capacity?.booked ?? 0}/{capacity?.capacity ?? 0}
          </span>
        </CardHeader>
        <CardContent>
          <div className="h-1.5 w-full bg-carbon-gray-20">
            <div className="h-full bg-carbon-blue-60 transition-[width] duration-moderate-02" style={{ width: `${utilisation}%` }} />
          </div>
          <div className="mt-carbon-02 flex justify-between caption-01 text-carbon-gray-60">
            <span>{utilisation}% of appointment slots booked</span>
            <span>{Math.max(0, (capacity?.capacity ?? 0) - (capacity?.booked ?? 0))} slot(s) available</span>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex-row items-center gap-carbon-03 border-b border-border">
          <CardTitle>Today</CardTitle>
          <span className="ml-auto caption-01 text-carbon-gray-60">{todayAppts.length} booking(s)</span>
        </CardHeader>
        {todayAppts.length === 0 ? (
          <CardContent className="text-sm text-carbon-gray-60">No appointments scheduled today.</CardContent>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border bg-carbon-gray-10 text-left">
                  {['Time', 'Customer', 'Vehicle', 'Service', 'Source', 'Reminders', 'Status', ''].map((h) => (
                    <th
                      key={h}
                      className="whitespace-nowrap px-carbon-04 py-carbon-03 text-[10px] font-semibold uppercase tracking-wide text-carbon-gray-60"
                    >
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {todayAppts.map((appt) => {
                  const linked = (board.data?.jobs ?? []).find(
                    (j: any) => j.registrationNo === appt.registrationNo && j.fastTrack,
                  );
                  return (
                    <tr key={appt.id} className="border-b border-border last:border-0 hover:bg-carbon-gray-10">
                      <td className="px-carbon-04 py-carbon-03 font-mono text-xs tnum">
                        {new Date(appt.scheduledAt).toLocaleTimeString('en-IN', {
                          hour: '2-digit',
                          minute: '2-digit',
                          hour12: false,
                        })}
                      </td>
                      <td className="px-carbon-04 py-carbon-03">
                        <div>{appt.customerName}</div>
                        <div className="font-mono text-[11px] text-carbon-gray-60">{appt.phone}</div>
                      </td>
                      <td className="px-carbon-04 py-carbon-03">
                        <div className="font-mono text-xs">{appt.registrationNo}</div>
                        <div className="text-[11px] text-carbon-gray-60">{appt.model}</div>
                      </td>
                      <td className="px-carbon-04 py-carbon-03 text-xs">
                        {CUSTOMER_CATEGORY_LABELS[appt.serviceCategory]}
                      </td>
                      <td className="px-carbon-04 py-carbon-03">
                        <Tag variant={appt.source === 'RE_APP' ? 'teal' : 'gray'} size="sm">
                          {appt.source === 'RE_APP' ? 'RE app' : 'CRM'}
                        </Tag>
                      </td>
                      <td className="px-carbon-04 py-carbon-03">
                        <div className="flex gap-1">
                          {['D5', 'D3', 'D1'].map((d) => (
                            <Tag
                              key={d}
                              size="sm"
                              variant={appt.remindersSent.includes(d as never) ? 'green' : 'gray'}
                            >
                              {d}
                            </Tag>
                          ))}
                        </div>
                      </td>
                      <td className="px-carbon-04 py-carbon-03">
                        <Tag
                          size="sm"
                          variant={
                            appt.status === 'ARRIVED'
                              ? 'green'
                              : appt.status === 'NO_SHOW'
                                ? 'red'
                                : appt.status === 'CONFIRMED'
                                  ? 'blue'
                                  : 'gray'
                          }
                        >
                          {appt.status.replace('_', ' ')}
                        </Tag>
                      </td>
                      <td className="px-carbon-04 py-carbon-03 text-right">
                        {linked ? (
                          <Button size="sm" variant="ghost" onClick={() => onOpenJob(linked.id)}>
                            Open job
                          </Button>
                        ) : (
                          <span className="caption-01 text-carbon-gray-50">
                            {appt.status === 'ARRIVED' ? 'Inward pending' : '—'}
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {upcoming.length > 0 ? (
        <Card>
          <CardHeader className="flex-row items-center gap-carbon-03 border-b border-border">
            <CardTitle>Upcoming</CardTitle>
            <span className="ml-auto caption-01 text-carbon-gray-60">{upcoming.length} booking(s)</span>
          </CardHeader>
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border bg-carbon-gray-10 text-left">
                {['Scheduled', 'Customer', 'Vehicle', 'Type', 'Status'].map((h) => (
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
              {upcoming.map((appt) => (
                <tr key={appt.id} className="border-b border-border last:border-0 hover:bg-carbon-gray-10">
                  <td className="px-carbon-04 py-carbon-03 tnum text-xs">{formatDateTime(appt.scheduledAt)}</td>
                  <td className="px-carbon-04 py-carbon-03">{appt.customerName}</td>
                  <td className="px-carbon-04 py-carbon-03">
                    <span className="font-mono text-xs">{appt.registrationNo}</span>
                    <span className="text-carbon-gray-60"> · {appt.model}</span>
                  </td>
                  <td className="px-carbon-04 py-carbon-03 text-xs">{jobTypeLabel(appt.jobType)}</td>
                  <td className="px-carbon-04 py-carbon-03">
                    <Tag size="sm">{appt.status}</Tag>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      ) : null}
    </div>
  );
}

function Metric({ label, value, hint }: { label: string; value: string | number; hint: string }) {  return (
    <div className="border-l-2 border-carbon-blue-60 bg-carbon-gray-10 px-carbon-04 py-carbon-03">
      <div className="label-01 font-semibold uppercase tracking-wide text-carbon-gray-60">{label}</div>
      <div className="text-2xl font-semibold leading-tight tnum">{value}</div>
      <div className="helper-text-01 text-carbon-gray-60">{hint}</div>
    </div>
  );
}
