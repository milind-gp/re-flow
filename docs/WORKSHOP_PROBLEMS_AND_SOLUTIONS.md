# Workshop problems and how Smart Workshop solves them

Sources:

- Royal Enfield India Workshop Operations Audit
- Royal Enfield Smart Workshop Detailed Requirements
- RE Account Overview sheet (gate to invoice)

This is what happens on the screens, not how the code is written.

---

## The process they follow today

A typical Royal Enfield service centre handles 80–100 motorcycles a day, with 20 or more bays and 20 or more technicians. Staff work across four disconnected tools — MSD 365, SAP, the RE customer app, and the LMS training manuals — and fill the gaps with paper sheets, printed job cards, Excel, and verbal handoffs.

1. **Appointments.** Customers book through the RE app or the CRM team. About 40% of the day is appointments and 60% is walk-ins. CRM follows up five days, three days, and one day before the visit. About 40% of booked customers still do not show up. How many slots to open is guessed from experience, without looking at who is actually on shift or which bays are free.
2. **Gate.** Security writes the bike and the customer in a physical register and uses a basic plate scan. There is no VIN barcode scan. An appointment customer gets the same token and waits in the same line as a walk-in.
3. **Reception.** The service consultant types the details again into MSD on a tablet, records the complaint, takes a test ride, and captures four-side photos that sit in a separate tab, unlinked to any scratch or dent. Without seeing bay occupancy, the technician queue, or parts stock, the consultant guesses a promised delivery time. Creating one job card takes about 15 minutes. It is then printed and signed.
4. **Washing.** Every bike goes to the wash queue first, even when a service bay and a technician are standing empty. There are no before or after wash photos and no wash timer. The floor manager prints the job card and tells a technician to go and check whether washing is done.
5. **Assignment.** The floor manager walks the floor and picks whoever looks free and whichever bay looks empty. There is no bay map, no skill check, and no workload tracking.
6. **Inspection and parts.** The technician writes findings and the parts needed on the paper job card, then walks to the parts store to ask if they are in stock. Parts staff check SAP and look up the rack and bin in a separate Excel sheet.
7. **Approvals and returns.** The consultant phones or WhatsApps the customer for a verbal yes. If an issued part comes back unused, parts staff reverse it in SAP and have to remember to delete it from the job card. If they forget, the customer is billed for a part that was never fitted.
8. **Quality and delivery.** Quality control is a verbal handover and a manual check, with no checklist, no photos of what was checked, and no recorded rework. Customer messages are plain text, with no report or invoice attached.

---

## Appointments and pre-arrival

| Problem | How it works on screen |
|---|---|
| Slot limits are guessed, with no link to bays or technicians on duty. | The Appointments screen shows today's slot capacity and the walk-in allowance, calculated from the centre's bays and the technicians who are checked in, plus live counts of booked, arrived, and no-show bikes. |
| Reception cannot see the D5, D3, and D1 follow-ups, or who did not turn up. | The appointments list shows each booking's source (RE app or CRM), the D5, D3, and D1 reminders already sent, the service category, and the arrival status: Booked, Confirmed, Arrived, or No-show. |
| An appointment customer waits in the same line as a walk-in. | On Gate and Inward, looking up an appointment bike shows a Fast-track banner. Creating the inward marks the booking Arrived, tags the job Fast-track, alerts the service consultant, and places the bike ahead of walk-ins when work is assigned. |

---

## Gate entry and check-in

| Problem | How it works on screen |
|---|---|
| The same details are written on paper at the gate and typed again at reception. | Security enters the bike once on Gate and Inward. Create inward shows the MSD job card number and the arrival token, texts the token to the customer, and puts the bike in the service consultant's queue. |
| There is no VIN scan, and a bike the system has never seen fails or collides with another job. | Gate and Inward has Scan number plate, Scan VIN barcode, and Look up. A bike that is new to the centre opens Create manual inward. VIN can be left blank; the bike still gets its own identity and is saved so the next visit is a known vehicle. |
| Service type is not recorded consistently: free, paid, appointment, walk-in, accidental. | Every job is tagged Appointment · Free, Appointment · Paid, Walk-in · Free, Walk-in · Paid, or Accidental / Insurance repair. |

---

## Reception, walkaround, and promised delivery time

| Problem | How it works on screen |
|---|---|
| A job card takes about 15 minutes, and the four-side photos are not tied to a scratch or a dent. | On the Service Consultant screen, Walkaround captures odometer, fuel level, and the four photos (front, rear, left, right). Each damage note, marked Minor, Major, or Critical, is pinned to the photo it belongs to. |
| Customers wait when every consultant is busy, or the centre is closed. | A customer self-input link lets the customer, on their own phone, pick complaint categories, type notes, or leave a voice note on their job without logging in. The Customer phone view in the header shows exactly what they see. |
| Work the customer declined last time is forgotten on the next visit. | A declined part or service is kept against that motorcycle. On the next visit, Gate and Inward and the Service Consultant job both show a Previously declined work banner, with what was declined and why. |
| There is no mileage or seasonal suggestion, and no parts linked to a service. | Recommended for this vehicle reads the odometer and the month and offers the matching mileage package (500 km through 30,000 km) and the seasonal package (monsoon, summer, winter), with each linked part marked In stock or not. Add to job puts the labour and the parts on the job. |
| The promised time is a guess. The consultant cannot see bays, technician load, parts, or an insurance hold. | The Promised delivery time card shows a calculated time and a line-by-line breakdown: technician work (adjusted by how long that job usually takes at this centre), bay wait (when the earliest bay frees up), queue wait (work already ahead of the best skilled technician), parts and approval wait (live stock, or a purchase-order arrival if it is not on the shelf, plus the time to get the customer's yes), insurance survey hold (four hours on an accidental repair until the survey is recorded), post-wash, quality check and test ride, billing, and a buffer by job type. |
| A later estimate silently replaces the time the customer was promised. | The card keeps Recommended and Committed apart. Commit PDT texts the customer. Later delays change only the recommendation, show a PDT changed tag, and alert the consultant. Changing the promised time needs Re-open and revise, with a reason. |

---

## Washing

| Problem | How it works on screen |
|---|---|
| A bike sits in the wash queue while a service bay and a technician are idle. | Two paths. At reception, if a service bay is free, or the bike is inside the day's skip allowance, pre-wash is skipped and the bike goes straight to assignment. On the Washing screen, every bike in the pre-wash or post-wash queue has Skip wash, which moves it on immediately. |
| Wash bays do not change as bikes are washed. There is no timer and no before or after photo. | The Washing screen shows wash bays W-01 and W-02 as Free or Washing, with the plate of the bike in the bay. Start wash claims a free bay, marks it Washing, and starts a timer against the wash time (20 minutes pre-wash, 30 minutes post-wash). Complete wash asks for an optional before photo and a required after photo, then frees the bay and tells the floor manager. |

---

## Floor, bays, technicians, and attendance

| Problem | How it works on screen |
|---|---|
| The floor manager cannot see how many bikes are waiting, or which bay they are on. | The Live board and Floor and bays show every open job by stage, the blockers (waiting for a spare, waiting for approval, waiting for a bay, paused), and a bay board coloured Occupied, Reserved, Free, or Blocked. |
| Bays and technicians are picked by looking around the floor. The bay that frees soonest is not considered. | When a bike is ready, or when the floor manager runs the allocation sweep, the system keeps only technicians who are checked in and available and who hold the skill and level the job needs. It picks the one who can finish soonest without using a more senior person than necessary, and it picks the service bay with the least work left on it. A free bay is reserved immediately. If every bay is busy, the job is aimed at the bay that clears first. Opening a job shows the reason in plain language and the ranking of the other technicians. |
| Nobody marks attendance, and managers cannot see who is on duty. | Every role has an attendance control in the header: On duty, Unavailable, or Off duty, with Check in, Set unavailable, and Check out. Floor and bays, the Service Consultant screen, and Workshop control each have a Team and attendance tab: the whole centre, check-in and check-out times, time on the floor today, open jobs, and controls for the floor manager and the works manager. |
| A technician who leaves for the day keeps their jobs and their bay. | End shift and hand over work pauses any running timer and keeps the minutes already worked, frees the bay, takes the jobs off that technician, and assigns them to another available technician with the right skills. If nobody is free, the jobs sit at the top of the floor manager's Exceptions list. The floor manager and the new technician are both told. |

---

## Inspection, drafts, parts, and returns

| Problem | How it works on screen |
|---|---|
| Diagnosis time is not recorded, and the labour is lost if the customer declines the repair. | On the Technician screen, a repair or breakdown shows a Diagnosis and inspection clock against a 30-minute benchmark, plus a start, pause, and complete timer on each task. If the customer declines every repair, the completed diagnosis stays on the estimate as a charge. |
| Inspection is on paper. There is no manual to hand, and no photo of the damaged part. | Digital inspection is a 12-point sheet grouped by brakes, electricals, engine, suspension, transmission, and tyres. Each row has an LMS button with the procedure and torque values. Marking a row Attention shows Damage photo and Damage video, attached to that finding. |
| The technician walks to the parts counter. Work bounces between technician, floor manager, parts, and consultant with no order. | The Stage drafts tab, on Floor and bays, Spare parts, and the Service Consultant screen, has four filters. Inspection required: the technician has not finished the sheet. Services required: the technician described a fault, and the floor manager sets the labour and the price. Parts required: the parts manager quotes price, stock, and arrival from SAP. Customer approval required: priced labour and quoted parts, with the damage photos, for the consultant or the customer to accept or reject line by line. |
| Bin locations live in Excel. A returned part can stay on the invoice. | Spare parts, and the SAP view in the header, show Zone / Rack / Bin for every part. Allocate and issue takes the stock, raises a purchase order if stock has hit the minimum, adds the part to the job card, and tells the technician (with the bin, so they can confirm pickup) and the floor manager. Return puts the stock back and removes the charge from the job card in the same step. |

---

## Notifications, quality, reports, and delivery

| Problem | How it works on screen |
|---|---|
| Handoffs are verbal. The next person is not told when a bike reaches them. | The alerts bell in the header shows an unread count. A bike moving stage notifies the person who now owns it: gate to the consultant, reception to wash or the floor manager, wash finished to the floor manager, assignment and reassignment to the technician (and the one who lost the job), work finished to quality, a failed quality check to the floor manager and the technician, a passed check to wash or the consultant, payment to security and the consultant. A toast appears, and the alert opens the job. |
| Quality control has no photo of what was checked, no locked test ride, no health-card warning, and no recorded rework. | On Quality control, a health-card banner reads MSD and lets the inspector tell the works manager if the card is missing. Every checklist row marked Pass or Fail needs Capture check photo before Pass inspection unlocks. A brake, engine, or breakdown job needs a test ride with out km and in km; in cannot be below out, and more than 20 km is flagged. Reject asks for a reason and who should do the rework, reserves a service bay, and alerts the floor manager and that technician. |
| There is no view of technician income, efficiency, delayed jobs, or how long work sits in a stage. | Reports has eight views, each exportable: technician productivity (time earned, time taken, time available, efficiency, labour income, delayed jobs), live workshop status, stage age, bay utilisation, spare-approval age, promised-time adherence, first-pass quality rejection, and daily revenue. |
| Customer messages are text only, and a bike can leave before payment is confirmed in MSD. | Payment and handover, and the customer phone view, show the itemised invoice. After the UPI payment is confirmed in MSD, the customer gets a receipt and a single-use gate pass. At the exit, security types the pass on Gate and Inward, verifies it, and records the handover. The job closes. If MSD is down, the pass is held. |

---

## What is not solved yet

The flow from the three documents runs on screen. The items below are simulated for the demo, or they are the next step.

### Live MSD 365 and SAP

The header MSD and SAP views are simulators, because this build has no credentials or network path into Royal Enfield's live systems. The screens, retries, and pending-sync state already behave as they would against the real systems. Connecting them means pointing those two connectors at the live APIs.

### Specialised bays, and one job split across two technicians

Wash bays are kept separate from service bays, and the service bay with the least work left is chosen. General, Express, Heavy, and Electrical bays are treated as the same kind of bay. One technician owns the whole job card, so an electrical fault and a service cannot be given to two people.

Next step: tag heavy and electrical work so those jobs prefer the matching bay, and let the floor manager assign a single task to a second technician.

### A late appointment does not free its slot

Appointments show Booked, Confirmed, Arrived, and No-show, but a booking that never arrives is not flipped to No-show when its time passes.

Next step: a confirm or reschedule action on the customer's day-before message, and an automatic No-show 30 minutes after the booked time so the slot returns to the walk-in pool.

### A real camera and microphone

Scan, photo, video, and voice buttons produce a stand-in image or transcript so the demo runs on a laptop with no bike in front of it.

Next step: those buttons open the device camera and microphone, with barcode and plate reading and speech in Tamil, Kannada, Hindi, and English, and keep the one-click stand-in for a desktop demo.

### An ignored alert does not escalate

Alerts arrive immediately, and the centre setting for a 30-minute escalation exists, but an alert nobody acknowledges is not pushed up to the works manager when that time passes.

Next step: after the timeout, mark the alert Escalated and put it at the top of the works manager's inbox.

### One shift for everyone

Promised time and attendance use the centre's 09:00–18:00 window for every person.

Next step: a shift on each row of Team and attendance (morning, general, late) so promised time and assignment use that person's actual start and finish.
