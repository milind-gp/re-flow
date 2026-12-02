# PLAN.md: milestones, blockers and gaps

Condensed from "Smart Workshop: Build Readiness and Plan" (snapshot, 27 Nov 2026).
Work on one milestone at a time. A human approves each exit gate.

## Milestones

| Milestone | Build | Exit gate | PRD phase |
| --- | --- | --- | --- |
| M0 Foundations | Repository, pipeline, design of data and API, development login, roles, sample data, fake MSD, clickable screens | Checks pass; engineer approves design; users or product owner review screens | 0 |
| M1 Core engine | Job states, blockers, audit, outbound queue, retries, inbound changes | Every allowed and refused change tested; outage replay creates no duplicates | 1 |
| M2 Intake and technician | Assisted intake, basic manual assignment, job views, task timers, media, attendance | Phone walkthrough from gate to completed task | 1 |
| M3 Bays and spares | Bays, reassignment and priority controls, full spares flow | Partial approval and failed parts-issue tests pass | 1 |
| M4 Quality and pilot candidate | Wash, FQI, test ride, health card, live board, essential alerts | Demo from inward to simulated handover | 1 |
| M5 Engines | Auto-allocation and PDT in shadow mode | Fixed scenarios repeat exactly; no double booking | 2 |
| M6 Self-service and control | Self-input, manager controls, escalation, reports | Link security and approved report examples pass | 2 |
| M7 Payment and closure | UPI in sandbox or fake, receipt, gate pass, closure | Duplicate callback and MSD-outage tests pass | 3 |

PRD items in a phase but not named above belong to the milestone that builds their module.
In your milestone plan, list any item you cannot place.

Before any pilot (human-led): replace the fake MSD, security testing, user acceptance
and centre setup. Passing M4 does not make the app pilot-ready.

## Pipeline

1. Every change: format, lint, type check, unit tests, secret scan.
2. Before review: integration tests with a real test database and fake MSD, migration test, dependency scan, production build.
3. Main branch: browser tests for main journeys. Add automatic staging release once staging exists (B7).
4. Live release: manual approval, backup check, smoke test, rehearsed rollback. The agent gets no live access.

## Blockers (people must clear these)

| ID | Needed | Blocks |
| --- | --- | --- |
| B1 | MSD API documents, test environment, credentials, named owner | Pilot |
| B2 | Proof MSD supports key writes: inward, work lines, parts issue, labour, PDT, closure | Pilot design |
| B3 | Sign-off of PRD decisions D1-D23 | Pilot |
| B4 | Centre data: operations, FRT, skills, shifts, bays, checklists, test-ride and priority rules | Pilot and engines |
| B5 | Customer SMS through MSD: sender, templates, links, delivery status, Indian SMS registration check | Self-input pilot |
| B6 | Payment gateway, dealer merchant accounts, refund and settlement owners | Live payments |
| B7 | Repository, hosting, domain, login method, secret storage | Staging and pilot |
| B8 | Approved brand assets and screen designs | Final interface |
| B9 | Permission to share requirements with the AI tool; privacy and security review | Sharing now; real data later |
| B10 | Pilot centre, test devices, acceptance testers | Pilot |
| B11 | Product owner, code reviewer, support owner | Pilot and production |
| B12 | Approved voice-to-text provider and languages; email or SMS provider for staff alerts if used | Pilot (voice); those channels |

## Gaps

BUILD_SPEC.md gives temporary defaults for G1, G3-G7, a safe fallback for G2, an assumed
interface for G10, sample data for G11 and demo login for G13. Still open:
G8 screen designs, G9 data model and app API (draft in M0), G12 report formulas
(sign-off before M6), G14 volumes, languages and retention.

## Demo-only exception
For a DEMO, M5 and later may proceed without B-items by using fakes. M6 reports use the
proposed formulas only if the project owner approves them for demo use, and each report
is labelled "provisional".
