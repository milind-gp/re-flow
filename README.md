# Royal Enfield Smart Workshop — working prototype

Workshop-floor execution for a Royal Enfield service centre, running on top of a
simulated dealer management system (MSD 365) and SAP inventory.

This is a **demo build**. Every external system is simulated, all data is
fictional, and the reports are provisional. Read [What is faked](#what-is-faked)
before showing it to anyone.

---

## Run it

Requirements: **Node.js 22.5 or newer** (for `node:sqlite`) and npm. Nothing else.

```bash
npm install
npm run dev
```

Open http://localhost:5173 and pick a role from the login screen.

`npm run dev` starts:

- the API on **:4000** (seeded automatically on first run)
- the Vite dev server on **:5173**, proxying `/api` to :4000

### Other commands

```bash
npm run seed          # rebuild the demo dataset
npm run reset         # wipe and reseed
npm run build         # production build of the client
npm start             # serve the built client from the API on :4000
npm test              # 91 unit and integration tests
npm run access:csv    # regenerate the role and permission sheet
npm run explainer     # record explainer-walkthrough.mp4
npx tsc --noEmit -p tsconfig.json    # type check everything
./scripts/e2e-test.sh # full API walkthrough: inward to handover
```

`npm run explainer` starts the app itself if it is not already running, reseeds the
dataset, then records a real screen capture of one motorcycle's visit: security
inwards a brand new plate, the advisor captures the complaint and commits the
promise, washing, allocation, the technician's diagnosis clock, parts, customer
approval, quality control, payment and handover. Clicks, typing, scrolling and
role switches are dispatched through Chrome's input pipeline and captured with
`Page.startScreencast`, with an injected cursor, click ripple and a caption per
action. There are no stills: ffmpeg spaces each frame by its real timestamp, so
the result runs at the pace of the session. It needs Google Chrome and ffmpeg.
Set `EXPLAINER_URL` to record a different instance, or
`EXPLAINER_MANAGE_SERVER=0` to never start one.

A run writes `.explainer/run-report.json` listing every step, whether the page
reached the expected state, and any warning, so the recording is auditable.
`scripts/screencast-smoke.ts` is a ten-second check that capture is live; run it
if a future change ever makes the video look like a slideshow again.

To run the whole app on one port after building:

```bash
npm run build
npm start
# http://localhost:4000
```

---

## What you can demonstrate

Sign in as any role from the login screen. The demo dataset has two service
centres with 80 jobs across every lifecycle stage, including accidental repairs
waiting on an insurance survey.

### The main flow (about 6 minutes)

1. **Security** → *Gate & inward*: scan a plate (`TN…`), see the vehicle and any
   appointment resolve, create the inward, get the MSD job card number.
2. **Service Consultant** → *My jobs*: capture voice of customer, take the
   four-side walkaround, then read the PDT recommendation with its reasoning and
   commit it.
3. **Floor Manager** → *Floor & bays*: run the allocation sweep, watch jobs get
   technicians by skill and shift, see the bay board fill.
4. **Technician** → *My work*: start a timer, complete tasks, open the digital
   inspection sheet, flag an item, request the part.
5. **Spare Parts Manager** → *Spare parts*: pull price and stock from SAP, issue
   the part (SAP move 261 + MSD line), then return one and watch the invoice
   credit itself.
6. **FQI Inspector** → *Quality control*: run the checklist, record the test ride
   with odometer readings, pass or reject.
7. **Service Consultant** → *Payment & handover*: create the UPI request,
   simulate the verified callback, issue the gate pass.
8. **Security** → *Gate & inward*: verify the gate pass and close the job.

### Simulators (top-right buttons)

| Button | What it shows |
| --- | --- |
| **MSD 365** | The system-of-record mirror: 72 job cards, estimate lines, the outbox queue, the sync log, and failure switches (outage, rejection, timeout-after-success) |
| **SAP** | Material master with zone/rack/bin, goods issue and return ledger, and automatic purchase orders |
| **Customer** | A mock handset with the real SMS/WhatsApp thread, a tappable spare approval with photo evidence, UPI payment and the gate pass |

### What changed for the workshop sheet

The stage-by-stage challenges in `RE Account Overview  - Sheet1.csv` are covered as follows.

| Challenge from the sheet | Where it is handled |
| --- | --- |
| Duplicate paper and tablet entry, appointment not linked | Plate or VIN scan pulls MSD and the day's appointment (`GateScreen`, `lookupVehicle`) |
| Appointments not prioritised, first come first served | `fastTrack` is a queue key in `queueSortKey`, so an appointment outranks a walk-in at the same priority |
| Accidental repair not tagged | `ACCIDENTAL_REPAIR` customer category, with an insurance survey dependency in `pdt-v1` |
| Promised time given verbally | `pdt-v1` simulates bays, skills, parts, approvals and downstream queues; only the SC commits it |
| No seasonal or mileage recommendation, no linked parts | `MILEAGE_SERVICE_PACKAGES`, `SEASONAL_RECOMMENDATIONS`, `partsForOperation`; one click applies a package and pre-loads its parts |
| Wash bay blocks a free service bay | `hasFreeServiceBay` skips the pre-wash whenever a compatible bay is idle |
| No pre and post wash proof | `wash_records.before_photo_id` and `after_photo_id`; completion is refused without the after photo |
| No diagnosis time accountability | `op-initial-diag` clock with a 30 minute benchmark, shown as its own card for the technician |
| Chargeable diagnosis when the repair is refused | `ensureDiagnosisCharge` keeps the diagnosis line once every quoted repair is declined |
| No proof of damage | Damage photo or video per inspection line and per spare line, stored with `media_kind` |
| Manual technician allotment, unavailability missed | `alloc-v1` ranking with a stated reason, plus `TECHNICIAN_UNAVAILABLE` and a floor manager alert |
| Inspection, services, parts and approval chased verbally | `GET /api/draft-pipeline` with the four buckets, each owned by one role |
| Rejected services forgotten by the next visit | `archiveDeclinedWork` writes them to `vehicles.unsold_recommendations`; both the gate and reception show them |
| Floor manager not told when parts are ready | `SPARE_ISSUED` goes to the technician and `SPARE_ISSUED_FLOOR` to the floor manager |
| Productivity not measured in income or delays | Technician report adds labour income and delayed jobs |
| Test ride optional, health card unchecked | `requiresTestRide` blocks `passFqi`; a missing health card flags the job and alerts the works manager |

Who may do each of these, and which screen each role sees, is in
[`docs/ROLE_BASED_ACCESS_MANUAL.md`](docs/ROLE_BASED_ACCESS_MANUAL.md) with a
matching CSV export. Regenerate the CSV with `npm run access:csv` after changing a
permission.

### Things worth trying
- **MSD outage.** Open *MSD 365 → Chaos controls*, turn the outage on, then
  complete a task. The job keeps working and shows *Sync pending*. Turn it off and
  press *Process now*: the queue drains once, with no duplicates.
- **Part return.** Issue a part, then return it. Watch SAP stock restore *and* the
  MSD invoice total drop in the same action.
- **Automatic purchase order.** Issue `RE-571190/D` (seeded at its minimum). SAP
  raises a PO.
- **Skill gap.** Assign a job whose operations need a Master-level trade to a
  technician who only holds Expert. The allocation refuses to auto-assign, suggests
  the closest match, and flags manual confirmation.
- **Cross-centre denial.** Sign in as the Bengaluru SC and try to open a Chennai
  job. It is refused over the API, not just hidden in the UI.
- **Duplicate payment callback.** Simulate the same gateway success twice. One
  receipt, one gate pass.

---

## Architecture

```
shared/     domain types, operation and part catalog, checklists, formatting
server/
  db/         schema.sql, seed, repository mappers, savepoint transactions
  domain/     clock: centre-local time, working-hours arithmetic, 15-minute rounding
  engines/    workflow state machine, alloc-v1, pdt-v1, outbox worker, events
  adapters/   MsdAdapter, SapAdapter, PaymentAdapter, fake speech and messaging
  services/   intake, allocation, PDT, spares, FQI, payment, reports
  http/       routes, demo session, job view assembly
client/     React 19 + Vite PWA
  components/ui/   CarbonCN components (vendored, see below)
  components/      job / MSD / SAP / customer-phone tearsheets, shared hooks
  screens/         one screen per role
docs/       TRACEABILITY, DECISIONS, QUESTIONS
agent-pack/ the original requirements, PRD, build spec and audit addendum
vendor/     cloned design-system repo (gitignored, reference only)
```

### Interface: CarbonCN

The UI is built on [GaragePlug-AI/carboncn-design-system](https://github.com/GaragePlug-AI/carboncn-design-system)
— IBM Carbon design language on Radix primitives, Tailwind 3, IBM Plex fonts, and a
dark UI shell over light content.

The upstream repo is an app rather than a published package, so it is **vendored**:
it is cloned into `vendor/` and the 48 components we use are copied into
`client/src/components/ui/`. Import paths are the only edits, so they re-sync
cleanly. Tokens live in `client/tailwind.config.js` (the `carbon.*` palettes,
`carbon-01..10` spacing, Carbon breakpoints) and `client/src/styles.css` (semantic
variables and `--radius: 0px`, which is why corners are square).

To adopt another upstream component:

```bash
cd vendor/carboncn-design-system && git pull
cp src/components/ui/<component>.tsx ../../client/src/components/ui/
```

Then confirm its imports resolve and install any Radix package it needs.

### Rules the code enforces

- **Only the workflow engine changes a job stage.** Screens send commands; the
  server validates actor, centre, version and conditions, then writes the change,
  an audit event and the outbox message in one transaction.
- **MSD is the record.** Prices, stock, invoices, committed PDT and closure are
  confirmed there. Smart Workshop keeps working copies and shows sync state.
- **Engines are pure.** `alloc-v1` and `pdt-v1` are functions of a snapshot, a rule
  version and a clock. The same input always gives the same output; the tests prove
  it.
- **Centre isolation is server-side.** Every job-scoped route checks the session's
  centre.
- **Nothing external is claimed as real.** Every simulator carries a `SIMULATED`
  badge and the app carries a permanent `DEMO` tag.

---

## What is faked

Everything below is a simulation. None of it talks to Royal Enfield.

| Area | Reality in this build |
| --- | --- |
| **MSD 365** | A SQLite-backed mock (`msd_job_cards`, `msd_estimate_lines`, `msd_sync_log`). The API contract is a guess from the requirements; it has never been validated against a real MSD. |
| **SAP** | A mock material master, goods movements (261/262) and purchase orders. No SAP connection exists. |
| **Payment gateway** | No gateway. "Simulate gateway success" calls a local endpoint that behaves like a verified callback, including duplicate protection. No money moves. |
| **Speech to text** | No speech service. `fakeTranscribe` returns canned text based on a keyword. No audio leaves the browser. |
| **SMS / WhatsApp** | No provider. Messages are rendered into the customer simulator and a notifications table. |
| **Photos** | Generated SVG illustrations, not photographs. There is no camera capture. |
| **Login** | Pick a seeded user. There is no password, no SSO, no session token beyond a user id header. This must be impossible to enable in production. |
| **Push notifications** | None. Alerts live in an in-app inbox. |
| **Time** | The clock can be shifted from *Integrations* to test delay and PDT thresholds. Nothing is scheduled in real time. |
| **Data** | Two fictional centres, fictional staff, fictional customers, plates and VINs. |

### Not built

- Native apps (this is a responsive web app).
- Geofencing for attendance.
- Insurance approval workflow.
- Customer-facing login (the secure link flow exists in the API but the UI is the
  simulator).
- Real i18n. Strings are English and hard-coded.
- Production hardening: rate limiting, CSRF, real secret storage, backup and
  restore rehearsal.

---

## Tests

```bash
npm test
```

91 tests in four files:

| File | Covers |
| --- | --- |
| `tests/engines.test.ts` | Working-time calendar, `alloc-v1` eligibility, ranking, bays, shadow mode; `pdt-v1` determinism, rounding, dependencies, history factor |
| `tests/workflow.test.ts` | Transition table and refusals, version conflicts, idempotent replay, assignment and bay rules, single timer, rework, wash routing |
| `tests/scenarios.test.ts` | The nine required scenarios from BUILD_SPEC §20, plus the audit extensions: bin master, atomic part return, auto-PO, customer-channel approval, reports, seed coverage |
| `tests/workshop-sheet.test.ts` | The workshop-sheet gaps: service-to-part mapping, mileage and seasonal packages, the free-bay wash skip, the four draft buckets, decline archiving, insurance in the promise, appointment priority |

`./scripts/e2e-test.sh` drives 31 steps through the live HTTP API from inward to
handover, including the refusal cases.

`docs/TRACEABILITY.md` maps every requirement to its code and its test.

---

## Known limitations

- **Polling, not push.** Screens refresh every 4-6 seconds. A change made in
  another tab appears within that window.
- **Carbon's 0px radius** makes every surface square. This is the vendor default;
  set `--radius` in `styles.css` if you want softer corners.
- **One timer per technician is enforced strictly.** A technician must pause a
  running task before starting another, as the spec requires. The demo's seeded
  in-progress jobs therefore ask you to pause first.
- **Reports are provisional.** Formulas need sign-off before use; the UI says so.- **Seed data is relative to when you seeded.** Timestamps read like "3h ago" and
  drift as the server stays up.
- **The appointment and self-input customer link flows are API-complete but the UI
  is the phone simulator**, not a real customer-facing page.
- **Nothing is deployed.** No hosting, no CI pipeline, no staging environment.

---

## Pointers

- Behaviour specification: `agent-pack/docs/BUILD_SPEC.md`
- Product scope and open decisions: `agent-pack/docs/PRD.md`
- Audit findings and the extensions built for them: `agent-pack/docs/AUDIT_ADDENDUM.md`
- Milestones and blockers: `agent-pack/docs/PLAN.md`
- Why things are the way they are: `docs/DECISIONS.md`
- What still needs an answer: `docs/QUESTIONS.md`
