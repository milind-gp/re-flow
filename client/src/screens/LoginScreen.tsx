/** Demo login: pick a seeded user (BUILD_SPEC §5). */
import { useState } from 'react';
import { ROLE_LABELS, type Role, type SessionUser } from '@workshop/shared';
import { cn } from '@/lib/utils';
import { endpoints } from '@/lib/api';
import { useAsync } from '@/components/common';
import { Button } from '@/components/ui/button';
import { InlineLoading } from '@/components/ui/inline-loading';
import { Notification } from '@/components/ui/notification';
import { Tag } from '@/components/ui/tag';

const ROLE_ORDER: Role[] = [
  'SECURITY',
  'SC',
  'TECHNICIAN',
  'FLOOR_MANAGER',
  'PARTS_MANAGER',
  'WASHING_SUPERVISOR',
  'FQI_INSPECTOR',
  'WORKS_MANAGER',
  'PLATFORM_ADMIN',
];

export function LoginScreen({ onPick }: { onPick: (user: SessionUser) => void }) {
  const state = useAsync(() => endpoints.users(), []);
  const [centre, setCentre] = useState('');

  const users = state.data ?? [];
  const centres = Array.from(
    new Map(users.filter((u) => u.role !== 'PLATFORM_ADMIN').map((u) => [u.centreId, u.centreName])).entries(),
  );
  const activeCentre = centre || centres[0]?.[0] || '';

  const grouped = ROLE_ORDER.map((role) => ({
    role,
    users: users.filter((u) => u.role === role && (role === 'PLATFORM_ADMIN' || u.centreId === activeCentre)),
  })).filter((g) => g.users.length > 0);

  return (
    <div className="flex min-h-screen items-center justify-center bg-carbon-gray-100 p-carbon-05">
      <div className="w-full max-w-4xl bg-background">
        <div className="flex items-start gap-carbon-04 border-b border-border p-carbon-06">
          <div className="flex h-9 w-9 items-center justify-center bg-carbon-blue-60 text-xs font-bold text-white">
            SW
          </div>
          <div className="min-w-0">
            <h1 className="text-lg font-semibold leading-tight">Smart Workshop</h1>
            <p className="text-sm text-carbon-gray-60">Royal Enfield service centre prototype</p>
          </div>
          <div className="ml-auto">
            <Tag variant="yellow">Demo data</Tag>
          </div>
        </div>

        <div className="max-h-[62vh] overflow-y-auto p-carbon-06">
          {state.loading ? <InlineLoading status="active" description="Loading demo users" /> : null}
          {state.error ? (
            <Notification variant="error" title="Could not load demo users">
              {state.error}
            </Notification>
          ) : null}

          {centres.length > 0 ? (
            <div className="mb-carbon-05 flex flex-wrap items-center gap-carbon-03">
              <span className="label-01 font-semibold uppercase tracking-wide text-carbon-gray-60">
                Service centre
              </span>
              {centres.map(([id, name]) => (
                <Button
                  key={id}
                  size="sm"
                  variant={activeCentre === id ? 'primary' : 'tertiary'}
                  onClick={() => setCentre(id)}
                >
                  {name}
                </Button>
              ))}
            </div>
          ) : null}

          <p className="mb-carbon-05 text-sm text-carbon-gray-60">
            Choose a role to start. Every screen is scoped and checked on the server for that role and centre.
          </p>

          {grouped.map((group) => (
            <section key={group.role} className="mb-carbon-05">
              <h2 className="label-01 mb-carbon-03 font-semibold uppercase tracking-wide text-carbon-gray-60">
                {ROLE_LABELS[group.role]}
              </h2>
              <div className="grid grid-cols-1 gap-carbon-03 sm:grid-cols-2 lg:grid-cols-3">
                {group.users.map((user) => (
                  <button
                    key={user.userId}
                    onClick={() => onPick(user)}
                    className={cn(
                      'flex items-center gap-carbon-03 border border-border p-carbon-03 text-left transition-colors',
                      'hover:border-carbon-blue-60 hover:bg-carbon-blue-10',
                      'focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
                    )}
                  >
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-carbon-blue-10 text-[11px] font-semibold text-carbon-blue-70">
                      {initials(user.name)}
                    </span>
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-medium">{user.name}</span>
                      <span className="block truncate text-[11px] text-carbon-gray-60">
                        {user.employeeCode ?? user.role}
                      </span>
                    </span>
                  </button>
                ))}
              </div>
            </section>
          ))}

          <p className="border-t border-border pt-carbon-04 text-[11px] text-carbon-gray-60">
            This login exists only for the demo. Production requires Royal Enfield or dealer single sign-on, and demo
            access must be impossible to enable in production.
          </p>
        </div>
      </div>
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
