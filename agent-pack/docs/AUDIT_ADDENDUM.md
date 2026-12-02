# AUDIT_ADDENDUM.md: Workshop Audit Extensions & ERP/Customer Simulators

**Status: DRAFT (Prototype & Demo Extension)**  
**Source:** *Royal Enfield India — Workshop Operations Audit Findings* (`Royal_Enfield_India_Workshop_Audit_Review (2) (1).pdf`)

## Purpose
`PRD.md` and `BUILD_SPEC.md` cover the 20-page *Smart Workshop Detailed Requirements* (`docs/REQUIREMENTS.pdf`). However, the on-ground *Workshop Operations Audit Findings* document identifies specific operational bottlenecks across the 10 workshop stages—as well as interactions with **MSD 365**, **SAP**, **RE Customer App / CRM**, and **LMS**—that must be visible and demonstrable in the working prototype.

This file specifies:
1. The **Audit-driven functional additions** (`AUD-1` to `AUD-7`) to include alongside `BUILD_SPEC.md`.
2. The **Interactive ERP & Customer Simulators** (`MSD 365 Live Mirror`, `SAP Inventory & Bin Mirror`, and `Customer Smartphone Preview`) so every external integration can be inspected and tested live.
3. Expanded **seed data requirements** so the prototype boots with rich, realistic workshop variety across all stages.

---

## 1. Functional Additions from the Workshop Audit

### 1.1 Appointment & Capacity-Led Slot Planning (Audit §1 Stage 1, §2)
**Audit Problem:** ~80–100 job cards/day; 40% appointment vs 60% walk-in; only ~60% of booked appointments turn up despite D5/D3/D1 CRM follow-ups. Slot limits are guessed manually without linking to technician/bay capacity, and pre-booked customers still wait in the same arrival token queue.

| ID | Requirement | Prototype Behaviour |
| :--- | :--- | :--- |
| `AUD-1.1` | **Capacity-Led Slot Planner** | Calculate daily available appointment slots per centre from active shift hours, scheduled technicians, bay capacity, and historical walk-in buffer (e.g. 40% appointment / 60% walk-in split) plus expected no-show rate (~40%). |
| `AUD-1.2` | **Appointment Board & CRM Cadence** | Show today's pre-booked appointments with source (`RE App` or `CRM`), confirmation cadence status (`D5`, `D3`, `D1` SMS/WhatsApp status), expected service type, and arrival status (`BOOKED`, `CONFIRMED`, `ARRIVED`, `NO_SHOW`). |
| `AUD-1.3` | **Customer/Service Categories** | Support the four audit reception categories on every inward/job card: `APPOINTMENT_FREE`, `WALK_IN_FREE`, `APPOINTMENT_PAID`, `WALK_IN_PAID`. |
| `AUD-1.4` | **Fast-Track Arrival Check-in** | When an appointment customer arrives at the gate, plate scan / VIN scan matches their booking, pre-populates customer & vehicle details, and flags the job for **Fast-Track Reception** so they do not wait in the standard walk-in queue. |

### 1.2 Gate Entry: Plate Scan (ANPR) & VIN Barcode Lookup (Audit §1 Stage 2, §3)
**Audit Problem:** Security uses a manual paper sheet alongside a newly introduced registration plate scan; VIN barcode scanning is missing, causing duplicate data capture between Gate and Service Consultant.

| ID | Requirement | Prototype Behaviour |
| :--- | :--- | :--- |
| `AUD-2.1` | **Simulated Plate Scan (ANPR) & VIN Barcode Scanner** | On the Security `requestInward` screen, provide quick-action buttons to simulate **Scan Number Plate** and **Scan VIN Barcode** (plus manual entry fallback). |
| `AUD-2.2` | **Unified Gate-to-Advisor Lookup** | Scanning a plate or VIN immediately retrieves the vehicle and customer record from MSD, links any active appointment for today, prevents duplicate capture at reception, and issues the MSD arrival token. |

### 1.3 Service Reception: 4-Side Photos, Line-Item Condition Sheet & Past Unsold Work (Audit §1 Stage 3, §4)
**Audit Problem:** Job card creation takes ~15 minutes. Four-side photos live in an isolated tab and are not linked line-by-line to specific damage or inspection observations. Past recommended work that the customer previously rejected/deferred is not surfaced on the next visit. Advisors lack live parts stock visibility when promising delivery time.

| ID | Requirement | Prototype Behaviour |
| :--- | :--- | :--- |
| `AUD-3.1` | **Structured Initial Reception Walkaround & 4-Side Photos** | Provide a fast reception checklist capturing mandatory 4-side photos (`Front`, `Rear`, `Left`, `Right`) plus odometer, fuel level, and condition observations where each observation/scratch/dent can link directly to a specific photo marker. |
| `AUD-3.2` | **Advisor Diagnostic Test Ride** | Allow the Service Consultant to log an optional initial reception test-ride observation that appends structured findings to the Voice of Customer (VoC). |
| `AUD-3.3` | **Unsold / Deferred Past Recommendations Alert** | When fetching a vehicle's history from MSD, surface any **Previously Recommended / Rejected Work & Parts** from earlier visits as a one-tap banner so the SC can re-propose and add them to the current Job Card. |
| `AUD-3.4` | **Live Parts Stock & Capacity Visibility at Reception** | Show real-time SAP stock status (`In Stock`, `Low Stock`, `Out of Stock + ETA`) for standard service kits and requested parts right inside the SC reception and PDT screen before the SC commits the PDT. |

### 1.4 Technical Inspection: Digital Bay Checklist & Visual Proof for Approvals (Audit §1 Stage 5, §6)
**Audit Problem:** Technicians write findings on a printed job card, walk physically to the parts counter to check stock, and lack a standardized digital inspection checklist with photos linked to recommended line items.

| ID | Requirement | Prototype Behaviour |
| :--- | :--- | :--- |
| `AUD-4.1` | **Standardized Digital Technical Inspection Checklist** | When a job enters `IN_PROGRESS` on a bay, give the Technician a structured multi-point digital inspection sheet (Brakes, Chain & Sprocket, Electricals, Tyres, Engine/Fluids, Suspension). |
| `AUD-4.2` | **Line-Item Photo/Video Linking** | Marking an inspection item as `Needs Attention / Replace` prompts the Technician to attach a photo/video and raise an additional-work + spare request directly from that line item (zero paper, zero walking to the parts store). |
| `AUD-4.3` | **Visual Customer Approval Card** | When the SC shares the estimate/approval request with the customer, each spare/additional-work line item displays the Technician's linked photo, SAP price, and ETA so the customer can approve or reject line-by-line with a timestamped digital audit trail. |
| `AUD-4.4` | **LMS Training Guide Quick-Link** | On complex operations, provide a reference link/modal to the **LMS (Learning Manual System)** SOP/torque spec guide for the assigned motorcycle model. |

### 1.5 Inventory & Parts: SAP + MSD Integration, Bin Master & Return Reconciliation (Audit §1 Stage 7, §8)
**Audit Problem:** Parts staff switch between MSD, SAP, and a separate Excel sheet for rack/bin locations. Returning an unused or wrong part requires multiple manual steps in SAP and MSD; if the staff member forgets to remove the returned part from the MSD Job Card, the customer's invoice is overstated. Minimum-stock auto-PO exists and must be preserved.

| ID | Requirement | Prototype Behaviour |
| :--- | :--- | :--- |
| `AUD-5.1` | **System-Managed Bin & Rack Master (No Excel)** | Store structured warehouse location (`Zone`, `Rack`, `Bin ID`) on every part in the SAP/Parts module. Display the exact `Zone-Rack-Bin` on the Parts Manager allocation screen and Technician pickup notification. |
| `AUD-5.2` | **Atomic Part Return & Job Card Reconciliation** | When a part moves from `ISSUED` or `PICKED_UP` to `RETURN_PENDING -> RETURNED`, a single confirmation by the Parts Manager atomically: (a) increments stock back in SAP, (b) logs a Goods Return document, and (c) removes/credits the part line on the MSD Job Card so the customer is never billed for a returned part. |
| `AUD-5.3` | **Minimum Stock Threshold & Auto-PO Generation** | Each part carries a `minStockLevel` and `reorderQuantity`. When issuing a part drops available stock below `minStockLevel`, the SAP adapter automatically raises a **Purchase Order (`AUTO_PO_TRIGGERED`)** with a supplier ETA that feeds directly into the PDT engine. |

### 1.6 Connected Customer Communication: WhatsApp/SMS & Rich PDF Attachments (Audit §1 Stage 10, §11)
**Audit Problem:** CRM sends milestone SMS/WhatsApp messages (appointment, token, job card, invoice, payment receipt), but messages are mostly plain text without visual attachments (Health Card PDF, Inspection Report PDF, Invoice PDF) and are disconnected from live floor blockers.

| ID | Requirement | Prototype Behaviour |
| :--- | :--- | :--- |
| `AUD-6.1` | **Dual-Channel Milestone Messaging (SMS + WhatsApp)** | Record and preview milestone messages across both SMS and WhatsApp templates for: Appointment Reminder (`D5/D3/D1`), Gate Token, Self-Input VoC Link, Job Card & Committed PDT, Additional Work Photo Approval Link, PDT Revision, Ready for Delivery + Invoice + UPI Link, and Payment Receipt + QR Gate Pass. |
| `AUD-6.2` | **Attached Digital Artifacts (PDF / Visual Cards)** | Include downloadable/viewable structured artifacts on milestone messages: **Initial Walkaround Summary**, **Digital Vehicle Health Card & FQI Report**, **Itemised GST Invoice**, and **Digital Receipt + QR Gate Pass**. |

---

## 2. How to Show MSD 365, SAP & Customer Channels in the Prototype

To make the prototype self-contained, transparent, and compelling during live demonstrations, the application must include an **Interactive Ecosystem Switcher / Inspector Drawer** alongside the main Smart Workshop PWA.

### 2.1 Top-Level Demo Bar
When running in `DEMO` mode (`BUILD_SPEC.md` §15), display a persistent top utility bar with:
1. **Centre & Role Switcher:** Instant one-click switching between centres and all 8 workshop roles (`Security`, `Service Consultant`, `Technician`, `Floor Manager`, `Spare Parts Manager`, `Washing Supervisor`, `FQI Inspector`, `Works Manager`, `Platform Admin`).
2. **Ecosystem Live Views (Tabs or Slide-Over Drawers):**
   - **Smart Workshop App** (Primary floor execution UI)
   - **MSD 365 Live Mirror** (Simulated DMS system of record)
   - **SAP MM/WM Inventory Mirror** (Simulated ERP stock, bins, Goods Issue/Return & Auto-POs)
   - **Customer Smartphone Simulator** (Simulated WhatsApp/SMS inbox, Self-VoC web view, Photo Approval page, UPI Payment & Gate Pass QR)
3. **Simulation & Chaos Controls:**
   - Toggle `MSD Outage / Offline`, `High Latency`, `Simulated Clock (+15m / +1h)`, `Trigger External MSD Cancellation`, and `Trigger External PDT Edit`.

### 2.2 `MSD 365 Live Mirror` Specification
The MSD 365 inspector view displays the live state held inside the `FakeMsdAdapter` database tables:
- **Job Cards & Inward Tokens Table:** Shows MSD Job Card Number (`JC-RE-...`), Inward Token, Vehicle Reg & VIN, Customer Category (`Appointment-Free`, etc.), Owning SC, Assigned Tech, Bay Code, Current MSD Status, Recommended vs Committed PDT, and Last Sync Timestamp.
- **Job Card Detail Inspector:** Shows synced Estimate lines, Labour lines, Spare Part lines (with issue/return status), Health Card record, and Final Invoice calculation.
- **Transactional Outbox & Sync Log:** Live stream of outbound idempotency keys, payload previews, sync status (`CONFIRMED`, `RETRY_PENDING`, `FAILED`), and retry counters.

### 2.3 `SAP Inventory & Bin Mirror` Specification
Extend the integration module (`BUILD_SPEC.md` §15) with a `SapInventoryAdapter` coordinated with `FakeMsdAdapter`:
```ts
interface SapInventoryAdapter {
  getPartStockAndBin(partNumber: string, centreId: string): PartInventoryRecord
  reserveStock(input: { idempotencyKey: string; jobId: string; partNumber: string; qty: number }): SapResult
  issueGoods(input: { idempotencyKey: string; jobId: string; partNumber: string; qty: number; binId: string }): SapGoodsMovementResult
  returnGoods(input: { idempotencyKey: string; jobId: string; partNumber: string; qty: number; reason: string }): SapGoodsMovementResult
  listPurchaseOrders(centreId: string): SapPurchaseOrder[]
}
```
The SAP inspector view displays:
- **Material & Bin Master:** Part Number, Description, Motorcycle Compatibility, `Zone / Rack / Bin ID`, Available Qty, Reserved Qty, `Min Stock Threshold`, Unit Price (INR).
- **Goods Movement Ledger:** Every `GOODS_ISSUE` (`261`) and `GOODS_RETURN` (`262`) document linked to the MSD Job Card and Technician.
- **Auto-PO Monitor:** Live list of Purchase Orders automatically triggered when stock falls below `minStockLevel`, showing PO Number, Vendor, Ordered Qty, and expected delivery ETA.

### 2.4 `Customer Smartphone Simulator` Specification
A mobile-frame preview drawer showing what the customer experiences for the currently selected job:
- **WhatsApp / SMS Thread:** Chronological interactive messages sent by MSD/CRM.
- **Interactive Customer Flows (no login required, token-secured):**
  1. Tap **Self-Input VoC Link** -> Submit complaints & voice note (`INT-6`).
  2. Tap **Additional Work Approval Link** -> View Technician inspection photos, cost, and impact on PDT; approve or reject individual items (`SPR-1`, `AUD-4.3`).
  3. Tap **Invoice & UPI Payment Link** -> View final invoice, Digital Health Card, complete simulated Dealer UPI payment (`PAY-1`), and receive the **QR Gate Pass** (`PAY-4`).

---

## 3. Comprehensive Seed Data Specification (Expanding `BUILD_SPEC.md` §19)

To ensure the prototype feels like a live Royal Enfield dealership immediately upon launch and supports testing every path, seed the database with:

1. **Two Service Centres:**
   - **Centre 1 (Flagship Metro — Chennai OMR):** High-volume centre (modelled on the Audit Review) with **12 active bays** (including Heavy/Engine bays, Express Service bays, Electrical bays, and 2 Washing bays), **12 technicians** across `Basic`, `Expert`, and `Master` skill tiers, and `preWashSkipCount = 10`.
   - **Centre 2 (Compact Urban — Bengaluru Indiranagar):** **4 active bays**, **4 technicians**, `preWashSkipCount = 0` (used to verify strict cross-centre access isolation and smaller-shop queues).
2. **Royal Enfield Vehicle & Model Variety:**
   - Seed realistic (fictional-owner) motorcycles across `Classic 350`, `Bullet 350`, `Hunter 350`, `Meteor 350`, `Himalayan 450`, `Interceptor 650`, `Continental GT 650`, and `Super Meteor 650`.
3. **Full Lifecycle & Edge-Case Job Distribution (30+ Active Jobs in Centre 1):**
   - **Pre-Arrival Appointments (8 bookings):** Mix of `APPOINTMENT_FREE` and `APPOINTMENT_PAID`, showing `D5/D3/D1` reminder history, 5 arrived/checked-in, 2 upcoming, 1 `NO_SHOW`.
   - **`INWARD` (3 jobs):** 1 fresh gate entry via Plate Scan, 1 awaiting customer Self-Input VoC, 1 with **Past Unsold Recommendations** (deferred chain-sprocket kit from 6 months ago) ready for SC review.
   - **`PRE_WASH` (2 jobs):** 1 active in wash bay, 1 queued (demonstrating arrivals #1–#10 skipped pre-wash while #11+ entered `PRE_WASH`).
   - **`WAITING_FOR_ASSIGNMENT` (4 jobs):**
     - 1 ready for auto-allocation (`alloc-v1`).
     - 1 flagged `MANUAL_CONFIRMATION_NEEDED` (requires `Master` Electrical skill, closest match is `Expert`).
     - 1 waiting because all compatible technicians are at capacity.
     - 1 high-priority `Breakdown` arrival ready to jump ahead of lower-priority queued jobs.
   - **`ASSIGNED` & `IN_PROGRESS` (8 jobs):**
     - 3 actively running task timers on bays with live elapsed labour vs FRT.
     - 1 blocked by `WAITING_FOR_SPARE_APPROVAL` (with Technician inspection photos attached for customer approval).
     - 1 blocked by `WAITING_FOR_SPARE` (part out of stock, Auto-PO triggered in SAP with ETA).
     - 1 blocked by `WAITING_FOR_SPARE_ALLOCATION` (approved by customer, awaiting Parts Manager bin issue).
     - 1 with a **Wrong/Unused Part in `RETURN_PENDING`** to test atomic SAP return + MSD Job Card credit.
     - 1 blocked by `WAITING_FOR_BAY` and 1 `PAUSED` with reason (`TECHNICIAN_UNAVAILABLE`).
   - **`READY_FOR_FQI`, `FQI_IN_PROGRESS`, `FQI_REWORK` (4 jobs):**
     - 1 ready for inspection with mandatory Test Ride (`Brakes` / `Breakdown`).
     - 1 in active FQI with a missing Health Card flag (`HEALTH_CARD_MISSING`).
     - 1 rejected into `FQI_REWORK` (pinned next in original technician's queue per `D6`).
   - **`POST_WASH`, `READY_FOR_DELIVERY`, `READY_FOR_HANDOVER`, `CLOSED`, `CANCELLED` (6 jobs):**
     - 1 in `POST_WASH`.
     - 2 in `READY_FOR_DELIVERY` (1 awaiting UPI payment, 1 where payment succeeded during simulated MSD outage so closure is pending).
     - 1 in `READY_FOR_HANDOVER` with active QR Gate Pass ready for Security verification.
     - 2 completed (`CLOSED`) and 1 `CANCELLED` (with spare return triggered) + historical completed jobs to power the **M6 Reports** and **PDT Historical Factor (`historyMinSamples >= 30`)**.
4. **SAP Part Catalogue (40+ Parts):**
   - Genuine RE consumables, brake pads, clutch plates, oil filters, chain-sprocket kits, electrical regulators, tyres, and fluids with realistic INR pricing, structured `Zone-Rack-Bin` codes, and 3 parts seeded right at `minStockLevel` so issuing 1 unit immediately demonstrates **SAP Auto-PO generation**.
