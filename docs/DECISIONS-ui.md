# CarbonCN migration decisions

Recorded while moving the client from hand-written CSS to the CarbonCN design
system. Product decisions stay in `DECISIONS.md`.

## UI-001: Vendored components, not a package dependency

**Context.** `carboncn-design-system` is a Vite app, not a published library. It
has no `exports` map, its components import `@/lib/utils`, and several Radix
packages sit in `devDependencies`.

**Decision.** Clone it to `vendor/` (gitignored) and copy the 48 components we
use into `client/src/components/ui/`. Only import paths are edited.

**Why.** This is the shadcn copy-paste model the library is designed for. It
avoids an alias-remapping build step and lets us patch a component locally if
needed. The cost is manual re-sync, which the README documents.

## UI-002: `--radius: 0px`

**Context.** Carbon ships square corners by default; the previous UI used 7-14px
radii.

**Decision.** Keep the vendor default.

**Why.** Rounded corners are the fastest way to make a Carbon UI look like
something else. If it reads as unfinished during a demo, changing one variable in
`styles.css` softens every surface at once.

## UI-003: Dark shell, light content

**Context.** Three options were possible: light only, light plus dark theme, dark
shell.

**Decision.** `UIShellHeader` on `carbon-gray-100`, `SideNav` on `carbon-gray-90`,
content on white.

**Why.** It matches IBM Cloud and GaragePlug's own products, and it keeps the
working area high-contrast for dense tables. A full dark theme would double the
surface area to verify for no demo benefit, so the `.dark` variables exist but no
switcher is wired.

## UI-004: Hooks stay ours, components become Carbon's

**Context.** The old `components/ui.tsx` mixed hooks with lookalike components
(`Badge`, `Modal`, `Drawer`, `Tabs`, `Stat`). CarbonCN wants `components/ui/` as a
folder.

**Decision.** Move `useAsync` and `usePolling` to `components/common.tsx`. Delete
the lookalike components entirely. Re-source toasts from Carbon's `Toaster` behind
a `useNotify()` adapter that keeps the `toast(message, kind)` call shape.

**Why.** Keeping a parallel set of lookalikes would guarantee drift. The adapter
means ~40 call sites did not need rewriting when the vendor API moved.

## UI-005: Charts on Reports only

**Context.** CarbonCN bundles 14 Recharts chart types.

**Decision.** Use `CarbonBarChart` on Reports; leave the live board as a kanban.

**Why.** Recharts is the heaviest addition (the bundle is 296 KB gzipped with it).
A chart adds nothing to a board whose job is showing every job at once, and it
costs seconds on a workshop tablet.

## UI-006: Keep the phone frame

**Context.** The customer simulator renders a physical handset.

**Decision.** Keep a framed container (`.phone-frame` in `styles.css`) rather than
using a plain Carbon card.

**Why.** The frame is the point: it tells the viewer they are looking at the
customer's device, not another staff screen. This is the one place where a bespoke
visual beats a design-system component.
