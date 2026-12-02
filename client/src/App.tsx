/** App shell: Carbon UI Shell header, dark side nav, simulator tearsheets. */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ROLE_LABELS, type SessionUser } from '@workshop/shared';
import {
  ChevronDown,
  ChevronRight,
  ClipboardList,
  CalendarDays,
  Gauge,
  LayoutGrid,
  LogOut,
  Package,
  QrCode,
  Settings,
  Shield,
  BarChart3,
  CheckCircle2,
  Droplets,
  Database,
  Smartphone,
  Wrench,
} from 'lucide-react';
import { cn } from './lib/utils';
import { getCurrentUserId, setCurrentUser, endpoints } from './lib/api';
import { navForRole, defaultScreen, type ScreenId } from './lib/navigation';
import { useAsync } from './components/common';
import { Toaster } from './components/ui/toaster';
import {
  HeaderGlobalAction,
  HeaderGlobalBar,
  HeaderMenuButton,
  HeaderName,
  UIShellHeader,
} from './components/ui/ui-shell-header';
import { SideNav, SideNavDivider, SideNavItems, SideNavLink } from './components/ui/side-nav';
import { InlineLoading } from './components/ui/inline-loading';
import { LoginScreen } from './screens/LoginScreen';
import { LiveBoardScreen } from './screens/LiveBoardScreen';
import { GateScreen } from './screens/GateScreen';
import { AppointmentsScreen } from './screens/AppointmentsScreen';
import { ScScreen } from './screens/ScScreen';
import { TechnicianScreen } from './screens/TechnicianScreen';
import { FloorScreen } from './screens/FloorScreen';
import { PartsScreen } from './screens/PartsScreen';
import { WashScreen } from './screens/WashScreen';
import { FqiScreen } from './screens/FqiScreen';
import { DeliveryScreen } from './screens/DeliveryScreen';
import { ManagerScreen } from './screens/ManagerScreen';
import { ReportsScreen } from './screens/ReportsScreen';
import { AdminScreen } from './screens/AdminScreen';
import { JobDrawer } from './components/JobDrawer';
import { AttendanceControl } from './components/AttendanceControl';
import { ShopClock } from './components/ShopClock';
import { NotificationBell } from './components/NotificationBell';
import { MsdDrawer } from './components/MsdDrawer';
import { SapDrawer } from './components/SapDrawer';
import { CustomerPhoneDrawer } from './components/CustomerPhoneDrawer';

const NAV_ICONS: Record<ScreenId, typeof LayoutGrid> = {
  board: LayoutGrid,
  gate: Shield,
  appointments: CalendarDays,
  sc: ClipboardList,
  technician: Wrench,
  floor: Gauge,
  parts: Package,
  wash: Droplets,
  fqi: CheckCircle2,
  delivery: QrCode,
  manager: Settings,
  reports: BarChart3,
  admin: Database,
};

type DrawerId = 'msd' | 'sap' | 'customer' | null;

export function App() {
  return (
    <Toaster>
      <Shell />
    </Toaster>
  );
}

function Shell() {
  const [session, setSession] = useState<SessionUser | null>(null);
  const [screen, setScreen] = useState<ScreenId>('board');
  const [jobOpen, setJobOpen] = useState<string | null>(null);
  const [jobReload, setJobReload] = useState(0);
  const [customerJob, setCustomerJob] = useState<string | null>(null);
  const [drawer, setDrawer] = useState<DrawerId>(null);
  const [navOpen, setNavOpen] = useState(false);
  const [userMenuOpen, setUserMenuOpen] = useState(false);

  const usersState = useAsync(() => endpoints.users(), []);

  useEffect(() => {
    const savedId = getCurrentUserId();
    if (!savedId || !usersState.data || session) return;
    const found = usersState.data.find((u) => u.userId === savedId);
    if (found) {
      setSession(found);
      setScreen(defaultScreen(found.role));
    }
  }, [usersState.data, session]);

  const pickUser = useCallback((user: SessionUser) => {
    setCurrentUser(user.userId);
    setSession(user);
    setScreen(defaultScreen(user.role));
  }, []);

  const switchUser = useCallback((user: SessionUser) => {
    setCurrentUser(user.userId);
    setSession(user);
    setScreen(defaultScreen(user.role));
    setJobOpen(null);
    setCustomerJob(null);
    setUserMenuOpen(false);
  }, []);

  const openJob = useCallback((jobId: string) => setJobOpen(jobId), []);
  // Sending an estimate to the customer shows the customer's own screen, so the
  // consultant sees exactly what the customer will see on their phone.
  const openCustomer = useCallback((jobId: string) => {
    setCustomerJob(jobId);
    setDrawer('customer');
  }, []);
  const bumpJob = useCallback(() => setJobReload((n) => n + 1), []);

  const nav = useMemo(() => (session ? navForRole(session.role) : []), [session]);

  const grouped = useMemo(
    () =>
      nav.reduce<Record<string, typeof nav>>((acc, entry) => {
        acc[entry.group] = [...(acc[entry.group] ?? []), entry];
        return acc;
      }, {}),
    [nav],
  );

  if (!session) {
    if (usersState.loading) {
      return (
        <div className="flex h-screen items-center justify-center bg-carbon-gray-100">
          <InlineLoading status="active" description="Loading demo users" className="text-carbon-gray-10" />
        </div>
      );
    }
    return <LoginScreen onPick={pickUser} />;
  }

  return (
    <div className="min-h-screen bg-background">
      <UIShellHeader>
        <HeaderMenuButton
          isActive={navOpen}
          onClick={() => setNavOpen((v) => !v)}
          className="md:hidden"
          aria-label="Toggle navigation"
        />
        <HeaderName
          href="#"
          onClick={(e) => {
            e.preventDefault();
            setScreen(defaultScreen(session.role));
          }}
          className="text-white"
        >
          <span className="mr-2 inline-flex h-6 w-6 items-center justify-center bg-carbon-blue-60 text-[11px] font-bold">
            SW
          </span>
          Smart Workshop
        </HeaderName>
        <span className="hidden items-center gap-2 pl-carbon-05 lg:flex">
          <span className="rounded-sm bg-carbon-yellow-30 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-carbon-gray-100">
            Demo
          </span>
          <span className="text-xs text-carbon-gray-30">{session.centreName}</span>
        </span>

        <HeaderGlobalBar>
          {/* The header already carries six actions; the clock appears once there
              is room for it, at the tablet breakpoint and up. */}
          <ShopClock className="hidden md:flex" />
          <HeaderGlobalAction
            aria-label="MSD 365 live mirror"
            onClick={() => setDrawer('msd')}
            className="w-auto gap-2 px-carbon-04 text-xs text-white"
          >
            <Database className="h-4 w-4" />
            <span className="hidden xl:inline">MSD 365</span>
          </HeaderGlobalAction>
          <HeaderGlobalAction
            aria-label="SAP inventory mirror"
            onClick={() => setDrawer('sap')}
            className="w-auto gap-2 px-carbon-04 text-xs text-white"
          >
            <Package className="h-4 w-4" />
            <span className="hidden xl:inline">SAP</span>
          </HeaderGlobalAction>
          <HeaderGlobalAction
            aria-label="Customer phone simulator"
            onClick={() => {
              setCustomerJob(jobOpen);
              setDrawer('customer');
            }}
            className="w-auto gap-2 px-carbon-04 text-xs text-white"
          >
            <Smartphone className="h-4 w-4" />
            <span className="hidden xl:inline">Customer</span>
          </HeaderGlobalAction>

          <div className="relative">
            <AttendanceControl session={session} />
          </div>

          <NotificationBell session={session} onOpenJob={openJob} />

          <div className="relative">
            <HeaderGlobalAction
              aria-label="Switch demo user"
              aria-expanded={userMenuOpen}
              onClick={() => setUserMenuOpen((v) => !v)}
              className="w-auto gap-2 px-carbon-04 text-xs text-white"
            >
              <span className="inline-flex h-6 w-6 items-center justify-center bg-carbon-gray-80 text-[10px] font-semibold">
                {initials(session.name)}
              </span>
              <span className="hidden md:inline">{session.name.split(' ')[0]}</span>
              <ChevronDown className="h-3 w-3" />
            </HeaderGlobalAction>
            {userMenuOpen ? (
              <UserMenu
                users={usersState.data ?? []}
                session={session}
                onSwitch={switchUser}
                onClose={() => setUserMenuOpen(false)}
              />
            ) : null}
          </div>
        </HeaderGlobalBar>
      </UIShellHeader>

      <SideNav
        expanded={navOpen || true}
        className={cn('hidden md:block', navOpen && 'block')}
        aria-label="Main navigation"
      >
        <SideNavItems>
          {Object.entries(grouped).map(([group, entries]) => (
            <li key={group}>
              <div className="px-carbon-05 pb-carbon-02 pt-carbon-05 text-[10px] font-semibold uppercase tracking-wider text-carbon-gray-50">
                {group}
              </div>
              <ul>
                {entries.map((entry) => {
                  const Icon = NAV_ICONS[entry.id];
                  return (
                    <SideNavLink
                      key={entry.id}
                      href="#"
                      isActive={screen === entry.id}
                      icon={<Icon className="h-4 w-4" />}
                      onClick={(e) => {
                        e.preventDefault();
                        setScreen(entry.id);
                        setNavOpen(false);
                      }}
                    >
                      {entry.label}
                    </SideNavLink>
                  );
                })}
              </ul>
            </li>
          ))}
          <SideNavDivider />
          <li className="px-carbon-05 py-carbon-03">
            <div className="text-xs font-medium text-white">{session.name}</div>
            <div className="text-[11px] text-carbon-gray-40">{ROLE_LABELS[session.role]}</div>
          </li>
          <li>
            <SideNavLink
              href="#"
              icon={<LogOut className="h-4 w-4" />}
              onClick={(e) => {
                e.preventDefault();
                setCurrentUser(null);
                window.location.reload();
              }}
            >
              Sign out of demo
            </SideNavLink>
          </li>
        </SideNavItems>
      </SideNav>

      <main className="pt-12 md:pl-64">
        <div className={cn(screen === 'board' ? 'h-[calc(100vh-3rem)]' : 'p-carbon-05 md:p-carbon-06')}>
          {screen === 'board' ? (
            <LiveBoardScreen session={session} onOpenJob={openJob} />
          ) : screen === 'gate' ? (
            <GateScreen session={session} onOpenJob={openJob} />
          ) : screen === 'appointments' ? (
            <AppointmentsScreen session={session} onOpenJob={openJob} />
          ) : screen === 'sc' ? (
            <ScScreen
              session={session}
              onOpenJob={openJob}
              onOpenCustomer={openCustomer}
              reloadKey={jobReload}
            />
          ) : screen === 'technician' ? (
            <TechnicianScreen session={session} onOpenJob={openJob} reloadKey={jobReload} />
          ) : screen === 'floor' ? (
            <FloorScreen session={session} onOpenJob={openJob} onOpenCustomer={openCustomer} />
          ) : screen === 'parts' ? (
            <PartsScreen session={session} onOpenJob={openJob} onOpenCustomer={openCustomer} />
          ) : screen === 'wash' ? (
            <WashScreen session={session} onOpenJob={openJob} />
          ) : screen === 'fqi' ? (
            <FqiScreen session={session} onOpenJob={openJob} />
          ) : screen === 'delivery' ? (
            <DeliveryScreen session={session} onOpenJob={openJob} />
          ) : screen === 'manager' ? (
            <ManagerScreen session={session} onOpenJob={openJob} />
          ) : screen === 'reports' ? (
            <ReportsScreen session={session} />
          ) : (
            <AdminScreen session={session} onOpenJob={openJob} />
          )}
        </div>
      </main>

      {jobOpen ? (
        <JobDrawer
          jobId={jobOpen}
          session={session}
          onClose={() => {
            setJobOpen(null);
            bumpJob();
          }}
          onOpenCustomer={(id) => {
            setCustomerJob(id);
            setDrawer('customer');
          }}
          reloadKey={jobReload}
        />
      ) : null}

      {drawer === 'msd' ? <MsdDrawer onClose={() => setDrawer(null)} /> : null}
      {drawer === 'sap' ? <SapDrawer onClose={() => setDrawer(null)} /> : null}
      {drawer === 'customer' ? (
        <CustomerPhoneDrawer jobId={customerJob ?? jobOpen} onClose={() => setDrawer(null)} />
      ) : null}
    </div>
  );
}

function UserMenu({
  users,
  session,
  onSwitch,
  onClose,
}: {
  users: SessionUser[];
  session: SessionUser;
  onSwitch: (user: SessionUser) => void;
  onClose: () => void;
}) {
  useEffect(() => {
    const close = () => onClose();
    // The click that opened this menu is still bubbling when the listener is
    // attached, so closing is deferred by a frame. Without this the menu opens
    // and shuts immediately, which makes the role switcher unusable.
    let armed = false;
    const frame = requestAnimationFrame(() => {
      armed = true;
    });
    const handler = () => {
      if (armed) close();
    };
    window.addEventListener('click', handler);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('click', handler);
    };
  }, [onClose]);

  const centres = Array.from(new Set(users.map((u) => u.centreId)));

  return (
    <div
      className="absolute right-0 top-12 z-50 max-h-[70vh] w-80 overflow-y-auto bg-background text-foreground shadow-lg"
      onClick={(e) => e.stopPropagation()}
      role="menu"
    >
      {centres.map((centreId) => {
        const centreUsers = users.filter((u) => u.centreId === centreId);
        if (centreUsers.length === 0) return null;
        return (
          <div key={centreId}>
            <div className="border-b border-border bg-carbon-gray-10 px-carbon-04 py-carbon-02 text-[10px] font-semibold uppercase tracking-wide text-carbon-gray-60">
              {centreUsers[0]?.centreName}
            </div>
            {centreUsers.map((user) => (
              <button
                key={user.userId}
                role="menuitem"
                className={cn(
                  'flex w-full items-center gap-3 px-carbon-04 py-carbon-03 text-left text-sm transition-colors',
                  'hover:bg-carbon-gray-10 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
                  user.userId === session.userId && 'bg-carbon-blue-10 font-medium text-carbon-blue-70',
                )}
                onClick={() => onSwitch(user)}
              >
                <span className="flex min-w-0 flex-1 flex-col items-start gap-0.5">
                  <span className="w-full truncate text-sm font-medium text-carbon-gray-100">
                    {user.name}
                  </span>
                  <span className="w-full truncate text-[10px] uppercase tracking-wide text-carbon-gray-60">
                    {ROLE_LABELS[user.role]}
                    {user.employeeCode ? ` · ${user.employeeCode}` : ''}
                  </span>
                </span>
                <ChevronRight className="ml-auto h-3 w-3 shrink-0 text-carbon-gray-40" />
              </button>
            ))}
          </div>
        );
      })}
    </div>
  );
}

function initials(name: string): string {
  return name
    .split(' ')
    .map((p) => p[0])
    .slice(0, 2)
    .join('')
    .toUpperCase();
}

export { };
