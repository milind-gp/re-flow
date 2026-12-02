# Royal Enfield Smart Workshop: Solution PRD

Draft for review · Nov 27, 2026 · @Milind

## 1. Summary and scope

Build Smart Workshop as a role-based web app that runs workshop-floor execution on top of the existing DMS (MSD). MSD stays the system of record. Smart Workshop owns real-time workflow, allocation, delivery-time recommendations and floor visibility. Section 2 lists the requirement conflicts to resolve before design sign-off.

**Problem to solve.** The source requirements aim to improve efficiency, transparency and data-driven decisions in service centres. In practice, the product must show where each motorcycle is, who has it, what is blocking it and when it will be ready. This framing is our reading and needs validation at pilot sites.

### Goals and success measures

The source sets no targets. Capture a baseline at pilot sites before go-live, then agree targets.

| Goal | Measure | Definition |
| --- | --- | --- |
| Deliver on time | PDT adherence | Jobs delivered by the committed PDT ÷ jobs delivered |
| Shorten service | Turnaround time (TAT) | Vehicle inward to handover, median and 90th percentile |
| Use capacity | Bay utilisation | Billable bay hours ÷ available bay hours |
| Use people | Technician productivity | Billed hours ÷ available hours |
| Remove waiting | Spare approval ageing | Time from spare request to customer decision |
| Get it right first time | FQI rejection rate | Jobs rejected at first FQI ÷ jobs inspected |
| Drive adoption | Live-tracked jobs | Jobs with every stage recorded in the app at the time it happened |
| Trust the integration | Sync health | MSD updates delivered within the agreed time, and failures left open |

### Scope

**In scope:** vehicle inward and Voice of Customer (VoC), job execution, spares, washing, Final Quality Inspection (FQI), delivery and payment, bays, auto-allocation, Promised Date & Time (PDT), management controls, reports, attendance and notifications.

**Out of scope:** replacing the DMS, or becoming the master for customers, vehicles, estimates, prices, stock or invoices. Machine-learning allocation is also excluded, because the source requires rule-based, repeatable results.

**Assumptions:** MSD is the DMS, likely built on Microsoft Dynamics (to confirm). It can expose APIs for every read and write in section 11. One primary technician owns a job in release 1.

## 2. Decisions needed before sign-off

The source requirements conflict or stay silent in the places below. The rest of this PRD assumes each proposed resolution until Royal Enfield decides otherwise. § numbers refer to the source document.

### Blocking: these change the design

| ID | Issue in the source | Proposed resolution |
| --- | --- | --- |
| D1 | Status names differ across §1.2, §4.1, §6.1, §10.5, §11.5, §11.9 and §13. | Use one primary stage, plus separate blocker and flag fields (section 5). |
| D2 | §10.1 requires allocation with no manual step. §7.1 and §10.5.2 require manual actions. | Auto-assign by default. Skill mismatch, technician unavailability and manual override are the exceptions. |
| D3 | §10.1 mentions job cards created in Smart Workshop. The summary says the DMS creates them. | Smart Workshop only requests the inward record. MSD creates and numbers both inward records and job cards. |
| D4 | §9.2 and §11.5 recalculate PDT automatically. §11.6 locks the committed PDT. §11.9 says to extend it. | Recalculation changes only the recommended PDT. A committed PDT changes only when a Service Consultant (SC) re-opens and commits it. |
| D5 | Allocation uses PDT (§10.2), and PDT uses allocation feasibility (§11.4). | Simulate the queue to get a recommended PDT and provisional technician. Allocate against the committed PDT, or the recommendation until commitment. |
| D6 | Rework goes next (§5.4), high priority goes to the top (§10.5.4), and the queue sorts by priority and PDT (§10.4). | Order: active job, then rework, then High, Medium and Low. Sort each priority by PDT. Never interrupt the active job. |
| D7 | §10.4 updates queues dynamically. §10.6 forbids changing existing assignments. | Queues may re-sequence. A job's technician changes only through the Floor Manager or Works Manager. Waiting, unassigned jobs may be auto-assigned. |
| D8 | §1.2 places Washing before FQI. §4.1 sends post-wash jobs straight to Ready for Delivery. | Default: pre-wash, service, FQI, post-wash, delivery. Confirm the real shop-floor order. |
| D9 | §6.1 uses Dealer UPI with a gateway callback. §12 offers two payment routes. | Use per-dealer merchant accounts through a payment gateway. Start at the service desk. Add the RE owner app later through the same payment service. A static UPI QR is not enough. |
| D10 | The sender of customer messages is undecided in §1.3. §9.2, §11.7 and §15 also overlap. | MSD sends all customer SMS. Smart Workshop sends staff alerts and passes events and secure links to MSD. |
| D11 | The request is for a web app, but §3.1 names a mobile application. | Build an installable, responsive web app (PWA). Revisit native apps only if pilot tests of push, audio, camera or location fail. |
| D12 | §6.1 closes the MSD job card on payment, before handover. | Close the MSD job card on payment. Smart Workshop then tracks Ready for Handover and Delivered. |
| D23 | §10.2 checks bays before assigning, and §10.5.3 holds allocation without one. Reserving bays for every queued job would block them early. | Require a compatible bay to exist, then assign to the queue. Reserve a free bay when the job reaches the front; otherwise show Waiting for Bay. This departs from a strict reading, so confirm it. |

### Business rules still missing

| ID | Question | Proposed default |
| --- | --- | --- |
| D13 | Who sets High, Medium or Low priority (§10.2)? | Rules by job type and complaint. Floor or Works Manager can override with a reason. |
| D14 | The 10-bay wash skip (§4.1) says nothing about other workshop sizes or later washing. | Make the skip count configurable per centre (10 for a 10-bay shop). Skip only the pre-wash. |
| D15 | Who may approve cash, card, warranty, free-service, insurance or zero-value closure? | Record the MSD-confirmed settlement. Never mark it paid by hand without MSD confirmation. |
| D16 | §1.3 does not separate a closed workshop from absent SCs. | Use self-input when the centre is outside working hours or no SC is checked in. |
| D17 | Does a missing health card block FQI (§5.5)? | Let the inspector report it and continue with a reason. Make blocking configurable. |
| D18 | §3.1 asks the Floor Manager to transcribe voice. Manual or automatic? | Manual in release 1, with the audio beside the form. Add speech-to-text drafts later. |
| D19 | §3.2 has the Parts Manager enter cost. This could duplicate DMS pricing. | Pre-fill price and stock from MSD. Allow edits only if MSD rules permit, and audit them. |
| D20 | §2.3 and §5.5 end in empty bullets. | Confirm that no requirement was lost. |
| D21 | Insurance approval appears only in §11.3.3. | Treat it as a PDT delay input. Do not build an insurance workflow without requirements. |
| D22 | §11.9 asks for alerts inside the DMS screens. | Alert in Smart Workshop. Treat DMS screen changes as a separate MSD work item. |

## 3. Users, roles and permissions

Each user gets a home screen built around their next action. Access is limited to assigned service centres and enforced on the server.

| Role | Main jobs in the app | Primary device (assumed) | Key limits |
| --- | --- | --- | --- |
| Security | Capture entry photo and registration number, start inward, verify gate pass | Phone | No pricing or customer history |
| Service Consultant (SC) | Capture VoC, commit PDT, get spare approval, collect payment, hand over | Tablet or desktop | Own jobs, plus the centre queue |
| Technician | View jobs and bay, start, pause and complete, add media, raise repairs and spares | Phone | Own jobs only |
| Floor Manager | Set up bays, handle exceptions, reassign, structure spare requests | Tablet or desktop | One centre |
| Spare Parts Manager | Check stock and cost, set ETA, allocate parts and bins | Desktop | Spare queue and linked job details |
| Washing Supervisor | Run the wash queue, capture photos | Phone | Washing jobs only |
| FQI Inspector | Checklist, test ride, odometer, pass or reject | Tablet or phone | Inspection queue |
| Works Manager | Manage users and settings, oversee jobs, reassign, escalate, view reports | Desktop | All activity in the assigned centre |
| Customer | Submit VoC through a secure link; receive messages and pay | Own phone | No login; one job per link |
| Platform Admin (new) | Onboard centres and first Works Managers, manage integrations and global defaults | Desktop | Central team; all admin actions audited |

Security and Platform Admin are not in the §8.1 role list, but the product needs both. We treat the "Parts Executive" in §15 as the Spare Parts Manager, pending confirmation.

**Permission rules**

- The Works Manager creates, activates and deactivates users, and assigns roles within one centre (§8.1).
- Only the Floor Manager and Works Manager change technicians or job priority (§10.7). Every change needs a reason.
- Only the Works Manager reassigns the SC on an active job (§8.2).
- Allocation rules, skill levels and categories are editable only by authorised roles (§10.10). By default, that is the Works Manager within central limits.
- Revenue is visible to the Works Manager only. §13 gives SCs the dashboard, so confirm whether they should see revenue.

## 4. Proposed solution and architecture

We propose one installable web app (PWA), one workflow platform and one integration service that is the only route into MSD. Release 1 should be a modular application with a separate integration worker. This is simpler to run than many microservices.

Architecture (diagram in text): the role-based web app (PWA, including customer secure-link pages) calls the Smart Workshop platform. The platform holds access control, the workflow API, the workflow, allocation and PDT engines, spares, notifications, operations, the database and audit log, and private media storage. Its integration service is the only route to MSD and also connects to the payment gateway.

Only the integration service talks to MSD, so retries, errors and reconciliation sit in one place.

| Principle | What it means in the product |
| --- | --- |
| MSD is the record | Masters, job cards, estimates, invoices, approvals and committed PDT are confirmed in MSD. Smart Workshop keeps working copies. |
| Floor work continues if MSD is slow | The app saves each floor action, queues the MSD update and shows its sync state. Payment closure waits for confirmation. |
| One state engine | Screens cannot set stages directly. They send actions that the server validates and audits. |
| Explainable rules | Allocation and PDT are rule-based, versioned and show their reasons. |
| Configure by centre | Hours, shifts, bays, skills, priority rules, thresholds, wash rules and checklists are settings. |

### Design choices

- **App:** large touch targets, few taps and local-language readiness. Camera and microphone use browser permissions.
- **iPhone alerts:** web push works on iOS and iPadOS 16.4+ only for [web apps added to the Home Screen](https://webkit.org/?p=13878). The user must also grant permission. Make installation part of onboarding, and keep an in-app alert inbox.
- **Weak connectivity:** keep recently viewed jobs readable. Queue notes, media, checklists and timer actions with device and server times. Approvals, assignments and payments need a live connection.
- **Live screens:** push changes to open boards, with periodic refresh as a fallback.
- **Suggested building blocks:** a TypeScript web front end, a relational database, a durable job queue, private object storage and India-region hosting. Follow Royal Enfield's technology standards where they differ.

## 5. Job lifecycle and state model

Each job has one primary stage, any number of open blockers and separate warning flags (D1). A job can then be In Progress while a spare awaits approval, without losing either fact. When work stops, the board shows the blocker as the status.

Lifecycle (diagram in text): the full transition table is in BUILD_SPEC.md section 2.

### Stage rules

| Stage | Entered when | Who moves it on |
| --- | --- | --- |
| Inward | Security starts inward and MSD returns a reference | SC or customer completes VoC; job card is linked |
| Pre-wash | Wash rules require it | Washing Supervisor |
| Waiting for Assignment | Job card is ready but not yet assigned; stays while no technician fits or confirmation is pending | System or Floor Manager |
| Assigned | Technician is chosen and the job is queued | Technician starts |
| In Progress | First task starts | Technician completes all tasks |
| Ready for FQI | All required tasks are complete and no spare request is open | FQI Inspector starts |
| FQI in progress | Inspector starts; start time is recorded | Inspector passes or rejects |
| FQI Rework | Inspector rejects with reasons | Original technician starts rework, then returns it to FQI |
| Post-wash | FQI passes and wash applies | Washing Supervisor; without a wash, the job skips ahead |
| Ready for Delivery | Quality and wash steps are complete | SC collects payment or records settlement |
| Ready for Handover | MSD confirms closure and a gate pass exists | SC hands over; Security verifies the pass |
| Closed | Vehicle has left | Final stage |
| Cancelled | MSD reports cancellation | Final stage; releases queue, bay and reservations |

### Blockers and flags

- **Blockers:** Waiting for Spare Approval, Waiting for Spare Allocation, Waiting for Spare (with ETA), Waiting for Bay and Paused (with reason).
- **Flags:** Delayed, PDT changed, Manual confirmation needed, Health card missing, Sync pending and Sync failed.
- **Task states:** Not started, Active, Paused and Completed. These are separate from job stages.

**Every transition** records previous and new state, time, actor, assignee and reason where required. It queues an MSD update and raises an event. The notification engine decides which roles receive a push (§1.2, §15). This avoids sending every change to everyone.

## 6. Functional requirements: intake, technician and spares

These modules take a motorcycle from the gate to completed repair. Items marked "added" are needed for the workflow but are not in the source.

### 6.1 Job card sync and vehicle intake

| ID | Requirement | Source |
| --- | --- | --- |
| INT-1 | Fetch job card, customer, vehicle, estimate (when applicable) and structured VoC from MSD. Show last sync time. | §1.1 |
| INT-2 | Sync every lifecycle change to MSD. MSD wins on record data. | §1.1, §1.2 |
| INT-3 | Security captures a vehicle photo and registration number. The app requests an inward record and shows the MSD token. | §1.3 |
| INT-4 | MSD sends the token SMS. In self-input cases, it includes the secure VoC link. | §1.3, D10 |
| INT-5 | Assisted flow: SC records VoC as text, with optional audio, and syncs it to the job. | §1.3.1 |
| INT-6 | Self-input flow: the customer submits text or voice, which links to the job. | §1.3.2 |
| INT-7 | Start self-input when the centre is closed or all SCs are absent. Otherwise use the assisted flow. | §1.3.3, D16 |
| INT-8 | Added: links expire, cover one job and show only minimal data. Customers can save once and request a new link. An SC reviews submissions. | Added |
| INT-9 | Added: handle duplicate inward, no matching vehicle, MSD outage and manual job-card linking. A temporary local token is labelled as unsynced. | Added |

**Accept when:** one gate entry creates only one MSD record, even after retries. A submitted VoC appears on the correct job. An expired link accepts nothing.

### 6.2 Technician execution

| ID | Requirement | Source |
| --- | --- | --- |
| TEC-1 | Show assigned jobs in queue order, with bay, tasks, VoC and PDT. | §2.1 |
| TEC-2 | Start, pause or complete a task. Starting it starts the labour timer. | §2.1 |
| TEC-3 | Sync start, pause and complete events to MSD. | §2.1 |
| TEC-4 | Added: one running timer per technician and a reason for every pause. Auto-pause at shift end; supervisors can correct time with an audit entry. | Added |
| TEC-5 | Capture photos and video, store them securely and link a media ID or URL to the job. Compress and resume uploads. | §2.2 |
| TEC-6 | Raise a repair recommendation. Create an additional-work line in MSD, marked pending customer approval, and open the spares flow. | §2.3 |
| TEC-7 | Added: support labour-only recommendations. These skip spare checks but still need price and approval. | Added |

**Accept when:** timer totals equal the active intervals in the event log. Pausing never loses time. Unapproved work cannot appear approved in MSD.

### 6.3 Spare parts workflow

1. **Technician:** requests parts by form or voice note (§3.1).
2. **Floor Manager:** converts the request into description or part number and quantity. Both an item identifier and quantity are mandatory (§3.1, D18).
3. **Parts Manager:** checks availability, confirms cost, marks unavailable items and enters ETA (§3.2).
4. **SC:** reviews cost and ETA, contacts the customer, then approves or rejects each item (§3.3).
5. **Parts Manager:** allocates approved items, assigns a bin to each, and marks them issued in MSD (§3.4).
6. **Technician:** receives the bin reference and confirms pickup. Pickup confirmation is an added step.

| ID | Requirement | Source |
| --- | --- | --- |
| SPR-1 | Track status per item, so approved items can proceed while others wait or are rejected. | §3.3 |
| SPR-2 | Sync the completed request and approval status to MSD. Show the bin in Smart Workshop. | §3.1, §3.3, §3.4 |
| SPR-3 | Notify at requested, cost and availability updated, approved or rejected, and ready for pickup. | §3.5 |
| SPR-4 | Added: record approval channel, time, SC, quoted amount and ETA. A price or quantity change requires new approval. | Added |
| SPR-5 | Added: handle cancellation, partial issue, wrong part, unused returns and delayed ETA. MSD controls stock reservation and reversal. | Added |
| SPR-6 | A spare request blocks the job only when work cannot continue. Bay release on request is configurable. | §7.3, added |

**Accept when:** unapproved items cannot be allocated. A failed MSD issue call never shows an item as issued.

## 7. Functional requirements: washing, FQI, delivery and payment

A job cannot be delivered until quality checks pass and MSD confirms financial closure.

### 7.1 Washing

| ID | Requirement | Source |
| --- | --- | --- |
| WSH-1 | Washing Supervisor sees the wash queue, then starts and completes each wash. | §4.1 |
| WSH-2 | Capture after photos. Before photos are optional. We propose making after photos mandatory. | §4.1 |
| WSH-3 | Sync start and completion to MSD. Route pre-wash jobs to technician work and post-wash jobs to delivery. | §4.1 |
| WSH-4 | The first N arrivals each day skip pre-wash and go straight to bays. N is 10 for a 10-bay centre; the rest follow the normal flow. | §4.1, D14 |
| WSH-5 | Added: count eligible arrivals from opening time, excluding duplicates and cancellations. Define how overnight vehicles count. | Added |

"Ready for Technician" in the source is shown after pre-wash as Waiting for Assignment or Assigned.

### 7.2 Final Quality Inspection

| ID | Requirement | Source |
| --- | --- | --- |
| FQI-1 | Show completed jobs. Run a configurable checklist, versioned by job and vehicle type. Keep the version used. | §5.1 |
| FQI-2 | Capture remarks and images for each inspection. General remarks support voice-to-text, with editable text. | §5.1 |
| FQI-3 | Record start and completion time. Sync approval or rework status to MSD. | §5.1 |
| FQI-4 | Offer a test ride. Require it by job-card type or complaint category. | §5.2 |
| FQI-5 | Capture OUT KM and IN KM. Block IN lower than OUT and flag unusual distance. | §5.3; validation added |
| FQI-6 | On rejection, require a reason. Return the job to the original technician, next after the active job. | §5.4, §10.5.6, D6 |
| FQI-7 | If that technician is unavailable, alert the Floor Manager for manual reassignment. | §10.5.5 |
| FQI-8 | Show the MSD health card when available. Detect and report a missing card. | §5.5, D17 |
| FQI-9 | Added: keep every inspection cycle. Measure first-pass rejection and repeat rework separately. | Added |

**Accept when:** a job needing a test ride cannot pass without both readings. Rejection places rework in the correct queue position.

### 7.3 Delivery, payment and closure

1. SC opens the final invoice fetched from MSD (§6.1).
2. The app creates a dealer UPI request for the exact invoice amount through the gateway.
3. The platform accepts success only from a verified server callback or gateway status check.
4. It creates a digital receipt and updates invoice status and amount in MSD.
5. MSD auto-closes the job card. The app then issues the gate pass and marks Ready for Handover.
6. SC hands over the vehicle. Security verifies the pass, and the job becomes Closed.

| ID | Requirement | Source |
| --- | --- | --- |
| PAY-1 | Handle success, failure and pending. A screenshot or browser redirect is never proof of payment. | §6.1; controls added |
| PAY-2 | Process duplicate callbacks once. Reconcile unresolved transactions and flag double payments for refund. | Added |
| PAY-3 | If payment succeeds but MSD fails, keep the receipt, retry safely and block another charge. Hold the gate pass until MSD confirms. | Added |
| PAY-4 | Issue a single-use gate pass with a QR code tied to vehicle and job. Allow audited cancellation. | §6.1; controls added |
| PAY-5 | Build one payment service for the service desk and, later, the RE owner app. | §12, D9 |
| PAY-6 | Record other settlement types only from MSD-confirmed status. | D15 |

**Confirm early:** dealer merchant onboarding, gateway choice, settlement accounts, refund ownership and which system issues the legal invoice.

## 8. Bay management and auto-allocation engine

The engine first rules out ineligible technicians, then ranks the rest in a fixed order. The same inputs and rule version give the same result (§10.3). This is clearer than a hidden weighted score.

### Bays

- The Floor Manager creates bays with code, capability, status and hours, and can allocate a job to a bay (§7.1).
- A live board shows free, reserved, occupied and blocked bays. Sync bay code and status to MSD where supported (§7.1, §7.3).
- Release a bay when technician work is completed. Release it on a spare request only if configured (§7.3).
- Proposed: queue jobs to technicians first. Reserve a bay when a job reaches the front, so waiting jobs do not hold bays.
- If a released job resumes, it must get a free bay again.

### When it runs

Run when a fetched or newly linked job becomes ready for allocation: operations are known and any pre-wash is complete (§10.1). Also retry unassigned jobs when a technician or bay becomes available.

### Selection rules

1. **Eligibility:** checked in, marked available, within shift and able to meet required skill. Skill levels are Basic, Expert and Master (§10.2). Job type and complexity inform the required skill, and per-shift capacity limits apply (§11.3.2, §11.3.4).
2. **Capacity:** compare estimated duration with remaining shift capacity. Use FRT first, then historical trends once data is reliable.
3. **Rank:** exact specialisation and sufficient level; can meet PDT; earliest available start; lowest active plus queued work in hours and job count; stable technician ID as the final tie-break.
4. **Avoid over-skilling:** between otherwise equal people, choose the lowest sufficient skill level. This is an added rule.
5. **Bay:** check capability and availability where bays are mapped before work is released.

**Job order:** High, Medium, then Low, with the earliest PDT first inside each. Balance jobs of equal priority across technicians (§10.4). Rework follows D6. Ties use job-ready time. Rebuild the queue order on job creation, completion or any status change.

### Exceptions

| Situation | System behaviour | Source |
| --- | --- | --- |
| No technician available | Mark Waiting for Assignment, notify Floor Manager, assign when a suitable person is free | §10.5.1 |
| No exact skill | Suggest the closest match. Floor Manager must approve or replace it | §10.5.2 |
| No bay | Hold, show Waiting for Bay, resume automatically | §10.5.3 |
| High-priority arrival | Place after active work and pinned rework. Give it to the next best-fit technician. Keep lower jobs in their relative order | §10.5.4, D6 |
| Technician unavailable after assignment | Keep assignment, show impacted jobs to Floor Manager, require manual reassignment | §10.5.5 |
| No technician can meet PDT | Choose the earliest feasible finish, flag risk and recalculate recommended PDT | Added |
| Two jobs compete for one slot | Process allocation one centre at a time to prevent double booking | Added |

### Controls and explanation

- Re-evaluation applies to new and still-unassigned jobs. It never silently moves an assigned job (§10.6, D7).
- Floor and Works Managers can change technician or priority. Log time, user, reason and before and after values (§10.7).
- Every assignment shows a plain-language reason covering skill, workload, availability and PDT fit (§10.8). Example: "Exact electrical match, available first, can meet PDT."
- Sync assigned technician to MSD. Allocation is decided in Smart Workshop and recorded in MSD (§10.9).
- Priority rules, skill matrix and categories are versioned settings. Only authorised roles can change or override them (§10.10).
- Log decisions, rule version, input snapshot, overrides and exceptions with time, actor and details (§10.11). System actions use a named system actor.

## 9. PDT recommendation engine

The PDT engine simulates when the work can really start and finish, using working hours and live constraints. This section merges §9 and §11, which cover the same feature.

### Inputs

| Group | Inputs |
| --- | --- |
| Job | Type (scheduled service, repair, breakdown), complexity, operations, FRT, added work, FRT versus actual history |
| Workshop | Active and queued load, bay occupancy, technician availability, skills, shifts and capacity limits |
| Spares and approvals | Part availability and ETA; parts, insurance and service-approval turnaround |
| Downstream | Washing, FQI, test ride and billing queues and durations (added) |

### Calculation

1. Estimate each operation from FRT. Apply centre-level actual-time history only when enough clean samples exist.
2. Simulate technician and bay queues using the same ranking rules as allocation (D5).
3. Wait for the latest dependency: technician, bay, parts or approval. Allow valid parallel work.
4. Count only working time, shifts and capacity limits. Parts ETA and customer approval may use calendar time.
5. Add wash, FQI and billing time, plus a configurable buffer by job type. The buffer should be realistic without excessive padding (§11.4).
6. Return a date and time with reasons: workload, spare delays and job complexity.

If an operation time or part ETA is unknown, show **Provisional** or **Cannot estimate** with the missing item. Do not invent a precise promise.

Generate a recommendation as soon as the job card is fetched (§11.2). If operations are incomplete then, mark it provisional and refresh it.

### Recalculation and commitment

| Trigger or action | Result |
| --- | --- |
| Added work, spare request, scope change, new ETA | Recalculate the recommendation |
| Waiting state, queue delay, rework or stage over threshold | Recalculate; alert SC if change exceeds threshold |
| Part unavailable | Extend recommendation from ETA plus fitting and remaining steps; show Waiting for Spare |
| SC accepts | Commit it without change |
| SC overrides | Require a reason code or text |
| After commitment | Lock the value; SC must explicitly re-open it to commit a new one |
| PDT is missed or planned slippage crosses threshold | Flag Delayed; alert SC and Works Manager; create a new recommendation |

A new recommendation never overwrites the committed time (D4). The SC sees a "PDT changed" flag and can accept or override it.

### Records and customer messages

- Sync recommended and committed PDT as separate MSD fields. MSD's committed value drives customer messages, reporting and KPIs (§11.7).
- MSD sends the first confirmation. It also sends revisions committed by the SC (§9.2, D10).
- §11.7 also allows messages when a change crosses a threshold. We propose never sending an uncommitted time; an alert prompts the SC to commit it.
- Log the notification trigger and delivery status returned by MSD.
- For each revision, keep job, old and new value, event, reason, user and time (§11.5, §11.9.4).
- Store recommendation-to-commitment difference in hours or days. Flag it above the configured threshold.
- Measure adherence against both the first and latest committed PDT. This added measure stops revisions from hiding delays.

**Accept when:** the same snapshot gives the same recommendation. No automatic event changes a committed PDT. Every recommendation shows its reasons.

**Rollout:** run in shadow mode first. Compare recommendations with actual completion and SC promises before showing them as the default.

## 10. Management, dashboards, attendance and notifications

Managers should see exceptions first, then open any job in one step.

### Works Manager controls

- Create, activate and deactivate users; assign roles, permissions, centre scope and workshop settings (§8.1).
- View all active jobs, reassign the SC, escalate delays and monitor jobs past PDT (§8.2).
- View attendance, technician availability, capacity against load, pending approvals and jobs waiting for spares, wash or FQI (§8.4).
- Turn optional escalation alerts on and set their timing (§8.4).

### Dashboard and reports

The live board is for the Works Manager and SC (§13). Reports filter by date, shift and status, and export to CSV or Excel. Export format is our proposal.

| Report | What it shows | Source |
| --- | --- | --- |
| Live workshop status | Jobs, active stages, blockers, delayed jobs and key measures | §8.3, §13 |
| Job stage distribution | Job count and age by stage and blocker | §13; age added |
| Technician productivity | Billed against available hours, jobs completed, efficiency | §8.3, §13 |
| Spare approval ageing | Open approvals and time pending | §8.3, §13 |
| Bay utilisation | Billable against available hours, by bay, day and shift | §8.3, §13 |
| PDT adherence | Committed against actual, deviation, override patterns, root-cause code | §8.3, §11.9.4, §13 |
| Daily revenue | Labour, parts and other charges from MSD invoices | §8.3, §13 |
| FQI rejection | Rejection rate and reasons | §8.3 |
| Turnaround time | Average, plus proposed median and 90th percentile | §8.3 |

Agree formulas, billable-hour source and cancellation treatment before building reports. Efficiency proposed as FRT earned ÷ actual labour time.

### Attendance and availability

- All staff check in and out on mobile or desktop (§14).
- Availability starts at login and ends at logout (§14). Only logged-in technicians marked available are allocated work or counted in PDT.
- Proposed: login and a first check-in start the shift together. A brief signal loss or expired session does not immediately mark someone absent. Explicit logout, check-out, break or shift end makes them unavailable.
- Proposed: supervisor corrections require a reason and audit entry.
- Geofencing is something to **explore**, not a committed release feature (§14). Test accuracy indoors, consent, spoofing risk and a supervised fallback. Browser location alone is not strong proof.

### Notifications

| Event | In-app and push recipients (proposed defaults) |
| --- | --- |
| Assignment, reassignment, rework | Technician; Floor Manager for exceptions |
| Waiting for assignment or technician unavailable | Floor Manager |
| Spare requested | Floor Manager, then Parts Manager after structuring |
| Cost and availability updated | SC |
| Approved or rejected | Parts Manager and technician |
| Parts ready | Technician, with bin reference |
| Wash or FQI ready | Washing Supervisor or FQI Inspector |
| PDT changed or delayed | SC; Works Manager for delays and set thresholds |
| Sync or payment problem | SC and support queue |

- Support in-app, SMS and email by configuration (§15). Works Manager delay alerts can also use dashboard widgets (§11.9.3). Staff SMS and email need an approved provider. Customer SMS stays with MSD (D10).
- All stage changes raise notification events, delivered by role rules (§1.2, §15).
- Optional escalation sends overdue or unacknowledged events to a higher role after a timeout.
- Log recipient, time, channel, send result, acknowledgement and escalation. Provider acceptance does not prove that a person saw an alert.

## 11. MSD integration and data model

The MSD interface is the biggest dependency in the plan. Agree and test its API contract before building the workflows that rely on it.

### Interface contract

| Area | From MSD | To MSD |
| --- | --- | --- |
| Inward and job card | Token, job card, status changes, cancellation | Inward request, photo reference |
| Masters and estimate | Customer, vehicle, estimate, operations, FRT, job type | None |
| VoC | Existing structured VoC | Text and audio reference |
| Execution | Changes made directly in MSD | Stages, labour events, technician, bay |
| Additional work and spares | Part master, stock, price, line and issue status | Work line, spare request, cost where allowed, ETA, approval, issue |
| Media | None | Media ID or link |
| FQI and wash | Health card | Wash status, QC result, rework |
| PDT and messages | Committed value, message delivery status | Recommended and committed PDT, notification trigger |
| Billing | Final invoice, charges, settlement and closure status | Payment status, amount, reference, receipt |
| People | Staff and centre IDs, skills if held there | ID mapping where needed |

### Integration rules

- Give every write a unique idempotency key, so a retry cannot create duplicates.
- Save the local event and outbound message together. Send in order for each job.
- Retry temporary failures with increasing delays. Put rejected or exhausted messages in a visible support queue.
- Prefer MSD events or webhooks. Otherwise poll changed records; refresh a job when a user opens it.
- Reconcile open jobs daily, and payments more often.
- Never silently overwrite record conflicts. MSD values win; affected floor actions go to review.
- MSD must confirm inward creation, parts issue and job closure before the app shows success. Approval and committed PDT show as pending until confirmed.
- Where MSD cannot store a field, such as bay code, record the gap and its fallback.

### Core data

| Entity | Holds |
| --- | --- |
| Centre, User, Role, Shift, Attendance | Access, calendar and availability |
| JobReference, Task, StageEvent, Blocker | MSD IDs and floor execution history |
| LabourEvent | Start, pause, complete and corrections |
| Bay, BayReservation, Skill, QueueEntry | Capacity and order |
| AllocationDecision | Inputs, rule version, result, reason, override |
| PDTVersion | Recommendation, commitment, event, reason |
| SpareRequest, SpareItem, Approval | Item status, cost, ETA, bin |
| WashRecord, Inspection, ChecklistVersion, TestRide | Quality evidence by cycle |
| MediaAsset | Owner job, type, secure location, retention date |
| Payment, Receipt, GatePass | Transaction and release controls |
| Notification, AuditEvent, SyncMessage | Delivery, accountability and integration state |

**Discovery outputs:** API list, field mapping, test environment, sample data, rate limits, event support, response times, outage window, error codes and named MSD owner.

## 12. Non-functional requirements

The source gives no non-functional requirements. All targets below are proposals to size and confirm during discovery.

| Area | Proposed requirement |
| --- | --- |
| Availability | 99.9% monthly during agreed centre hours; planned work outside those hours |
| Speed | Common screens usable within 3 seconds on agreed workshop devices and networks; 95% of actions acknowledged within 2 seconds |
| Live updates | 95% visible within 5 seconds |
| MSD sync | 95% of status updates delivered within 60 seconds while MSD is healthy; no accepted event lost |
| Allocation and PDT | Result within 5 seconds at agreed peak load |
| Scale | Many isolated centres; load-test at twice forecast peak. Centre, user and job volumes are still needed |
| Recovery | Data loss window up to 15 minutes and restore within 4 hours; test restores |
| Support devices | Current and previous major versions of Chrome and Safari; confirm Edge needs and minimum devices |
| Language and access | English first, translation-ready; choose pilot local languages. Aim for WCAG 2.2 AA |
| Security | RE or dealer single sign-on where possible; stronger login for admins; server-side centre isolation; encryption in transit and at rest; security test before launch |
| Media | Private storage, short-lived access links, type and size limits, malware scan, retention and deletion rules |
| Audit and monitoring | Append-only business audit; alerts for sync backlog, payment mismatch, notification failure and engine errors |

### Privacy

Vehicle photos, voice recordings, customer data and staff location need privacy review from the start. Under India's data protection rules, [most substantive duties are notified to start on 14 May 2027](https://www.amsshardul.com/insight/enforcement-of-the-dpdp-act-and-notification-of-the-dpdp-rules/). These include notice, consent, security safeguards and breach reporting. That source is dated November 2025, and other trackers cite 13 May. RE Legal should confirm the current date, lawful basis, retention (including log retention) and hosting terms. Design to those duties from release 1.

- Show a clear notice at self-input and before collecting staff location.
- Collect only what the workflow needs. Avoid capturing bystanders in photos.
- Set retention separately for photos, video, audio, location and audit records.
- Review any speech-to-text vendor before sending it audio.

## 13. Release plan, acceptance and risks

Release in four phases and prove the floor workflow before trusting the engines. All source requirements remain planned. Geofencing stays exploratory. Add dates and effort after discovery, once the MSD APIs and team size are known.

| Phase | Delivers | Exit gate |
| --- | --- | --- |
| 0: Discovery and design | Floor visits, D1–D23, MSD API trial, clickable prototype, device tests, metric baseline, gateway onboarding started | Blocking decisions signed off; critical MSD reads and writes proven |
| 1: Core floor pilot | Users, attendance, sync, assisted intake, technician work, media, bays, manual assignment, spares, wash, FQI, test ride, health card, essential alerts, live board, audit. Billing and PDT commitment stay as today; MSD closure and a recorded handover close the job, without an app gate pass | Full jobs run at pilot centres; agreed sync, reconciliation and adoption targets met |
| 2: Intelligence and self-service | Auto-allocation and PDT (shadow, then live), self-input, customer PDT messages, Works Manager controls, escalation, reports | Allocation overrides reviewed; PDT accuracy meets agreed target; no unsafe or double bookings |
| 3: Delivery, payment and scale | UPI, receipt, auto-closure, gate pass, remaining reports; geofence trial; wider rollout. RE owner app payment if ready | Payment failure tests and finance reconciliation pass; support and training ready |

Collect clean task-time data from phase 1, because PDT history depends on it. Pilot at centres that differ in bay count, volume and network quality.

### End-to-end acceptance scenarios

1. Assisted visit: inward to handover, with every stage reflected in MSD.
2. Closed centre or all SCs absent: self-input links to the correct job.
3. Partial spare approval with one unavailable part: correct items issue and recommended PDT changes.
4. FQI rejection while a high-priority job waits: the queue follows D6.
5. No technician, skill or bay; technician leaves mid-job: the right exception appears.
6. MSD outage during floor work: events recover once, in order, with no duplicates.
7. Payment succeeds while MSD is down: no second charge and no early gate pass.
8. Missed PDT: both roles are alerted and the committed value remains until the SC changes it.
9. User from another centre tries to open a job: access is denied.

### Risks

| Risk | Mitigation |
| --- | --- |
| MSD lacks APIs, events or fields | Prove in phase 0; name an MSD delivery owner; agree changes early |
| Technicians skip taps | Co-design on the floor; one-tap actions; shared-device plan; track live-tracked jobs |
| Poor FRT, skill or shift data | Data cleanup, named owners and visible provisional estimates |
| PDT is not trusted | Explain reasons, run in shadow, review misses weekly |
| Weak network or web limits | Test Android and iOS on site; offline queue; in-app inbox |
| Automatic allocation disrupts the floor | Per-centre switch, manual fallback and override review |
| Payment mismatch | Verified callbacks, reconciliation and finance runbook |
| Privacy or location concerns | Early legal review; geofence only after a trial |

## 14. Requirement traceability

Every numbered area of the source maps to a PRD section below. Phase is the first release of the capability.

| Source area | PRD section | Phase | Related decisions |
| --- | --- | --- | --- |
| §1.1 Job card fetch and sync | 6.1, 11 | 1 | D3 |
| §1.2 Status lifecycle | 5, 10 | 1 | D1, D8 |
| §1.3 Inward and intake | 6.1 | 1 assisted; 2 self-input | D3, D10, D16 |
| §2 Technician execution | 6.2 | 1 | D20 |
| §3 Spare parts | 6.3, 10 | 1 | D18, D19 |
| §4 Washing | 7.1 | 1 | D8, D14 |
| §5 FQI, test ride, rework, health card | 7.2 | 1 | D6, D17 |
| §6 Delivery and closure | 7.3 | 3 | D12, D15 |
| §7.1, §7.3 Bays | 8 | 1; configurable release included | None |
| §7.2 Auto-allocation | 8 | 2 | D2 |
| §8.1, §8.2 Administration and oversight | 3, 10 | 1 basics; 2 full | None |
| §8.3, §8.4 KPIs and monitoring | 10 | 1 live board; 2 reports and escalation; 3 revenue | D22 |
| §9 Auto-generated PDT | 9 | 2 | D4, D5, D10 |
| §10 Automated allocation | 8, 5, 11 | 2; manual reassignment in 1 | D2, D3, D5–D7, D13, D23 |
| §11 PDT recommendation | 9 | 2 | D4, D5, D10, D21, D22 |
| §12 Payment | 7.3 | 3 | D9, D15 |
| §13 Reporting and dashboard | 10 | 1–3 | None |
| §14 Attendance and availability | 10 | 1; geofence trial in 3 | None |
| §15 Notifications | 10 | 1 essential; 2 escalation and extra channels | D10 |

Source: Royal Enfield Smart Workshop requirements, 20-page PDF supplied for this PRD. External checks: [WebKit on web push](https://webkit.org/?p=13878) and [SAM & Co on data protection timelines](https://www.amsshardul.com/insight/enforcement-of-the-dpdp-act-and-notification-of-the-dpdp-rules/).
