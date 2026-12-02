# QUESTIONS

Open points that need a decision from the project owner or Royal Enfield. Each
records the question, why it matters, the temporary choice in the code, and the
current status. BUILD_SPEC calls these G1-G14; D1-D23 are in the PRD.

Status values: **OPEN** (needs an answer), **DEFERRED** (fine for the demo only),
**ANSWERED**.

---

## Q1. Is demo data acceptable for the walkthrough? (B9, B10)

**Question.** May requirements and screenshots be shared with the AI tool, and is
entirely fictional data acceptable for the demo?
**Why it matters.** AGENTS.md forbids real customer, vehicle, staff or payment
data. Every screen currently uses fictional records.
**Temporary choice.** Two fictional centres, fictional names, phone numbers
matching `^[69]\d{9}$`, obviously illustrative photos.
**Status.** DEFERRED — acceptable for a demo, must be answered before any pilot.

## Q2. What is the real MSD 365 API contract? (B1, B2)

**Question.** Which endpoints exist for inward, work lines, parts issue, labour,
PDT commit and job closure? Are writes supported for all of them?
**Why it matters.** The adapter is a guess (`MsdAdapter` interface in
BUILD_SPEC §15). If MSD cannot accept a write, the outbox retries forever and the
support queue fills.
**Temporary choice.** A simulated MSD with the assumed interface. Every write goes
through the transactional outbox with an idempotency key.
**Status.** OPEN — the largest single dependency in the plan.

## Q3. Does MSD support idempotency keys? (B2)

**Question.** Can a write carry a client key so a retry cannot duplicate the record?
**Why it matters.** BUILD_SPEC §15 retries on timeout. Without an idempotency key
on the MSD side, a retry can create a second inward or a second parts issue.
**Temporary choice.** The fake honours the key. `scenarios.test.ts` proves replay
creates no duplicate.
**Status.** OPEN.

## Q4. Which SAP module and interface? (B1, AUD-5)

**Question.** Is SAP inventory read through an API, an IDoc, or a scheduled extract?
Which system owns stock reservation?
**Why it matters.** `SapAdapter` assumes synchronous price/stock reads and a goods
issue that can fail. If SAP only offers a nightly extract, "live stock at reception"
(AUD-3.4) is not achievable.
**Temporary choice.** Synchronous simulated SAP with 261/262 movements and
min-stock auto-PO.
**Status.** OPEN.

## Q5. Does SAP expose bin/rack location as a field? (AUD-5.1)

**Question.** Can zone/rack/bin live in SAP storage-bin management, or must Smart
Workshop hold it?
**Why it matters.** The audit found bin locations in an Excel sheet. If SAP cannot
store them, Smart Workshop needs its own master and a reconciliation job.
**Temporary choice.** `sap_parts.zone_code`, `rack_code`, `bin_code`.
**Status.** OPEN.

## Q6. Is the pre-wash skip count really 10? (D14, G3)

**Question.** The audit describes 10 bays and a 10-arrival skip. Does the skip scale
with bay count at other centres?
**Temporary choice.** `preWashSkipCount` is a per-centre setting: 10 for Chennai OMR,
0 for Bengaluru Indiranagar.
**Status.** OPEN.

## Q7. Who approves cash, card, warranty, insurance and zero-value closure? (D15)

**Question.** Which role records a non-digital settlement, and what evidence?
**Why it matters.** The demo has no manual "paid" action at all, by design. A real
dealer needs one for warranty and insurance jobs.
**Temporary choice.** Settlement is recorded only from an MSD-confirmed status.
`handOverWithoutAppPass` requires a reason.
**Status.** OPEN.

## Q8. Which payment gateway and merchant account? (B6)

**Question.** Which gateway, whose merchant account per dealer, and who owns refunds?
**Temporary choice.** A simulated dealer UPI gateway with a verified callback and
duplicate protection.
**Status.** OPEN.

## Q9. Does the health card block FQI? (D17)

**Question.** Is a missing MSD health card a blocker or a reportable exception?
**Temporary choice.** Reportable with a reason; `healthCardBlocking` defaults to
false. The works manager is alerted.
**Status.** OPEN.

## Q10. Is speech-to-text approved, and with which provider? (B12)

**Question.** Which vendor, which languages, and has the privacy review happened?
**Why it matters.** AGENTS.md forbids sending data to a third party, including
speech-to-text, without approval.
**Temporary choice.** A mocked adapter with canned phrases. No audio leaves the
device. The UI labels it "Fake transcription".
**Status.** OPEN.

## Q11. Are the report formulas acceptable? (G12)

**Question.** Sign off PDT adherence, TAT (median/P90), efficiency
(FRT earned ÷ actual), bay utilisation and first-pass rejection.
**Why it matters.** BUILD_SPEC §18 forbids final formulas without approval.
**Temporary choice.** All eight reports are marked provisional in the API type, the
badge and the footnote.
**Status.** OPEN — required before M6 is called complete.

## Q12. What are the real volumes? (G14)

**Question.** Jobs per day per centre, bays, technicians, peak concurrency.
**Why it matters.** The audit says 80-100 job cards per day at one centre with 20+
bays. The seed models 12 bays and 33 open jobs so the demo stays readable.
**Temporary choice.** Seed sized for legibility, not for load.
**Status.** OPEN.

## Q13. Which languages must the interface support? (G14)

**Question.** English only for the pilot, or Tamil/Hindi/Kannada?
**Temporary choice.** English with hard-coded strings, no i18n framework.
**Status.** OPEN.

## Q14. What are the real retention rules for media and audit? (G14)

**Question.** How long are photos, video, audio, location and audit records kept?
**Why it matters.** India's data protection rules require defined retention.
**Temporary choice.** Nothing is deleted automatically in the demo
(`mediaRetentionDays` is unset).
**Status.** OPEN.

## Q15. What is the real shift, break and capacity model? (B4)

**Question.** One shift or several? Are breaks staggered by technician? What are the
per-shift capacity limits?
**Temporary choice.** One general shift 09:00-18:00 with a 13:00-13:30 break, five
open jobs per technician.
**Status.** OPEN.

## Q16. Geofencing: in or out? (PRD §10)

**Question.** Is attendance geofencing in scope for release 1?
**Temporary choice.** No geofencing. Check-in is an explicit action.
**Status.** DEFERRED — the PRD treats it as exploratory.

## Q17. Are the FRT values and skill mappings real? (B4)

**Question.** The catalogue has 24 operations with sample FRT, skill level and bay
capability. Are these close to Royal Enfield's master data?
**Why it matters.** Allocation refuses to auto-assign when a mapping is missing, so
wrong mappings produce manual exceptions rather than wrong assignments. Still, the
demo's realism depends on them.
**Temporary choice.** Clearly sample values in `shared/src/catalog.ts`.
**Status.** OPEN.

## Q18. Should SCs see revenue? (PRD §3)

**Question.** PRD §13 gives SCs the dashboard but revenue visibility is Works
Manager only. Confirm.
**Temporary choice.** `reports.view` excludes the SC role; the SC screen has no
revenue widget.
**Status.** OPEN.

## Q19. Is the wash order really pre-wash, service, FQI, post-wash? (D8)

**Question.** The audit describes washing immediately after job-card creation and
quality control at the end. Confirm the post-wash placement.
**Temporary choice.** `WASH_RULES`: scheduled and repair jobs get a post-wash after
FQI; breakdown gets none.
**Status.** OPEN.

## Q20. Who owns the appointment slot capacity model? (AUD-1.1)

**Question.** The audit says slots are decided by team experience. May Smart
Workshop compute capacity from bays, technicians and the walk-in allowance?
**Temporary choice.** `capacityLedSlots` derives capacity from active bays and
checked-in technicians, with a walk-in allowance of 1.5x.
**Status.** OPEN.
