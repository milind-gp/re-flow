# DECISIONS

Design choices made while building the prototype. Each entry records the
choice, the reason, and the alternative that was rejected. Decisions D1-D23
belong to `agent-pack/docs/PRD.md`; this file covers engineering choices.

---

## E1. SQLite instead of PostgreSQL for the prototype

**Choice.** `node:sqlite` (built into Node 22.5+) in WAL mode, one file at
`data/workshop.db`.

**Why.** The workspace has no Docker and no local PostgreSQL. A single-file
database means `npm install && npm run dev` works on any machine with Node 22.5+,
with no service to start. SQLite gives real ACID transactions and unique partial
indexes, which the bay-reservation rule needs.

**Rejected.** Postgres in Docker (extra setup, not installed here). PGlite
(heavier, and wasm filesystem limits).

**Path to production.** The repository layer (`server/src/db/repo.ts`) and the
adapters isolate SQL. Moving to PostgreSQL means porting `schema.sql` (types and
`RETURNING`) and the `transaction()` helper. No engine or service logic changes.

---

## E2. Node's native TypeScript stripping, no build step for the server

**Choice.** `node --experimental-strip-types` running `.ts` files directly.

**Why.** No transpiler, no watch process, no stale `dist`. Errors surface with
real line numbers in the source.

**Constraint.** Strip-only mode rejects TypeScript syntax that emits runtime code:
parameter properties, enums, namespaces, decorators. The code uses plain class
fields and `const` object maps instead. `tsx` was rejected because it needs an IPC
socket that the sandbox blocks.

---

## E3. One repository, three workspaces

**Choice.** `shared/` (types, catalog, formatting), `server/` (API, engines,
adapters), `client/` (React PWA). npm workspaces, one lockfile.

**Why.** AGENTS.md asks for one repository. A shared package means the client and
server cannot drift on the shape of a job, blocker or PDT result.

---

## E4. Nested transactions via savepoints

**Choice.** `transaction()` tracks depth and uses `SAVEPOINT` for nested calls.

**Why.** `runAllocationForJob` writes a decision and then calls `assign`, which is
itself a transactional command. Without savepoints the second `BEGIN` throws
"cannot start a transaction within a transaction". Savepoints keep each command's
guarantees while allowing composition.

**Test.** `scenarios.test.ts` -> "rolls a failed command back completely" proves the
outer rollback still works.

---

## E5. Command guards in the route table, rules in the engine

**Choice.** `http/routes.ts` maps each command to the roles allowed to run it.
`workflow.ts` owns the transition table, version and centre checks.

**Why.** A screen cannot set a stage directly (AGENTS.md). Keeping role checks at
the edge and invariants in the engine means the same command is safe whether it
arrives from the UI, a test or a future integration.

---

## E6. Customer approvals use a separate service path

**Choice.** `recordCustomerDecision` has no staff session and records
`actorLabel = "Customer (self-service link)"` with the channel used.
`POST /customer/spares/:itemId/decision` serves the WhatsApp link and the phone
simulator.

**Why.** The first implementation reused the SC endpoint, so the simulator failed
silently with a permission error and the blocker never cleared. A customer
decision is a different actor with a different audit trail.

**Test.** `scenarios.test.ts` -> "records the channel and actor without an SC session".

---

## E7. MSD outage affects payment confirmation

**Choice.** `settlePayment` reads the simulation controls before asking MSD to
confirm the invoice. During an outage or a write rejection it returns
`closurePending`, keeps the receipt and withholds the gate pass.

**Why.** The payment adapter called `msd.confirmInvoicePayment` directly, so the
demo showed a confirmed closure while the MSD mirror was "down" — a false claim
about an external system (AGENTS.md forbids this).

**Test.** `scenarios.test.ts` -> "captures the money but holds the gate pass".

---

## E8. Seeded data leaves real capacity

**Choice.** The seed reserves bays for most live jobs but leaves at least one
general bay and both wash bays free. Technician skills are broad enough that
several technicians qualify for a typical bundle.

**Why.** With every bay reserved, allocation could only ever return
`WAITING_FOR_BAY` and the floor board looked broken. A real floor always has
capacity; the seed must model that.

**Test.** `scenarios.test.ts` bay reservation tests and `engines.test.ts` bay tests.

---

## E9. Deterministic seeding

**Choice.** `mulberry32` with a fixed seed; VINs base-33 encoded so they never
collide; all timestamps relative to "now".

**Why.** Repeatable demo state, no duplicate-key failures on reseed, and the
history factor activates because the sample counts are stable.

**Known limitation.** Data is relative to the moment you seed, so screenshots and
"hours ago" values differ between runs.

---

## E10. Polling instead of WebSockets

**Choice.** Each screen refetches on a 4-6 second interval via `usePolling`;
mutations trigger an immediate reload.

**Why.** Simpler than SSE or WebSockets, no reconnect logic, and good enough for a
demo on one machine. PRD §12 asks for 95% of changes visible within 5 seconds,
which polling meets.

**Path to production.** Swap `usePolling` for a server-sent event stream; the API
shape does not change.

---

## E11. Photos are generated SVG data URLs

**Choice.** `placeholderPhoto(angle, hue)` builds an inline SVG motorcycle
silhouette and returns a data URL.

**Why.** No camera in a demo, no binary assets to manage, no brand artwork
(AGENTS.md). The photos are real data URLs, so the storage, linking and display
paths are exercised end to end.

**Note.** These are obviously illustrations, not photographs. The README says so.

---

## E12. Reports are provisional by construction

**Choice.** `ReportResult.provisional` is `true` for every report except live
status; the UI renders a "Provisional formula" badge and the footnote.

**Why.** BUILD_SPEC §18 requires sign-off before use. Labelling in the type system
means a future screen cannot drop the badge by accident.

---

## E13. Spare items carry both MSD and SAP references

**Choice.** `spare_items.sap_document_no` stores the 261/262 document; the MSD line
uses `source_ref = "spare:<itemId>"`.

**Why.** The return flow must void the exact MSD line that the issue created. A
shared reference makes that reversible without fuzzy matching on description.
