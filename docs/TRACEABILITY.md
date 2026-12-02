# TRACEABILITY: requirement -> code -> test

Every row maps a requirement to the module that implements it and the test that
proves it. Use this file in reviews and before each milestone exit.

Legend
- **BUILD_SPEC §n**: section in `agent-pack/docs/BUILD_SPEC.md`
- **AUD-n**: requirement in `agent-pack/docs/AUDIT_ADDENDUM.md`
- **PRD §n**: section in `agent-pack/docs/PRD.md`

---

## 1. Foundation and stack

| Requirement | Code | Test |
| --- | --- | --- |
| Single repository, TypeScript strict (AGENTS.md) | `tsconfig.json`, `client/tsconfig.json` | `npx tsc --noEmit -p tsconfig.json` |
| Zero-setup local run | `package.json` `npm run dev`, `npm run seed` | Manual: clean clone, two commands |
| SQLite with WAL and ACID transactions | `server/src/db/index.ts` | `scenarios.test.ts` -> "rolls a failed command back completely" |
| Versioned schema | `server/src/db/schema.sql` | Applied on every `openDb()`; seed and tests depend on it |
| One business change + audit + outbox per transaction | `server/src/engines/workflow.ts` (`finish`) | `workflow.test.ts` (version, audit), `scenarios.test.ts` (outbox) |
| Development login impossible in production | `server/src/http/auth.ts` (`isDemoMode`) | Route returns 404 when `NODE_ENV=production` |
| No real customer data | `server/src/db/seed.ts` | `scenarios.test.ts` -> "uses obviously fictional customer data" |
| Neutral theme, no brand artwork | `client/src/styles.css`, inline SVG placeholders | Visual review |

## 2. Job lifecycle (BUILD_SPEC §2)

| Requirement | Code | Test |
| --- | --- | --- |
| 13 primary stages | `shared/src/types.ts` (`JOB_STAGES`) | `workflow.test.ts` stage guard rails |
| Transition table with actor and condition checks | `workflow.ts` per-command functions | `workflow.test.ts`, `scenarios.test.ts` |
| Any pair not in the table is refused | `WorkflowError('INVALID_TRANSITION')` | `workflow.test.ts` -> "refuses a transition that is not in the table" |
| Optimistic concurrency (`expectedVersion`) | `workflow.ts` (`guardVersion`) | `workflow.test.ts` -> "refuses a stale version" |
| Idempotency key returns the first result | `workflow.ts` (`finish`), `events.ts` | `workflow.test.ts` -> "replays an idempotent command" |
| One open inward per vehicle per centre | `intake-service.ts` (`createInward`) | Manual + `DUPLICATE_INWARD` in e2e script |
| Blockers in board priority order | `workflow.ts` (`recalcSpareBlockers`), `shared/src/format.ts` | `workflow.test.ts` spares blocking |
| Job stays IN_PROGRESS until last spare or approval is terminal | `workflow.ts` (`completeTask`) | `scenarios.test.ts` -> partial approval |
| Task finished while others remain keeps IN_PROGRESS | `workflow.ts` (`completeTask`) | `workflow.test.ts` task timers |
| Only one running timer per technician | `workflow.ts` (`startTask`) | `workflow.test.ts` -> "allows only one running timer" |
| Technician may start the next unblocked job | `workflow.ts` (`startTask` blocker check) | `workflow.test.ts` -> "refuses to start work while blocked" |
| A technician cannot run another's task | `workflow.ts` (`startTask` owner check) | `workflow.test.ts` -> "refuses to run another technician's task" |
| Rework goes to the original technician | `workflow.ts` (`rejectFqi`) | `workflow.test.ts` -> "rejection creates a contiguous rework operation" |
| Unavailable technician flagged and alerted | `workflow.ts` (`rejectFqi`) | Alert row in `notifications` |
| Cancellation stops timers and releases the bay | `workflow.ts` (`msdCancelled`) | `releaseBay` + audit |
| MSD closure that does not fit the stage sends to review | `REVIEW_REQUIRED` flag | Manual chaos test |

## 3. Roles and permissions (BUILD_SPEC §4)

| Requirement | Code | Test |
| --- | --- | --- |
| Role permission matrix | `shared/src/types.ts` (`ROLE_PERMISSIONS`) | Route middleware |
| Server-side centre check on every request | `http/auth.ts` (`assertSameCentre`), `workflow.ts` (`guardCentre`) | `scenarios.test.ts` -> cross-centre denied |
| Command authorisation per role | `http/routes.ts` (`commandGuards`) | 403 response |
| SC cannot see revenue in the dashboard | `ScScreen.tsx` has no revenue widget | Visual review |
| A user cannot raise their own role | Settings screen guarded by `settings.manage` | Route permission |

## 4. Settings (BUILD_SPEC §6)

| Requirement | Code | Test |
| --- | --- | --- |
| Versioned per-centre settings | `centre_settings` table, `loadSettings` | Defaults merged, so a missing key never breaks a run |
| Business thresholds never hard-coded | `CentreSettings` interface + `DEFAULT_SETTINGS` | Engines read settings only |
| Sample values flagged | `DEFAULT_SETTINGS`, `seed.ts` | Docs |

## 5. Wash rules (BUILD_SPEC §7)

| Requirement | Code | Test |
| --- | --- | --- |
| Pre-wash and post-wash routing by job type | `catalog.ts` (`WASH_RULES`), `workflow.ts` | `scenarios.test.ts` -> "never sends a breakdown job to pre-wash" |
| Daily skip count applies to earlier arrivals | `workflow.ts` (`shouldSkipPreWash`, `countPreWashSkipsUsed`) | `scenarios.test.ts` -> "routes a scheduled service to pre-wash" |
| After photo required to complete a wash | `workflow.ts` (`completePreWash`) | `scenarios.test.ts` -> "refuses to complete a wash without an after photo" |
| A later cancellation does not change routing | `wash_records` written at routing time | Seed + audit |

## 6. Priority, skills and queue (BUILD_SPEC §8)

| Requirement | Code | Test |
| --- | --- | --- |
| Default priority by job type | `catalog.ts` (`JOB_TYPE_DEFAULT_PRIORITY`) | Seed |
| Missing skill mapping never auto-assigns | `allocation.ts` -> `MANUAL_CONFIRMATION_NEEDED` | `engines.test.ts` -> "refuses to assign when skill mappings are missing" |
| Queue order: active, rework, priority, PDT | `allocation.ts` (`compareQueue`) | `engines.test.ts` -> "orders queue entries by rework, then priority, then PDT" |
| Missing FRT means CANNOT_ESTIMATE | `pdt.ts` | `engines.test.ts` |

## 7. Allocation engine alloc-v1 (BUILD_SPEC §9)

| Requirement | Code | Test |
| --- | --- | --- |
| Pure function of snapshot + rule version | `server/src/engines/allocation.ts` | `engines.test.ts` determinism |
| Eligibility: checked in, available, in shift, capacity, skills | `allocation.ts` candidate loop | `workflow.test.ts` (absent, on break, capacity) |
| Rank by PDT fit, earliest start, workload, count, over-skilling, ID | `allocation.ts` sort | `engines.test.ts` |
| Closest-match suggestion reserves nothing | `allocation.ts` -> `SUGGESTION` | `scenarios.test.ts` -> "suggests the closest technician" |
| Shadow mode records but changes nothing | `allocation.ts` -> `SHADOW` | `engines.test.ts` |
| Bay must exist; reserve at the front of the queue | `allocation.ts` bay block | `engines.test.ts` -> "adds WAITING_FOR_BAY" |
| Lowest compatible bay code first | `allocation.ts` sort by code | `engines.test.ts` -> "reserves the lowest compatible bay code" |
| Never allow two live reservations for one bay | `schema.sql` unique partial index | `scenarios.test.ts` -> "rejects a duplicate bay reservation" |
| Decision stores snapshot hash and reasons | `allocation_decisions` | `allocation-service.ts`, job drawer |
| One centre at a time (no double booking) | `runAllocationSweep` sequential | Seed + sweep |
| Deterministic repeat runs | `allocation.ts` no clock or randomness beyond input | `engines.test.ts` |

## 8. PDT engine pdt-v1 (BUILD_SPEC §10)

| Requirement | Code | Test |
| --- | --- | --- |
| Pure function of snapshot, version and clock | `server/src/engines/pdt.ts` | `engines.test.ts` determinism |
| Operation minutes = FRT x history factor | `pdt.ts`, `historyFactorFor` | `engines.test.ts` history factor |
| History factor needs 30 clean samples | `settings.historyMinSamples` | `engines.test.ts` |
| Simulate technician and bay time in working hours | `domain/clock.ts` `addWorkingMinutes` | `engines.test.ts` calendar tests |
| Break and non-working day handling | `clock.ts` | `engines.test.ts` -> "skips the lunch break", "does not count non-working days" |
| Part ETA and approval use calendar time | `pdt.ts` dependency block | `engines.test.ts` -> "pushes the finish time out" |
| Unknown ETA means PROVISIONAL with the missing item | `pdt.ts` | `engines.test.ts` |
| No eligible technician means CANNOT_ESTIMATE | `pdt.ts` | `engines.test.ts` |
| Job-type buffer applied | `pdt.ts` | `engines.test.ts` -> "applies the job-type buffer" |
| Round up to 15 minutes | `clock.ts` (`roundUp15`) | `engines.test.ts` |
| A new recommendation never overwrites a commitment | `pdt-service.ts` (`refreshRecommendedPdt`) | Sets `PDT_CHANGED` only |
| Only the owning SC commits, overrides or re-opens | `pdt-service.ts` (`commitPdt`), `pdt.manage` permission | Route + audit |
| Every version kept | `pdt_versions` | Job drawer history |
| Committed value pending until MSD confirms | `committed_pdt_pending` | Job drawer shows "awaiting MSD" |

## 9. Spares and additional work (BUILD_SPEC §11, AUD-5)

| Requirement | Code | Test |
| --- | --- | --- |
| Item lifecycle with terminal states | `shared/src/types.ts` (`SpareItemState`) | `spares-service.ts` |
| Voice request starts as one placeholder | `createRequest` | `workflow.test.ts` |
| Floor Manager structures the items | `structureItem` | `scenarios.test.ts` partial approval |
| Price and availability from SAP | `quoteItem` -> `SapAdapter.getPart` | `scenarios.test.ts` |
| Approval records channel, time, SC, price | `recordApproval` / `applyCustomerDecision` | `scenarios.test.ts` customer-channel approval |
| A failed issue call never shows ISSUED | `allocateAndIssue` rollback to APPROVED | Code + audit |
| Blockers derive from item state | `recalcSpareBlockers` | `scenarios.test.ts` partial approval |
| System-managed zone/rack/bin | `sap_parts.zone_code`, `rack_code`, `bin_code` | `scenarios.test.ts` -> "returns a structured zone/rack/bin" |
| Return reverses SAP stock and credits the job card | `returnItem` + `msd.voidLinesBySourceRef` | `scenarios.test.ts` -> "restores stock and voids the invoice line atomically" |
| Min-stock auto-PO | `SapAdapter.maybeRaiseAutoPo` | `scenarios.test.ts` -> "raises an automatic purchase order" |
| Additional work cannot start before approval | `decideAdditionalWork`, `job_operations` insert only on approve | Code |
| Labour-only work skips spare checks | `is_labour_only` | Code |

## 10. Quality control (BUILD_SPEC §12)

| Requirement | Code | Test |
| --- | --- | --- |
| Versioned checklist by job and vehicle type | `catalog.ts` (`CHECKLIST_VERSIONS`), `fqi-service.ts` | `scenarios.test.ts` |
| Fail requires remarks | `saveAnswers` | Code |
| All items must be answered before passing | `passFqi` | `scenarios.test.ts` -> "refuses to pass with an unanswered checklist item" |
| Mandatory test ride for Breakdown, Brakes, Engine | `workflow.ts` (`requiresTestRide`) | `engines/catalog` |
| IN km >= OUT km, flag above 20 km | `recordTestRide` | `scenarios.test.ts` (both) |
| Missing health card reportable, not blocking | `reportMissingHealthCard` | `scenarios.test.ts` -> "flags a missing health card without blocking" |
| Voice-to-text via an adapter with a fake | `speech-message-adapter.ts` (`fakeTranscribe`) | FQI screen |
| Every inspection cycle kept | `inspection_cycles.cycle_number` | Job drawer Quality tab |

## 11. Payment, receipt and gate pass (BUILD_SPEC §14)

| Requirement | Code | Test |
| --- | --- | --- |
| One active attempt per invoice | `PaymentAdapter.start` | `scenarios.test.ts` -> "captures the money but holds the gate pass" |
| Verified callback only, never a redirect | `settlePayment` | Code |
| Duplicate callback processed once | `PaymentAdapter.settle` | `scenarios.test.ts` -> "processes a duplicate callback exactly once" |
| Success with no MSD confirmation holds the gate pass | `settlePayment` respects sim controls | `scenarios.test.ts` |
| Single-use gate pass tied to job and vehicle | `gate_passes`, `handOver` | `scenarios.test.ts` scenario 1 |
| Pass verification by Security | `verifyGatePass` | `scenarios.test.ts` scenario 1 |
| No manual "paid" action | No cash endpoint exists | Route review |

## 12. MSD integration and outbox (BUILD_SPEC §15)

| Requirement | Code | Test |
| --- | --- | --- |
| Only the integration module talks to MSD | `server/src/adapters/msd-adapter.ts` | Import review |
| Idempotency key per write | `outbox_messages.idempotency_key` unique | `scenarios.test.ts` |
| Per-job ordering | `drainOutbox` skips jobs already handled | Code |
| Retry with backoff to a support queue | `outbox-worker.ts` (`BACKOFF_MINUTES`) | Code |
| Outage keeps floor work going | `processMessage` -> `RETRY` | `scenarios.test.ts` scenario 6 |
| Timeout after success never duplicates | `processMessage` reuses the idempotency key | `scenarios.test.ts` |
| Rejection marks the job sync failed | `msd_reject_writes` control | `scenarios.test.ts` |
| Fake offers latency, outage, rejection, timeout, duplicates | `sim_controls`, `MsdDrawer` chaos tab | UI + tests |
| Visible DEMO label whenever a fake is active | Top bar `DEMO` tag, drawer `SIMULATED` badges | Visual |

## 13. Offline (BUILD_SPEC §16)

| Requirement | Code | Test |
| --- | --- | --- |
| Queue only notes, media, checklists and timers | Client action set | Code |
| Show device-saved vs server-saved vs MSD-confirmed | Job drawer sync flags, MSD outbox tab | Visual |
| Stage changes appear only after server acceptance | All commands round-trip to the server | Code |

## 14. Attendance and alerts (BUILD_SPEC §17)

| Requirement | Code | Test |
| --- | --- | --- |
| Check in / out and availability | `attendance_logs`, `routes.ts` | Manager team tab |
| Logout or break ends availability | `available` flag | Allocation eligibility |
| Keep assignments, flag impacted jobs | `TECHNICIAN_UNAVAILABLE` flag | Exceptions tab |
| One event creates one alert per recipient | `notify` | Notification inbox |
| Acknowledgement is an explicit tap | `POST /notifications/:id/ack` | Manager alert inbox |

## 15. Reports (BUILD_SPEC §18, needs sign-off)

| Report | Code | Labelled |
| --- | --- | --- |
| Live workshop status | `report-service.ts` (`liveWorkshopStatus`) | Not provisional |
| PDT adherence, first and latest commitment | `pdtAdherence` | Provisional |
| Turnaround time, median and P90 | `tatReport` | Provisional |
| Technician productivity and efficiency | `technicianProductivity` | Provisional |
| Bay utilisation | `bayUtilisation` | Provisional |
| Spare approval ageing | `spareApprovalAgeing` | Provisional |
| FQI first-pass rejection | `fqiRejection` | Provisional |
| Stage distribution and age | `stageDistribution` | Provisional |
| Daily revenue | `dailyRevenue` | Provisional |
| CSV export | `toCsv`, `GET /reports/:key.csv` | `scenarios.test.ts` reports |

## 16. Workshop audit extensions (AUDIT_ADDENDUM)

| Requirement | Code | Test |
| --- | --- | --- |
| AUD-1.1 Capacity-led slots | `intake-service.ts` (`capacityLedSlots`), `AppointmentsScreen` | Visual + capacity card |
| AUD-1.2 Appointment board with D5/D3/D1 | `appointments` table, `AppointmentsScreen` | Seed + UI |
| AUD-1.3 Four customer categories | `CustomerCategory`, `CUSTOMER_CATEGORY_LABELS` | Inward form |
| AUD-1.4 Fast-track arrival | `jobs.fast_track`, `createInward` | Seed + board badge |
| AUD-2.1 Plate scan and VIN scan | `GateScreen` (`runLookup` with source) | UI |
| AUD-2.2 Unified gate-to-advisor lookup | `lookup` endpoint | `GateScreen` |
| AUD-3.1 Four-side photos with linked observations | `saveWalkaround`, `WalkaroundModal` | `scenarios.test.ts` (4-photo requirement) |
| AUD-3.2 Advisor diagnostic test ride | `voc_records.test_ride_findings` | SC screen |
| AUD-3.3 Past declined recommendations | `vehicles.unsold_recommendations`, SC banner | Seed (every 7th vehicle) |
| AUD-3.4 Live parts stock at reception | `sap.getPart` shown in SC PDT panel | UI |
| AUD-4.1 Digital inspection checklist | `TECHNICAL_INSPECTION_TEMPLATE`, `InspectionModal` | Seed + UI |
| AUD-4.2 Line-item photo linking | `TechnicalInspectionItem.photoId`, `linkedPhotoIds` | Code |
| AUD-4.3 Visual customer approval card | `CustomerPhoneDrawer` approval sheet | UI |
| AUD-4.4 LMS guide quick link | `lmsLink`, LMS modal | UI |
| AUD-5.1 System bin master (no Excel) | `sap_parts` zone/rack/bin | `scenarios.test.ts` |
| AUD-5.2 Atomic return and job-card credit | `returnItem` | `scenarios.test.ts` |
| AUD-5.3 Min-stock auto-PO | `maybeRaiseAutoPo` | `scenarios.test.ts` |
| AUD-6.1 SMS and WhatsApp milestones | `notifications` channels, `renderTemplate` | Customer drawer |
| AUD-6.2 Attached artifacts | `attachmentKind`, `attachmentRef` | Customer drawer |

## 17. Required scenario tests (BUILD_SPEC §20)

| Scenario | Test |
| --- | --- |
| 1 Assisted visit to handover | `scenarios.test.ts` -> "walks a new job from inward to a closed handover" |
| 2 Self-input | `POST /public/job/:token/voc` token flow (route) |
| 3 Partial spare approval | `scenarios.test.ts` -> "issues only the approved item" |
| 4 Rework against high priority | `scenarios.test.ts` -> "pins rework after the active job" |
| 5 No technician, skill or bay | `scenarios.test.ts` -> "suggests the closest technician" |
| 6 MSD outage and replay | `scenarios.test.ts` -> "keeps working during an outage then delivers each message exactly once" |
| 7 Payment during MSD outage | `scenarios.test.ts` -> "captures the money but holds the gate pass" |
| 8 Missed PDT alerts | Delay flag + manager alert inbox |
| 9 Cross-centre access denied | `scenarios.test.ts` -> "refuses a command from a user of another centre" |
| Concurrent allocation | Database unique index on live bay reservations |
| Duplicate commands | `workflow.test.ts` -> idempotent replay |
| Timeout after MSD success | `scenarios.test.ts` -> "does not duplicate when MSD succeeded but the response timed out" |
| Cancellation during work | `msdCancelled` releases bay and pauses timers |
| Reassignment with queued offline actions | Reassign pauses tasks; queued actions stay visible |
| Same-input repeat runs of both engines | `engines.test.ts` determinism (allocation and PDT) |

## 18. Definition of done for this prototype

| Gate | Status |
| --- | --- |
| Format, lint, type check, tests and build pass | `npx tsc --noEmit`, `npm test`, `npm run build` all pass |
| Allowed and refused cases tested | 68 tests across 3 files |
| Cross-centre access tested | `scenarios.test.ts` |
| Loading, empty, error and sync-pending states handled | Every screen has loading, empty and error branches |
| Demo runs from a clean clone with one documented command | `npm install && npm run dev` |
| Anything not verified is reported | See `docs/QUESTIONS.md` and the README "what is faked" section |
