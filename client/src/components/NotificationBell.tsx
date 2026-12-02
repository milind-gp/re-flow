/**
 * Notification inbox for every role: a bell with an unread count, a live push
 * toast when a new alert arrives for you, and a drawer that links back to the
 * job. Polling keeps the demo dependency-free while still feeling immediate.
 */
import { useEffect, useRef, useState } from 'react';
import { Bell, CheckCheck, ExternalLink } from 'lucide-react';
import { formatTime, relativeTime, type SessionUser } from '@workshop/shared';
import { endpoints } from '@/lib/api';
import { useNotify } from '@/components/common';
import { Button } from '@/components/ui/button';
import { Modal, ModalBody, ModalContent, ModalHeader, ModalTitle } from '@/components/ui/modal';
import { Tag } from '@/components/ui/tag';
import { cn } from '@/lib/utils';

export interface NotificationRow {
  id: string;
  jobId: string | null;
  recipientRole: string;
  recipientUserId: string | null;
  channel: string;
  templateKey: string;
  title: string;
  body: string;
  status: string;
  createdAt: string;
  acknowledgedAt?: string;
}

const POLL_MS = 4000;

export function NotificationBell({
  session,
  onOpenJob,
}: {
  session: SessionUser;
  onOpenJob: (jobId: string) => void;
}) {
  const [rows, setRows] = useState<NotificationRow[]>([]);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const toast = useNotify();
  // Only notifications newer than the last poll are spoken out loud, otherwise
  // the whole history would fire as toasts whenever the tab is opened.
  const floorRef = useRef<string | null>(null);
  const seenRef = useRef<Set<string>>(new Set());

  async function load(announce: boolean) {
    try {
      const next = await endpoints.notifications();
      const list = next as NotificationRow[];
      if (announce && floorRef.current !== null) {
        const fresh = list.filter((n) => n.createdAt > (floorRef.current as string) && !seenRef.current.has(n.id));
        for (const n of fresh) {
          seenRef.current.add(n.id);
          toast(n.body, 'info', n.title);
        }
      }
      for (const n of list) seenRef.current.add(n.id);
      const newest = list.reduce((max, n) => (n.createdAt > max ? n.createdAt : max), floorRef.current ?? '');
      floorRef.current = newest || floorRef.current;
      setRows(list);
    } catch {
      /* the bell is not worth an error toast */
    }
  }

  useEffect(() => {
    // First load establishes the watermark without replaying old alerts.
    load(false);
    const id = setInterval(() => load(true), POLL_MS);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session.userId]);

  const unread = rows.filter((r) => r.status !== 'ACKED');

  async function acknowledge(id: string) {
    setBusy(true);
    try {
      await endpoints.ackNotification(id);
      await load(false);
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  }

  async function acknowledgeAll() {
    setBusy(true);
    try {
      await Promise.all(unread.map((r) => endpoints.ackNotification(r.id)));
      await load(false);
      toast('All alerts acknowledged', 'success');
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button
        type="button"
        aria-label={`Notifications${unread.length > 0 ? `, ${unread.length} unread` : ''}`}
        onClick={() => setOpen(true)}
        className={cn(
          'relative flex h-12 items-center gap-2 px-carbon-04 text-xs text-white transition-colors hover:bg-carbon-gray-80',
          'focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
        )}
      >
        <Bell className="h-4 w-4" />
        <span className="hidden xl:inline">Alerts</span>
        {unread.length > 0 ? (
          <span className="absolute right-2 top-2.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-carbon-red-60 px-1 text-[10px] font-bold text-white">
            {unread.length > 99 ? '99+' : unread.length}
          </span>
        ) : null}
      </button>

      <Modal open={open} onOpenChange={setOpen}>
        <ModalContent size="md">
          <ModalHeader className="flex-row items-center gap-carbon-03 border-b border-border">
            <ModalTitle>Alerts</ModalTitle>
            <span className="ml-auto caption-01 text-carbon-gray-60">{unread.length} unread</span>
          </ModalHeader>
          <ModalBody className="max-h-[60vh] space-y-carbon-03 overflow-y-auto">
            {rows.length === 0 ? (
              <p className="text-sm text-carbon-gray-60">
                Nothing yet. Alerts appear here the moment a job moves to you.
              </p>
            ) : (
              rows.map((row) => (
                <div
                  key={row.id}
                  className={cn(
                    'border border-border border-l-4 p-carbon-03',
                    row.status === 'ACKED' ? 'border-l-carbon-gray-30 opacity-60' : 'border-l-carbon-blue-60',
                  )}
                >
                  <div className="flex flex-wrap items-center gap-carbon-02">
                    <span className="text-sm font-semibold">{row.title}</span>
                    <Tag size="sm" variant={row.status === 'ACKED' ? 'gray' : 'yellow'}>
                      {row.status === 'ACKED' ? 'Read' : 'New'}
                    </Tag>
                    <span className="ml-auto caption-01 text-carbon-gray-60">
                      {relativeTime(row.createdAt, new Date().toISOString())} · {formatTime(row.createdAt)}
                    </span>
                  </div>
                  <p className="mt-carbon-02 text-sm text-carbon-gray-70">{row.body}</p>
                  <div className="mt-carbon-03 flex flex-wrap gap-carbon-02">
                    {row.jobId ? (
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => {
                          onOpenJob(row.jobId as string);
                          setOpen(false);
                        }}
                      >
                        <ExternalLink className="mr-2 h-3.5 w-3.5" />
                        Open job
                      </Button>
                    ) : null}
                    {row.status !== 'ACKED' ? (
                      <Button size="sm" variant="tertiary" disabled={busy} onClick={() => acknowledge(row.id)}>
                        Acknowledge
                      </Button>
                    ) : null}
                  </div>
                </div>
              ))
            )}
          </ModalBody>
          {unread.length > 0 ? (
            <div className="border-t border-border px-carbon-04 py-carbon-03">
              <Button size="sm" variant="ghost" disabled={busy} onClick={acknowledgeAll}>
                <CheckCheck className="mr-2 h-3.5 w-3.5" />
                Acknowledge all
              </Button>
            </div>
          ) : null}
        </ModalContent>
      </Modal>
    </>
  );
}
