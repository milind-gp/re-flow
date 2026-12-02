# AGENTS.md: Smart Workshop

## Mission
Build the Smart Workshop web app one milestone at a time. It runs workshop-floor
execution on top of the dealer management system (MSD). MSD is the system of record.

Current target: **DEMO** (made-up data, fake MSD) until the project owner changes this line.

## Read first, in this order
1. This file
2. `docs/BUILD_SPEC.md`: exact behaviour
3. `docs/AUDIT_ADDENDUM.md`: Workshop Operations Audit extensions, MSD 365 & SAP live simulators, customer phone preview, and expanded seed variety
4. `docs/PRD.md`: product scope and requirements
5. `docs/PLAN.md`: milestones, blockers (B1-B12), gaps (G1-G14)
6. `docs/REQUIREMENTS.pdf`: the original requirements

If documents conflict, do not silently pick one. Log it in `docs/QUESTIONS.md`.
Until answered, BUILD_SPEC overrides PRD, and PRD overrides the original PDF,
for DEMO work only. Decisions D1-D23 and all spec defaults are NOT approved by
Royal Enfield.

If a file listed above is missing, stop and say so.

## How to work
- Work on one milestone only. Do not start the next without written approval.
- Before coding, write `docs/plans/M<n>.md`: scope, requirement IDs, design, tests, risks. Wait for approval.
- Deliver small vertical slices, one pull request each.
- For the state engine, permissions, sync, allocation, PDT and payments, write tests first.
- Keep `docs/TRACEABILITY.md`: requirement ID or PRD section -> code -> test.
- Record design choices in `docs/DECISIONS.md`.
- Record open points in `docs/QUESTIONS.md`: ID, question, why it matters, temporary choice, status.
- At the end of a milestone, report what works, what is faked, what is untested, known defects and how to run the demo.

## Stop and ask before
- Inventing an MSD field, endpoint or behaviour beyond the fake adapter
- Changing job stages, permissions, queue order or the committed-PDT rule
- Changing the stack or adding a paid or external service
- Sending any data to a third party, including speech-to-text
- A destructive database migration or deleting data
- Anything that needs a live system, live credentials or real money

If a question blocks only part of the milestone, finish the rest.

## Never
- Use real customer, vehicle, staff or payment data
- Commit secrets
- Deploy to production
- Skip, delete or weaken a failing test to make checks pass
- Show success for an MSD or payment action that has not been confirmed
- Present a fake integration as real
- Copy brand logos or artwork. Use a neutral theme until approved assets are supplied.

## Default stack (replace if the owner or Royal Enfield mandates another)
- TypeScript, strict mode, in one repository
- Web: React PWA
- Server: Node.js modular application plus a separate integration worker
- Database: PostgreSQL with versioned migrations
- Jobs and outbox: PostgreSQL-backed queue
- Media: S3-compatible private storage
- Tests: Vitest (unit, integration) and Playwright (browser, phone and desktop sizes)
- Local setup: Docker Compose; CI: GitHub Actions

In M0, propose specific libraries and supported versions. Check current official
documentation and pin versions.

## Architecture rules
- Only the integration module talks to MSD, through the `MsdAdapter` interface.
  Payments go through a `PaymentAdapter` in the same module.
- Only the workflow module changes a job stage. Screens send actions.
- Check role and centre on the server for every request.
- Business thresholds live in versioned per-centre settings, never in code.
- Engines are pure functions of an input snapshot and a rule version. The clock is an input.
- Store times in UTC; display in the centre's time zone.
- Write the business change, audit event and outbox message in one transaction.
- Development login and fake adapters must be impossible to enable in production.

## Quality gates for every pull request
- Format, lint, type check, tests and build pass
- Allowed AND refused cases are tested
- Cross-centre access is tested for new endpoints
- No known high or critical dependency or secret-scan finding
- Loading, empty, error, offline and sync-pending screen states are handled
- Setup instructions still work from a clean clone

## Definition of done for a milestone
The exit gate in PLAN.md passes, the demo runs from a clean clone with one
documented command sequence, traceability is updated, and a human has approved it.
Report anything not verified, such as real iPhone push or real MSD behaviour.
