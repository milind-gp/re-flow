# BUILD_SPEC.md: Smart Workshop behaviour specification

**Status: DRAFT. For DEMO work only. Not approved by Royal Enfield.**

This fills in behaviour that the PRD leaves open. Tags:
- **[TEMP]** a temporary default chosen to unblock building
- **[SAMPLE]** a made-up value or data item, never a real business rule
- **[ASSUMED]** a guess about an external system

Keep every [TEMP] and [SAMPLE] value in versioned settings or seed data.

## 1. Core rules
1. MSD owns master data, job cards, estimates, prices, stock, invoices and committed PDT.
2. A job has one `stage`, zero or more `blockers`, and zero or more `flags`.
3. Only the workflow module changes them. Each command carries actor, centre, job,
   expected job version and idempotency key.
4. A repeated key returns the first result. A stale version is refused.
5. Each accepted command writes the change, an audit event and any outbox message in one transaction.
6. An automatic process never changes a committed PDT or an assigned job's technician.
7. External actions are shown as pending until confirmed.

## 2. Job lifecycle

Stages: `INWARD, PRE_WASH, WAITING_FOR_ASSIGNMENT, ASSIGNED, IN_PROGRESS,
READY_FOR_FQI, FQI_IN_PROGRESS, FQI_REWORK, POST_WASH, READY_FOR_DELIVERY,
READY_FOR_HANDOVER, CLOSED, CANCELLED`

| Command or event | From | To | Actor | Conditions and effects |
| --- | --- | --- | --- | --- |
| requestInward | none | INWARD | Security | Photo and registration number. One open inward per vehicle per centre. Pending until MSD returns a token. |
| jobCardReady | INWARD | PRE_WASH or WAITING_FOR_ASSIGNMENT | System | MSD job card linked. Apply wash rules (section 7). |
| startPreWash | PRE_WASH | PRE_WASH | Washing Supervisor | Records start. |
| completePreWash | PRE_WASH | WAITING_FOR_ASSIGNMENT | Washing Supervisor | Wash started; after photo present [TEMP]. |
| assign | WAITING_FOR_ASSIGNMENT | ASSIGNED | System, Floor Manager, Works Manager | System from M5 only. Manual assignment needs a reason. |
| reassign | ASSIGNED, IN_PROGRESS, FQI_REWORK, or any stage with open tasks | ASSIGNED, or FQI_REWORK if in a rework cycle | Floor Manager, Works Manager | Reason required. Stop old timer. Keep completed tasks and history. |
| unassign | ASSIGNED | WAITING_FOR_ASSIGNMENT | Floor Manager, Works Manager | Reason required. Release bay reservation. |
| startTask | ASSIGNED, FQI_REWORK, IN_PROGRESS | IN_PROGRESS | Assigned technician | Task approved; no blocking item prevents it; bay held if bays are mapped; no other running timer. |
| pauseTask | IN_PROGRESS | IN_PROGRESS | Technician, System at shift end | Reason required. Add PAUSED if no task is running. |
| completeTask | IN_PROGRESS | IN_PROGRESS or READY_FOR_FQI | Assigned technician | READY_FOR_FQI when all approved tasks are done, no recommendation awaits approval and every spare item is terminal. Release bay when all tasks are done. |
| startFqi | READY_FOR_FQI | FQI_IN_PROGRESS | FQI Inspector | Records start; opens a new inspection cycle. |
| passFqi | FQI_IN_PROGRESS | POST_WASH or READY_FOR_DELIVERY | FQI Inspector | Checklist complete. Required test ride complete. |
| rejectFqi | FQI_IN_PROGRESS | FQI_REWORK | FQI Inspector | Reason required. Add rework task for original technician, next after active job. If unavailable, keep them assigned, flag and alert Floor Manager. |
| startPostWash | POST_WASH | POST_WASH | Washing Supervisor | Records start. |
| completePostWash | POST_WASH | READY_FOR_DELIVERY | Washing Supervisor | Wash started; after photo present [TEMP]. |
| closureConfirmed | READY_FOR_DELIVERY | READY_FOR_HANDOVER | System | appPayments ON: MSD confirms closure and gate pass is issued. |
| handOver | READY_FOR_HANDOVER | CLOSED | SC records handover; Security verifies pass | Both needed. |
| handOverWithoutAppPass | READY_FOR_DELIVERY | CLOSED | SC | appPayments OFF (M1-M6): MSD closure confirmed and handover recorded. |
| msdCancelled | any open stage | CANCELLED | System | Stop timers and wash/FQI work; release bay and queue; open spare reversal items; flag payments for review. |

Any pair not in this table is refused. If MSD reports closure or another change
that does not fit the current stage, record it and send the job to review. Do not force the stage.

Clarification: a task finished while other tasks remain keeps the job IN_PROGRESS.
If a spare or approval stays open after all tasks are done, the job stays IN_PROGRESS
with a blocker, and moves to READY_FOR_FQI when the last item becomes terminal.

### Blockers
`WAITING_FOR_SPARE, WAITING_FOR_SPARE_APPROVAL, WAITING_FOR_SPARE_ALLOCATION,
WAITING_FOR_BAY, PAUSED`

Board shows the first active blocker in that order, otherwise the stage. A spare item
marked non-blocking creates no blocker but still prevents READY_FOR_FQI until terminal.
Sync blocker changes to MSD too, including Waiting for Spare.

### Flags
`DELAYED, PDT_CHANGED, MANUAL_CONFIRMATION_NEEDED, HEALTH_CARD_MISSING,
SYNC_PENDING, SYNC_FAILED, REVIEW_REQUIRED, TECHNICIAN_UNAVAILABLE`

### Milestone notes
- M2 includes `assign` by the Floor or Works Manager. Keep bayMappingEnabled false until M3.
- Reassignment and priority controls arrive in M3.
- Before M4, jobs may stop at READY_FOR_FQI.

## 3. Service Consultant ownership [TEMP]
1. Use the SC from MSD if one is supplied.
2. Otherwise, the SC who starts assisted VoC capture owns the job.
3. Self-input jobs stay in the centre queue until an SC claims one. Alert checked-in SCs.
4. Only the Works Manager changes an existing owner.

## 4. Permissions
V = view, A = act. Every permission is limited to the user's centre.

| Action | Sec | SC | Tech | Floor | Parts | Wash | FQI | Works |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Create inward | A | | | | | | | |
| Capture or review VoC | | A | V own | V | | | V | V |
| View jobs | gate only | own + centre queue | own | all | linked to spares | wash queue | FQI queue | all |
| Run tasks, timers, media | | | A own | | | | | |
| Correct labour time | | | | A | | | | A |
| Raise recommendation or spare request | | | A own | | | | | |
| Structure spare request | | | | A | | | | |
| Quote, allocate, issue spares | | | | | A | | | |
| Record customer approval | | A own | | | | | | |
| Confirm part pickup | | | A own | | | | | |
| Wash actions | | | | | | A | | |
| FQI and test ride | | | | | | | A | |
| Assign, reassign, change priority | | | | A | | | | A |
| Manage bays | | | | A | | | | A |
| Accept, override, re-open PDT | | A own | | | | | | |
| Payment and handover | | A own | | | | | | |
| Verify gate pass | A | | | | | | | |
| Reassign SC | | | | | | | | A |
| Users, roles, centre settings | | | | | | | | A |
| Dashboard | | V | | | | | | V |
| Reports; revenue | | | | | | | | V |

SC dashboard shows no revenue [TEMP]. A user cannot raise their own role.
Platform Admin onboards centres and first Works Managers, and manages integrations.
All staff can check in, check out and set their own availability.

## 5. Login [TEMP, G13]
Demo: pick a seeded user. This must be impossible to enable in production.
Define an `AuthProvider` interface so single sign-on can replace it. On shared
devices, require explicit user switching and never mix queued offline actions between users.
Do not build production password recovery until the login method is decided.

## 6. Settings (per centre, versioned)
All values below are [SAMPLE].

| Key | Value |
| --- | --- |
| timezone | Asia/Kolkata |
| workingHours | Mon-Sat 09:00-18:00 |
| shifts | one, 09:00-18:00, break 13:00-13:30 |
| appPayments | false |
| autoAllocation | off, shadow, or on; default off |
| pdtMode | off, shadow, or visible; default off |
| bayMappingEnabled | true |
| releaseBayOnSpareRequest | false |
| preWashSkipCount | 10 for the 10-bay sample centre; 0 otherwise |
| maxOpenJobsPerTechnician | 5 |
| maxJobsPerShift | no limit |
| pdtChangeAlertMinutes | 30 |
| stageDelayThresholdMinutes | 60 |
| queueWaitThresholdMinutes | 120 |
| overrideDeviationFlagMinutes | 120 |
| approvalTurnaroundMinutes | 60 |
| reworkEstimateMinutes | 45 |
| fittingDefaultMinutes | 30 |
| preWash / postWash / fqi / testRide / billing minutes | 20 / 30 / 20 / 20 / 15 |
| bufferMinutes | Scheduled 30, Repair 60, Breakdown 90 |
| historyMinSamples | 30 |
| escalationEnabled / timeout | false / 30 min |
| vocLinkExpiryHours | 48 |
| photoMaxMB / videoMaxMB / voiceMaxSeconds | 10 / 100 / 180 |
| mediaRetentionDays | not set: delete nothing automatically in demo |

## 7. Wash rules [SAMPLE, G3]

| Job type | Pre-wash | Post-wash |
| --- | --- | --- |
| Scheduled Service | yes | yes |
| Repair | no | yes |
| Breakdown | no | no |

Skip count applies to the first N inward arrivals per local day, counted in inward-time
order, excluding duplicates and cancellations. Vehicles received after the previous
closing time join the count at opening, earliest first. A skip affects pre-wash only.
Once a job has been routed, a later cancellation does not change its routing.

## 8. Priority, skills and queue

Default priority [SAMPLE]: Breakdown High; Repair Medium; Scheduled Service Low.
Floor or Works Manager may override with a reason.

Each operation needs `specialisation`, `minimumLevel` (Basic < Expert < Master),
`frtMinutes` and optional `bayCapability`. Job type and complexity inform these [SAMPLE].
**If a mapping is missing, never auto-assign.** Set MANUAL_CONFIRMATION_NEEDED.
If FRT is missing, PDT is CANNOT_ESTIMATE.

Queue order per technician: active job; rework (earliest rejection first); then
priority; effective PDT ascending, empty last; job-ready time; job ID.
Effective PDT is committed, else recommended. A blocked job keeps its place, but the
technician may start the next unblocked job.

## 9. Allocation algorithm (version alloc-v1) [TEMP]
Process one job at a time per centre under a lock, in queue order without the technician key.

1. Eligible: technician in this centre, checked in, available, in shift, not on break,
   below capacity limits, with every required specialisation at the required level.
2. Simulate each eligible technician's queue with the new job inserted.
3. Rank by: can finish by effective PDT (yes first); earliest start; open work minutes;
   open job count; smallest excess skill level; technician ID.
   With no PDT, the first key is equal for all.
4. Assign the first. Store the input snapshot, rule version, ranking and reason text.
5. If available technicians exist but none has the skills, suggest the closest:
   fewest missing specialisations; smallest level shortfall; earliest start;
   workload; ID. Keep WAITING_FOR_ASSIGNMENT, flag manual confirmation, alert
   Floor Manager. A suggestion reserves nothing.
6. If nobody is available, keep waiting, alert once per waiting episode, and retry
   on check-in, availability, completion, capacity or skill changes.

If no one can meet the PDT, step 3 still picks the best; flag the risk and recalculate
the recommendation. High priority never interrupts active work.

**Shadow mode:** record decisions but change nothing.

### Bays [TEMP, PRD decision D23]
When bay mapping is on, require at least one compatible, non-blocked bay to exist
before assignment. Reserve a free one when the job is next for a technician with no
active work: lowest compatible bay code first. If none is free, add WAITING_FOR_BAY
and retry on release. A manual Floor Manager bay choice is allowed if compatible.
Never allow two live reservations for one bay. Enforce this in the database.

## 10. PDT algorithm (version pdt-v1) [TEMP]
Pure function of snapshot, rule version and current time.

1. Operation minutes = FRT x history factor. Factor = median actual/FRT for that
   operation at that centre if clean samples >= historyMinSamples, else 1.
   Exclude corrected, cancelled and rework labour.
2. For a new job, place it last within its priority (it has no PDT) and use section 9
   to pick a provisional technician. Run one pass only; do not iterate. After a
   recommendation exists, re-sort queues and flag other jobs whose results change.
3. Simulate technician and bay time within shifts, breaks and capacity limits.
4. Dependencies: pending approval = now + approvalTurnaroundMinutes; if overdue,
   now + the same value and mark PROVISIONAL. Unavailable part = ETA + fitting.
   ETA and customer approval use calendar time. Work resumes in working time.
5. Add remaining downstream stages: duration plus work ahead divided by available
   staff or capacity. Add the job-type buffer.
6. Round up to 15 minutes. Move any result outside delivery hours into working time.
7. Return `OK`, `PROVISIONAL` or `CANNOT_ESTIMATE`, value (empty for the last),
   missing items, and factors: workload, spares or approvals, and complexity.

Insurance or service approval is a manually entered expected time [TEMP].
Missing ETA or no eligible technician means CANNOT_ESTIMATE.

**Commitment:** only the owning SC accepts, overrides or re-opens. Override and
re-open need a reason. Store every version. Commitment is pending until MSD confirms.
If MSD reports a different committed value, use MSD's and flag review.

**Delayed:** committed time has passed without handover, or recommended exceeds
committed by more than pdtChangeAlertMinutes, or a stage or queue threshold is
breached. Alert once per delay episode. Never send the customer an uncommitted time.

## 11. Spares and additional work

Item states: `REQUESTED -> STRUCTURED -> QUOTED -> APPROVED | REJECTED`
then `APPROVED -> ALLOCATED -> ISSUE_PENDING -> ISSUED -> PICKED_UP`.
Other states: `CANCELLED, RETURN_PENDING, RETURNED`.
Terminal: REJECTED, PICKED_UP, CANCELLED, RETURNED.

- A voice request starts as one placeholder; the Floor Manager creates the items.
- STRUCTURED needs description or part number, quantity and blocking yes/no.
- QUOTED needs price from MSD, and availability or ETA.
- Approval records channel, time, SC, quoted price, quantity and ETA.
- A price or quantity change returns the item to QUOTED. After issue, reverse it first.
- An ETA change keeps approval, alerts the SC and recalculates PDT.
- A failed issue call never shows ISSUED.
- A wrong part goes to RETURN_PENDING and creates a replacement item.

Blockers from blocking items: before approval = WAITING_FOR_SPARE_APPROVAL; approved but
unavailable = WAITING_FOR_SPARE; approved and available but not picked up =
WAITING_FOR_SPARE_ALLOCATION.

Additional work: `PENDING_APPROVAL -> APPROVED | REJECTED`. It cannot start before
approval. Labour-only work skips spare checks.

## 12. Quality
Checklist templates are versioned by job and vehicle type [SAMPLE items only].
Each item: pass, fail or not applicable; fail needs remarks. Test ride is mandatory
for the SAMPLE types "Breakdown" and complaint categories "Brakes" and "Engine".
Require OUT KM before the ride and IN KM >= OUT KM. Flag more than 20 km [SAMPLE].
A missing health card can be reported with a reason; blocking is a setting, default off.

**Voice-to-text is required for general FQI remarks** (source 5.1). Build a
`SpeechToTextAdapter` with a fake for the demo. Keep audio and editable text, with
typing as fallback. Do not use any real speech service, including a browser's
built-in recognition, without approval (B12).
Spare voice requests are transcribed manually by the Floor Manager.

## 13. VoC self-input
Self-input starts when the centre is closed or no SC is checked in.
Token: random, at least 128 bits, stored only as a hash, one job, expiring,
rate-limited, one successful submission. Show masked vehicle number and centre name only.
A new link goes only to the number held in MSD, sent by MSD.
Fake mode shows the link in a developer inbox.

## 14. Payment (M7, sandbox or fake only)
Attempt: `CREATED -> PENDING -> SUCCEEDED | FAILED | EXPIRED`.
One active attempt per invoice. Amount comes from MSD. Verify callback signature,
amount, currency, merchant and reference. Process each gateway event once.
A late success overrides an earlier failed or expired view and goes to review if
another attempt exists. Success with no MSD confirmation = closure pending:
keep receipt, retry, block new charges and hold gate pass.
If the invoice changes, cancel or reconcile the old attempt first.
Gate pass: random, single use, tied to job and vehicle, revocable with reason.
No cash or manual "paid" action. Other settlements come only from MSD status.

## 15. Integration contracts [ASSUMED, replace after B1]

```ts
interface MsdAdapter {
  // reads
  getJobCard(ref): JobCard                 // includes customer, vehicle, estimate, VoC, operations, SC?, committedPdt?
  listChangesSince(cursor): ChangeBatch
  getPartInfo(ref): PartInfo               // price, stock
  getHealthCard(ref): HealthCard | null
  getInvoice(ref): Invoice | null
  // writes: each takes an idempotencyKey
  createInward(input): { token, inwardRef }
  saveVoc(input); saveStatus(input); saveLabourEvent(input)
  saveAssignment(input); saveBay(input): Result | Unsupported
  createAdditionalWork(input); saveSpareRequest(input); saveSpareApproval(input)
  issuePart(input); saveMediaRef(input); saveQcResult(input)
  saveRecommendedPdt(input); commitPdt(input); sendCustomerNotification(input)
  updateInvoicePayment(input); closeJobCard(input)
}
```
Return `confirmed`, `retryable_error` or `rejected`. After a timeout, treat the result
as unknown: retry with the same key or look it up. Real MSD may not support this key;
verify this in B2.

Retry delays [TEMP]: 5s, 30s, 2m, 10m, then hourly; to the support queue after 24h.
Send in order per job; one failed job must not stop others.

The fake MSD must offer switches for: latency, outage, rejection, timeout after success,
duplicate and out-of-order changes, external cancellation, and changed committed PDT.

Also create fake `PaymentAdapter`, `SpeechToTextAdapter`, `MessageAdapter` and
`MediaScanner`. Show a visible DEMO label whenever any fake is active.

## 16. Offline
Queue only notes, media, checklist answers and timer actions. Send in order with
device time and idempotency key. Server records its own time too. Flag clock
differences over 5 minutes [SAMPLE]. If the server refuses a queued action (for
example after reassignment), keep it visible for review; never drop it silently.
Show "saved on this device" separately from "saved to server" and "confirmed by MSD".
Stage-changing results appear only after the server accepts them.

## 17. Attendance and alerts
Login plus first check-in starts availability. Logout, check-out, break or shift end
ends it. A lost connection does not. On unavailability, keep assignments, flag
impacted jobs and alert the Floor Manager. Pause running timers at logout, check-out,
break or shift end. No geofencing in M0-M7.

Alert recipients follow PRD section 10. In-app inbox is the record; push is extra.
One event creates one alert per recipient. Acknowledgement is an explicit tap.

## 18. Reports [needs sign-off before M6, G12]
Do not invent final formulas. Proposed for review:
- PDT adherence: handover <= committed PDT; show first and latest commitment
- TAT: inward to handover
- FQI first-pass rejection: jobs rejected in cycle 1 / jobs completing cycle 1
- Bay utilisation: billable bay hours / available bay hours
- Efficiency: FRT earned / actual labour time
- Billable hours and revenue: source must be confirmed in MSD

## 19. Seed data [SAMPLE]
Two fictional centres, to test isolation: one with 10 bays, one with 4. Each role in
each centre; at least 8 technicians with mixed skills in the larger one. At least 20
operations, 3 job types, 2 checklists and jobs in every stage. Use obviously fake
names, phone numbers and registration numbers. No Royal Enfield logos.

## 20. Required scenario tests

| PRD scenario | First passes at |
| --- | --- |
| 1 Assisted visit to handover | M4 (no app payment) |
| 6 MSD outage and replay | M1 (engine), M4 (full) |
| 9 Cross-centre access denied | M0, then every milestone |
| 3 Partial spare approval | M3; PDT change at M5 |
| 4 Rework against high priority | M4; automatic assignment at M5 |
| 5 No technician, skill or bay | M5; manual paths M3 |
| 2 Self-input | M6 |
| 8 Missed PDT alerts | M6 |
| 7 Payment during MSD outage | M7 |

Also test: concurrent allocation, duplicate commands, timeout after MSD success,
cancellation during work, reassignment with queued offline actions, and
same-input repeat runs of both engines.
