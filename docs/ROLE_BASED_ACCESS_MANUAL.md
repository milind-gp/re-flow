# Smart Workshop: Role-Based Access Manual

Who can see what, and who can act at each step. This manual matches the code,
not an intention: every cell below is enforced in one of three places.

| Enforcement point | File | What it does |
| --- | --- | --- |
| Role permission list | `shared/src/types.ts` (`ROLE_PERMISSIONS`) | The permissions a role holds |
| Server guard | `server/src/http/auth.ts` (`requirePermission`, `assertSameCentre`) | Rejects an action or another centre's data |
| Workflow role guard | `server/src/http/routes.ts` (`commandGuards`) | Rejects a stage command by role |
| Row-level job scope | `server/src/http/job-view.ts` (`listJobsForRole`) | Filters the job list a role can read |
| Navigation | `client/src/lib/navigation.ts` (`navForRole`) | Hides screens a role does not use |

Centre isolation applies everywhere: a user only ever sees their own centre, except
Platform Admin. Every action writes an audit entry with the actor, time and reason.

Legend: **A** = full action | **V** = read only | **own** = only their own jobs | **-** = no access.

## 1. Screens and data scope

| Screen or data | Security | Service Consultant | Washing Supervisor | Floor Manager | Technician | Parts Manager | FQI Inspector | Works Manager | Customer link |
| --- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| Live board | V | V | V | V | V | V | V | V | - |
| Gate and inward | A | - | - | - | - | - | - | - | - |
| Gate pass verification | A | - | - | - | - | - | - | - | - |
| Appointments and capacity | - | V | - | V | - | - | - | V | - |
| Reception (VoC, walkaround, PDT) | - | A own | - | V | V own | - | V | V | A own (VoC) |
| Job list (`GET /jobs`) | INWARD and READY_FOR_HANDOVER only | own + centre queue | PRE_WASH and POST_WASH | all | own assigned only | jobs with open spares | FQI queue | all | one job by token |
| Washing queue | - | - | A | A | - | - | - | A | - |
| Floor and bays | - | - | - | A | - | - | - | A | - |
| Technician work | - | - | - | - | A own | - | - | - | - |
| Spare parts | - | - | - | V + structure | - | A | - | V | - |
| Stage drafts (four buckets) | - | approval bucket | - | services bucket | inspection bucket | parts bucket | - | all buckets | - |
| Quality control (FQI) | - | - | - | - | - | - | A | A | - |
| Payment and handover | verify pass | collect and hand over | - | - | - | - | - | A | pay by UPI |
| Workshop control (users, rules) | - | - | - | - | - | - | - | A | - |
| Reports and revenue | - | - | - | - | - | - | - | A + CSV | - |
| Integrations (MSD, SAP) | - | - | - | - | - | - | - | A | - |

## 2. Spare parts and additional work authority

No role can both request and issue a part, or both price and approve one. This is
the separation the source sheet asks for (rows 58-73 and 82).

| Step | Action | Transition | Permission | Technician | Floor Manager | Parts Manager | Service Consultant | Customer | Works Manager |
| :---: | --- | --- | --- | :---: | :---: | :---: | :---: | :---: | :---: |
| 1 | Raise a spare request or a service recommendation, with photos or video | to `REQUESTED` or `DRAFT_BY_TECH` | `recommendation.raise` | A own | - | - | - | - | - |
| 2 | Structure the request, describe the service and price the labour | `REQUESTED` to `STRUCTURED`; `DRAFT_BY_TECH` to `PENDING_APPROVAL` | `spare.structure` | - | A | - | - | - | - |
| 3 | Quote SAP price, stock, bin and vendor ETA | `STRUCTURED` to `QUOTED` | `spare.quote` | - | - | A | - | - | - |
| 4 | Approve or reject each item, recording the channel | `QUOTED` to `APPROVED` or `REJECTED` | `approval.record` | - | - | - | A own | A own | - |
| 5 | Allocate the bin and issue goods, SAP 261 plus the MSD line | `APPROVED` to `ISSUED` | `spare.allocate` | - | - | A | - | - | - |
| 6 | Confirm pickup from the delivery bin | `ISSUED` to `PICKED_UP` | `part.pickup` | A own | - | - | - | - | - |
| 7 | Return or replace a part, SAP 262 and the MSD credit | to `RETURNED` | `spare.allocate` | - | - | A | - | - | - |
| 8 | Cancel an unissued item | to `CANCELLED` | session | A | A | A | A | - | A |
| 9 | Apply a mileage or seasonal recommendation to the job | new operations and structured parts | `voc.capture` | - | - | - | A own | - | A |
| 10 | Record the insurance survey approval | sets `insurance_approved_at` | `insurance.record` | - | - | - | A own | - | A |

A rejected item or service is archived against the vehicle automatically, so the
next visit shows it as a previously declined recommendation.

## 3. Job lifecycle authority

| Transition | Command | Security | Service Consultant | Washing Supervisor | Floor Manager | Technician | Parts Manager | FQI Inspector | Works Manager |
| --- | --- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| none to `INWARD` | `createInward` | A | - | - | - | - | - | - | - |
| Reception sub-steps | `saveVoc`, `saveWalkaround`, `commitPdt` | - | A own | - | V | V own | - | V | V |
| `INWARD` to `PRE_WASH` or `WAITING_FOR_ASSIGNMENT` | `jobCardReady` | - | A | - | A | - | - | - | A |
| `PRE_WASH` to `WAITING_FOR_ASSIGNMENT` | `startPreWash`, `completePreWash` | - | - | A | A | - | - | - | A |
| `POST_WASH` to `READY_FOR_DELIVERY` | `startPostWash`, `completePostWash` | - | - | A | A | - | - | - | A |
| `WAITING_FOR_ASSIGNMENT` to `ASSIGNED` | `assign` (alloc-v1 or manual) | - | - | - | A | - | - | - | A |
| Change technician, bay or priority | `reassign`, `unassign`, bay status | - | - | - | A | - | - | - | A |
| `ASSIGNED` to `IN_PROGRESS` to `READY_FOR_FQI` | `startTask`, `pauseTask`, `resumeTask`, `completeTask` | - | - | - | A (time correction) | A own | - | - | A (time correction) |
| `READY_FOR_FQI` to `FQI_IN_PROGRESS` | `startFqi` | - | - | - | - | - | - | A | A |
| to `POST_WASH` or `READY_FOR_DELIVERY` | `passFqi` | - | - | - | - | - | - | A | A |
| to `FQI_REWORK` | `rejectFqi` | - | - | - | - | - | - | A | A |
| `READY_FOR_DELIVERY` to `READY_FOR_HANDOVER` | `startPayment`, `settlePayment` | - | A own | - | - | - | - | - | A |
| `READY_FOR_HANDOVER` to `CLOSED` | `verifyGatePass` then `handOver` | A | A | - | - | - | - | - | A |
| any open stage to `CANCELLED` | `msdCancelled` | - | - | - | - | - | - | - | A |

## 4. Permission matrix by role

The permissions each role holds, as declared in `ROLE_PERMISSIONS`.

| Permission | Security | SC | Technician | Floor Manager | Parts Manager | Washing Supervisor | FQI Inspector | Works Manager |
| --- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `inward.create` | A | - | - | - | - | - | - | - |
| `voc.capture` | - | A | - | - | - | - | - | - |
| `job.view.all` | - | - | - | A | - | - | - | A |
| `job.view.own` | - | A | A | - | - | - | - | - |
| `job.view.gate` | A | - | - | - | - | - | - | - |
| `job.view.queue` | - | A | - | - | A | A | A | - |
| `task.run` | - | - | A | - | - | - | - | - |
| `labour.correct` | - | - | - | A | - | - | - | A |
| `recommendation.raise` | - | - | A | - | - | - | - | - |
| `spare.structure` | - | - | - | A | - | - | - | - |
| `spare.quote` | - | - | - | - | A | - | - | - |
| `spare.allocate` | - | - | - | - | A | - | - | - |
| `approval.record` | - | A | - | - | - | - | - | - |
| `insurance.record` | - | A | - | - | - | - | - | A |
| `part.pickup` | - | - | A | - | - | - | - | - |
| `wash.act` | - | - | - | - | - | A | - | - |
| `fqi.act` | - | - | - | - | - | - | A | - |
| `job.assign` | - | - | - | A | - | - | - | A |
| `bay.manage` | - | - | - | A | - | - | - | A |
| `pdt.manage` | - | A | - | - | - | - | - | - |
| `payment.handover` | - | A | - | - | - | - | - | - |
| `gatepass.verify` | A | - | - | - | - | - | - | - |
| `sc.reassign` | - | - | - | - | - | - | - | A |
| `settings.manage` | - | - | - | - | - | - | - | A |
| `dashboard.view` | - | A | - | - | - | - | - | A |
| `reports.view` | - | - | - | - | - | - | - | A |
| `attendance.self` | A | A | A | A | A | A | A | A |

Platform Admin sits outside a centre. It can read every screen and use the
integration simulators, and it is impossible to enable this account type in a
production login (`server/src/http/auth.ts`, `isDemoMode`).

## 5. Where each rule lives

```mermaid
flowchart LR
  subgraph declared [Declared once]
    RolePermissions["ROLE_PERMISSIONS<br/>shared/src/types.ts"]
    NavForRole["navForRole<br/>client/src/lib/navigation.ts"]
  end
  subgraph enforced [Enforced on the server]
    RequirePermission["requirePermission<br/>server/src/http/auth.ts"]
    AssertCentre["assertSameCentre<br/>server/src/http/auth.ts"]
    CommandGuards["commandGuards<br/>server/src/http/routes.ts"]
    ListJobs["listJobsForRole<br/>server/src/http/job-view.ts"]
  end
  RolePermissions --> RequirePermission
  RolePermissions --> CommandGuards
  NavForRole -->|"hides screens"| UI["Role screens"]
  AssertCentre -->|"centre isolation"| UI
  ListJobs -->|"row scope"| UI
```

Adding a permission means three edits: declare it in `Permission` and the role list,
guard the route with `requirePermission`, then use it in the screen.
