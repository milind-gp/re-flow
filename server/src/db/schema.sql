-- Royal Enfield Smart Workshop — SQLite schema
-- Covers BUILD_SPEC.md, PRD.md §11 core data, and AUDIT_ADDENDUM.md §2.
-- All money in paise (integer). All timestamps ISO-8601 UTC strings.

PRAGMA foreign_keys = ON;
PRAGMA journal_mode = WAL;

-- ---------------------------------------------------------------------------
-- Tenancy & people
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS centres (
  id              TEXT PRIMARY KEY,
  name            TEXT NOT NULL,
  city            TEXT NOT NULL,
  timezone        TEXT NOT NULL DEFAULT 'Asia/Kolkata',
  address         TEXT,
  created_at      TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS centre_settings (
  centre_id       TEXT PRIMARY KEY REFERENCES centres(id) ON DELETE CASCADE,
  version         INTEGER NOT NULL DEFAULT 1,
  payload         TEXT NOT NULL,       -- JSON CentreSettings
  updated_at      TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS users (
  id              TEXT PRIMARY KEY,
  centre_id       TEXT NOT NULL REFERENCES centres(id) ON DELETE CASCADE,
  name            TEXT NOT NULL,
  role            TEXT NOT NULL,
  employee_code   TEXT,
  phone           TEXT,
  active          INTEGER NOT NULL DEFAULT 1,
  created_at      TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_users_centre ON users(centre_id, role);

CREATE TABLE IF NOT EXISTS attendance_logs (
  id              TEXT PRIMARY KEY,
  user_id         TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  centre_id       TEXT NOT NULL,
  check_in_at     TEXT,
  check_out_at    TEXT,
  break_start_at  TEXT,
  break_end_at    TEXT,
  available       INTEGER NOT NULL DEFAULT 0,
  corrected_by_user_id TEXT,
  correction_reason    TEXT,
  created_at      TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_attendance_user_date ON attendance_logs(user_id, check_in_at);

CREATE TABLE IF NOT EXISTS technician_profiles (
  user_id         TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  centre_id       TEXT NOT NULL,
  skills          TEXT NOT NULL,       -- JSON [{specialisation, level}]
  max_open_jobs   INTEGER NOT NULL DEFAULT 5
);

-- ---------------------------------------------------------------------------
-- Bays
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS bays (
  id              TEXT PRIMARY KEY,
  centre_id       TEXT NOT NULL REFERENCES centres(id) ON DELETE CASCADE,
  code            TEXT NOT NULL,
  capability      TEXT NOT NULL,
  status          TEXT NOT NULL DEFAULT 'FREE',
  blocked_reason  TEXT,
  UNIQUE (centre_id, code)
);

-- A bay may never have two live reservations (BUILD_SPEC §9).
CREATE TABLE IF NOT EXISTS bay_reservations (
  id              TEXT PRIMARY KEY,
  bay_id          TEXT NOT NULL REFERENCES bays(id) ON DELETE CASCADE,
  job_id          TEXT NOT NULL,
  centre_id       TEXT NOT NULL,
  created_at      TEXT NOT NULL,
  released_at     TEXT,
  release_reason  TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_bay_live_reservation
  ON bay_reservations(bay_id) WHERE released_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_bay_res_job ON bay_reservations(job_id);

-- ---------------------------------------------------------------------------
-- Appointments (AUD-1)
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS appointments (
  id              TEXT PRIMARY KEY,
  centre_id       TEXT NOT NULL REFERENCES centres(id) ON DELETE CASCADE,
  customer_name   TEXT NOT NULL,
  phone           TEXT NOT NULL,
  registration_no TEXT NOT NULL,
  model           TEXT NOT NULL,
  scheduled_at    TEXT NOT NULL,
  source          TEXT NOT NULL,
  service_category TEXT NOT NULL,
  status          TEXT NOT NULL,
  reminders_sent  TEXT NOT NULL DEFAULT '[]',
  job_type        TEXT NOT NULL,
  notes           TEXT,
  created_at      TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_appt_centre_date ON appointments(centre_id, scheduled_at);

-- ---------------------------------------------------------------------------
-- Vehicles & customers (mirrors of MSD masters)
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS vehicles (
  id              TEXT PRIMARY KEY,
  centre_id       TEXT NOT NULL,
  registration_no TEXT NOT NULL,
  vin             TEXT NOT NULL UNIQUE,
  model           TEXT NOT NULL,
  colour          TEXT,
  customer_name   TEXT NOT NULL,
  customer_phone  TEXT NOT NULL,
  purchase_date   TEXT,
  last_service_at TEXT,
  last_service_km INTEGER,
  unsold_recommendations TEXT NOT NULL DEFAULT '[]',
  UNIQUE (centre_id, registration_no)
);
CREATE INDEX IF NOT EXISTS idx_vehicle_plate ON vehicles(registration_no);

-- ---------------------------------------------------------------------------
-- Jobs
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS jobs (
  id                     TEXT PRIMARY KEY,
  centre_id              TEXT NOT NULL REFERENCES centres(id),
  job_card_no            TEXT NOT NULL,
  inward_token           TEXT NOT NULL,
  vin                    TEXT NOT NULL,
  registration_no        TEXT NOT NULL,
  model                  TEXT NOT NULL,
  customer_name          TEXT NOT NULL,
  customer_phone         TEXT NOT NULL,
  customer_category      TEXT NOT NULL,
  job_type               TEXT NOT NULL,
  priority               TEXT NOT NULL,
  priority_override_reason TEXT,
  stage                  TEXT NOT NULL,
  blockers               TEXT NOT NULL DEFAULT '[]',
  flags                  TEXT NOT NULL DEFAULT '[]',
  version                INTEGER NOT NULL DEFAULT 1,
  assigned_technician_id TEXT,
  assigned_bay_id        TEXT,
  owner_sc_user_id       TEXT,
  committed_pdt_iso      TEXT,
  committed_pdt_pending  INTEGER NOT NULL DEFAULT 0,
  recommended_pdt_iso    TEXT,
  recommended_pdt_status TEXT NOT NULL DEFAULT 'OK',
  insurance_approved_at  TEXT,
  inward_at              TEXT NOT NULL,
  job_card_ready_at      TEXT,
  wash_completed_at      TEXT,
  assigned_at            TEXT,
  work_started_at        TEXT,
  fqi_passed_at          TEXT,
  ready_for_delivery_at  TEXT,
  closed_at              TEXT,
  cancelled_at           TEXT,
  delay_episode_open     INTEGER NOT NULL DEFAULT 0,
  fast_track             INTEGER NOT NULL DEFAULT 0,
  appointment_id         TEXT,
  created_at             TEXT NOT NULL,
  updated_at             TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_jobs_centre_stage ON jobs(centre_id, stage);
CREATE INDEX IF NOT EXISTS idx_jobs_tech ON jobs(assigned_technician_id, stage);
CREATE UNIQUE INDEX IF NOT EXISTS ux_jobs_open_vehicle
  ON jobs(centre_id, vin) WHERE stage NOT IN ('CLOSED','CANCELLED');

CREATE TABLE IF NOT EXISTS job_operations (
  id                    TEXT PRIMARY KEY,
  job_id                TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  operation_id          TEXT NOT NULL,
  code                  TEXT NOT NULL,
  description           TEXT NOT NULL,
  frt_minutes           INTEGER NOT NULL,
  specialisation        TEXT NOT NULL,
  minimum_level         TEXT NOT NULL,
  frt_earned_minutes    INTEGER NOT NULL,
  status                TEXT NOT NULL DEFAULT 'NOT_STARTED',
  actual_minutes        INTEGER NOT NULL DEFAULT 0,
  started_at            TEXT,
  completed_at          TEXT,
  recommendation_source TEXT,
  sequence              INTEGER NOT NULL DEFAULT 0,
  corrected             INTEGER NOT NULL DEFAULT 0,
  rework                INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_job_ops ON job_operations(job_id);

CREATE TABLE IF NOT EXISTS labour_events (
  id              TEXT PRIMARY KEY,
  job_id          TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  operation_id    TEXT NOT NULL,
  technician_id   TEXT NOT NULL,
  kind            TEXT NOT NULL,       -- START | PAUSE | RESUME | COMPLETE | CORRECTION
  at              TEXT NOT NULL,
  minutes         INTEGER,
  reason          TEXT,
  actor_user_id   TEXT
);
CREATE INDEX IF NOT EXISTS idx_labour_job ON labour_events(job_id);

CREATE TABLE IF NOT EXISTS stage_events (
  id              TEXT PRIMARY KEY,
  job_id          TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  command         TEXT NOT NULL,
  from_stage      TEXT,
  to_stage        TEXT NOT NULL,
  actor_user_id   TEXT,
  actor_label     TEXT NOT NULL,
  reason          TEXT,
  at              TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_stage_events_job ON stage_events(job_id, at);

-- ---------------------------------------------------------------------------
-- VoC, walkaround, technical inspection, wash (AUD-3, AUD-4)
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS voc_records (
  id                  TEXT PRIMARY KEY,
  job_id              TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  mode                TEXT NOT NULL,
  complaints          TEXT NOT NULL DEFAULT '[]',
  test_ride_findings  TEXT,
  audio_media_id      TEXT,
  voice_transcript    TEXT,
  submitted_at        TEXT NOT NULL,
  submitted_by_user_id TEXT,
  reviewed_by_sc_user_id TEXT
);

CREATE TABLE IF NOT EXISTS voc_links (
  id              TEXT PRIMARY KEY,
  job_id          TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  token_hash      TEXT NOT NULL UNIQUE,
  expires_at      TEXT NOT NULL,
  used_at         TEXT,
  created_at      TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS walkarounds (
  id                    TEXT PRIMARY KEY,
  job_id                TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  odometer              INTEGER NOT NULL,
  fuel_level            INTEGER NOT NULL,
  observations          TEXT NOT NULL DEFAULT '[]',
  completed_at          TEXT NOT NULL,
  completed_by_user_id  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS technical_inspections (
  id                    TEXT PRIMARY KEY,
  job_id                TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  items                 TEXT NOT NULL DEFAULT '[]',
  completed_at          TEXT,
  completed_by_user_id  TEXT
);

CREATE TABLE IF NOT EXISTS wash_records (
  id                TEXT PRIMARY KEY,
  job_id            TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  kind              TEXT NOT NULL,
  started_at        TEXT,
  completed_at      TEXT,
  before_photo_id   TEXT,
  after_photo_id    TEXT,
  skipped           INTEGER NOT NULL DEFAULT 0,
  skip_reason       TEXT,
  supervisor_user_id TEXT
);

CREATE TABLE IF NOT EXISTS media_assets (
  id              TEXT PRIMARY KEY,
  job_id          TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  owner_kind      TEXT NOT NULL,
  owner_ref       TEXT NOT NULL,
  angle           TEXT NOT NULL,
  caption         TEXT,
  media_kind      TEXT NOT NULL DEFAULT 'PHOTO',
  data_url        TEXT NOT NULL,
  created_at      TEXT NOT NULL,
  created_by_user_id TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_media_job ON media_assets(job_id);

-- ---------------------------------------------------------------------------
-- Spares & additional work (BUILD_SPEC §11, AUD-5)
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS spare_requests (
  id                TEXT PRIMARY KEY,
  job_id            TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  raised_by_user_id TEXT NOT NULL,
  voice_note        TEXT,
  voice_transcript  TEXT,
  created_at        TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS spare_items (
  id                    TEXT PRIMARY KEY,
  request_id            TEXT NOT NULL REFERENCES spare_requests(id) ON DELETE CASCADE,
  job_id                TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  state                 TEXT NOT NULL,
  description           TEXT NOT NULL,
  part_number           TEXT,
  quantity              INTEGER NOT NULL DEFAULT 1,
  is_blocking           INTEGER NOT NULL DEFAULT 1,
  price_per_unit_paise  INTEGER,
  stock_status          TEXT,
  eta_iso               TEXT,
  bin_location          TEXT,
  quoted_at             TEXT,
  approved_at           TEXT,
  approval_channel      TEXT,
  approved_by_sc_id     TEXT,
  issued_at             TEXT,
  picked_up_at          TEXT,
  return_reason         TEXT,
  linked_photo_ids      TEXT NOT NULL DEFAULT '[]',
  sap_document_no       TEXT,
  replacement_for_item_id TEXT,
  updated_at            TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_spare_job ON spare_items(job_id, state);

CREATE TABLE IF NOT EXISTS additional_work (
  id                TEXT PRIMARY KEY,
  job_id            TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  description       TEXT NOT NULL,
  labour_minutes    INTEGER NOT NULL DEFAULT 0,
  estimated_cost_paise INTEGER NOT NULL DEFAULT 0,
  state             TEXT NOT NULL,
  raised_by_user_id TEXT NOT NULL,
  raised_at         TEXT NOT NULL,
  decided_at        TEXT,
  linked_photo_ids  TEXT NOT NULL DEFAULT '[]',
  is_labour_only    INTEGER NOT NULL DEFAULT 0
);

-- ---------------------------------------------------------------------------
-- Allocation & PDT
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS allocation_decisions (
  id                      TEXT PRIMARY KEY,
  job_id                  TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  centre_id               TEXT NOT NULL,
  created_at              TEXT NOT NULL,
  rule_version            TEXT NOT NULL,
  outcome                 TEXT NOT NULL,
  chosen_technician_id    TEXT,
  suggested_technician_id TEXT,
  candidates              TEXT NOT NULL DEFAULT '[]',
  reason_text             TEXT NOT NULL,
  bay_id                  TEXT,
  input_snapshot_hash     TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_alloc_job ON allocation_decisions(job_id, created_at);

CREATE TABLE IF NOT EXISTS pdt_versions (
  id                 TEXT PRIMARY KEY,
  job_id             TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  kind               TEXT NOT NULL,
  value_iso          TEXT,
  status             TEXT NOT NULL,
  created_at         TEXT NOT NULL,
  created_by_user_id TEXT,
  reason             TEXT,
  factors            TEXT,
  breakdown          TEXT,
  rule_version       TEXT NOT NULL,
  supersedes_id      TEXT
);
CREATE INDEX IF NOT EXISTS idx_pdt_job ON pdt_versions(job_id, created_at);

-- ---------------------------------------------------------------------------
-- Quality (BUILD_SPEC §12)
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS inspection_cycles (
  id                    TEXT PRIMARY KEY,
  job_id                TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  cycle_number          INTEGER NOT NULL,
  checklist_version_id  TEXT NOT NULL,
  checklist_name        TEXT NOT NULL,
  answers               TEXT NOT NULL DEFAULT '[]',
  general_remarks       TEXT NOT NULL DEFAULT '',
  started_at            TEXT NOT NULL,
  completed_at          TEXT,
  outcome               TEXT,
  rejected_reason       TEXT,
  inspector_user_id     TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_insp_job ON inspection_cycles(job_id);

CREATE TABLE IF NOT EXISTS test_rides (
  id                  TEXT PRIMARY KEY,
  job_id              TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  inspection_cycle_id TEXT NOT NULL,
  out_km              INTEGER NOT NULL,
  in_km               INTEGER NOT NULL,
  distance_km         INTEGER NOT NULL,
  flagged             INTEGER NOT NULL DEFAULT 0,
  notes               TEXT,
  recorded_at         TEXT NOT NULL,
  recorded_by_user_id TEXT NOT NULL
);

-- ---------------------------------------------------------------------------
-- Payment, invoice & gate pass (BUILD_SPEC §14)
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS payments (
  id                TEXT PRIMARY KEY,
  job_id            TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  invoice_ref       TEXT NOT NULL,
  amount_paise      INTEGER NOT NULL,
  currency          TEXT NOT NULL DEFAULT 'INR',
  state             TEXT NOT NULL,
  gateway_ref       TEXT,
  created_at        TEXT NOT NULL,
  updated_at        TEXT NOT NULL,
  failure_reason    TEXT,
  msd_confirmed     INTEGER NOT NULL DEFAULT 0,
  duplicate_flagged INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_payments_job ON payments(job_id);

CREATE TABLE IF NOT EXISTS gate_passes (
  id            TEXT PRIMARY KEY,
  job_id        TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  code          TEXT NOT NULL UNIQUE,
  issued_at     TEXT NOT NULL,
  used_at       TEXT,
  revoked_at    TEXT,
  revoke_reason TEXT
);

CREATE TABLE IF NOT EXISTS receipts (
  id            TEXT PRIMARY KEY,
  job_id        TEXT NOT NULL,
  payment_id    TEXT NOT NULL,
  receipt_no    TEXT NOT NULL,
  amount_paise  INTEGER NOT NULL,
  issued_at     TEXT NOT NULL,
  payload       TEXT NOT NULL
);

-- ---------------------------------------------------------------------------
-- Notifications, audit, outbox
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS notifications (
  id                 TEXT PRIMARY KEY,
  job_id             TEXT,
  centre_id          TEXT NOT NULL,
  recipient_role     TEXT NOT NULL,
  recipient_user_id  TEXT,
  recipient_phone    TEXT,
  channel            TEXT NOT NULL,
  template_key       TEXT NOT NULL,
  title              TEXT NOT NULL,
  body               TEXT NOT NULL,
  status             TEXT NOT NULL,
  created_at         TEXT NOT NULL,
  acknowledged_at    TEXT,
  attachment_kind    TEXT,
  attachment_ref     TEXT
);
CREATE INDEX IF NOT EXISTS idx_notif_centre ON notifications(centre_id, created_at);
CREATE INDEX IF NOT EXISTS idx_notif_job ON notifications(job_id);

CREATE TABLE IF NOT EXISTS audit_events (
  id            TEXT PRIMARY KEY,
  centre_id     TEXT NOT NULL,
  job_id        TEXT,
  actor_user_id TEXT,
  actor_label   TEXT NOT NULL,
  action        TEXT NOT NULL,
  entity        TEXT NOT NULL,
  entity_id     TEXT NOT NULL,
  before        TEXT,
  after         TEXT,
  reason        TEXT,
  at            TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_audit_job ON audit_events(job_id, at);

CREATE TABLE IF NOT EXISTS outbox_messages (
  id                 TEXT PRIMARY KEY,
  job_id             TEXT,
  centre_id          TEXT NOT NULL,
  target             TEXT NOT NULL,     -- MSD | SAP | PAYMENT | MESSAGE
  operation          TEXT NOT NULL,
  payload            TEXT NOT NULL,
  idempotency_key    TEXT NOT NULL UNIQUE,
  state              TEXT NOT NULL,     -- PENDING | SENT | CONFIRMED | RETRY | FAILED
  attempts           INTEGER NOT NULL DEFAULT 0,
  next_attempt_at    TEXT,
  last_error         TEXT,
  response_payload   TEXT,
  created_at         TEXT NOT NULL,
  updated_at         TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_outbox_state ON outbox_messages(state, next_attempt_at);
CREATE INDEX IF NOT EXISTS idx_outbox_job ON outbox_messages(job_id, created_at);

CREATE TABLE IF NOT EXISTS idempotency_keys (
  key         TEXT PRIMARY KEY,
  scope       TEXT NOT NULL,
  result      TEXT NOT NULL,
  created_at  TEXT NOT NULL
);

-- ---------------------------------------------------------------------------
-- Simulated ERP: MSD 365 (AUDIT_ADDENDUM §2.2)
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS msd_job_cards (
  id                 TEXT PRIMARY KEY,
  centre_id          TEXT NOT NULL,
  job_card_no        TEXT NOT NULL UNIQUE,
  inward_token       TEXT NOT NULL,
  vin                TEXT NOT NULL,
  registration_no    TEXT NOT NULL,
  model              TEXT NOT NULL,
  customer_name      TEXT NOT NULL,
  customer_phone     TEXT NOT NULL,
  customer_category  TEXT NOT NULL,
  job_type           TEXT NOT NULL,
  status             TEXT NOT NULL,
  assigned_technician TEXT,
  bay_code           TEXT,
  recommended_pdt    TEXT,
  committed_pdt      TEXT,
  owner_sc           TEXT,
  estimate_paise     INTEGER NOT NULL DEFAULT 0,
  invoice_paise      INTEGER NOT NULL DEFAULT 0,
  health_card_present INTEGER NOT NULL DEFAULT 1,
  created_at         TEXT NOT NULL,
  updated_at         TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS msd_estimate_lines (
  id            TEXT PRIMARY KEY,
  job_card_no   TEXT NOT NULL REFERENCES msd_job_cards(job_card_no) ON DELETE CASCADE,
  kind          TEXT NOT NULL,
  description   TEXT NOT NULL,
  quantity      INTEGER NOT NULL DEFAULT 1,
  unit_paise    INTEGER NOT NULL,
  amount_paise  INTEGER NOT NULL,
  state         TEXT NOT NULL DEFAULT 'OPEN',
  source_ref    TEXT
);
CREATE INDEX IF NOT EXISTS idx_msd_lines ON msd_estimate_lines(job_card_no);

CREATE TABLE IF NOT EXISTS msd_sync_log (
  id            TEXT PRIMARY KEY,
  job_card_no   TEXT,
  operation     TEXT NOT NULL,
  direction     TEXT NOT NULL,       -- OUTBOUND | INBOUND
  idempotency_key TEXT,
  payload       TEXT NOT NULL,
  result        TEXT NOT NULL,
  detail        TEXT,
  at            TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_msd_sync_at ON msd_sync_log(at);

-- ---------------------------------------------------------------------------
-- Simulated ERP: SAP MM/WM (AUDIT_ADDENDUM §2.3)
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS sap_parts (
  part_number        TEXT PRIMARY KEY,
  description        TEXT NOT NULL,
  compatibility      TEXT NOT NULL DEFAULT '[]',
  unit_price_paise   INTEGER NOT NULL,
  stock_qty          INTEGER NOT NULL DEFAULT 0,
  reserved_qty       INTEGER NOT NULL DEFAULT 0,
  min_stock_level    INTEGER NOT NULL DEFAULT 0,
  reorder_qty        INTEGER NOT NULL DEFAULT 0,
  zone_code          TEXT NOT NULL,
  rack_code          TEXT NOT NULL,
  bin_code           TEXT NOT NULL,
  supplier           TEXT NOT NULL,
  updated_at         TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sap_goods_movements (
  id            TEXT PRIMARY KEY,
  document_no   TEXT NOT NULL,
  type          TEXT NOT NULL,      -- 261 issue | 262 return
  part_number   TEXT NOT NULL,
  quantity      INTEGER NOT NULL,
  job_id        TEXT,
  job_card_no   TEXT,
  bin_code      TEXT NOT NULL,
  at            TEXT NOT NULL,
  actor_label   TEXT NOT NULL,
  note          TEXT
);
CREATE INDEX IF NOT EXISTS idx_sap_mv_part ON sap_goods_movements(part_number, at);

CREATE TABLE IF NOT EXISTS sap_purchase_orders (
  po_number            TEXT PRIMARY KEY,
  part_number          TEXT NOT NULL,
  description          TEXT NOT NULL,
  quantity             INTEGER NOT NULL,
  vendor               TEXT NOT NULL,
  status               TEXT NOT NULL,
  created_at           TEXT NOT NULL,
  expected_delivery_at TEXT NOT NULL
);

-- ---------------------------------------------------------------------------
-- Simulated ERP: chaos switches & demo state
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS sim_controls (
  key         TEXT PRIMARY KEY,
  value       TEXT NOT NULL,
  updated_at  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS clock_state (
  id          TEXT PRIMARY KEY,
  offset_minutes INTEGER NOT NULL DEFAULT 0,
  updated_at  TEXT NOT NULL
);

-- ---------------------------------------------------------------------------
-- Historical completions used by pdt-v1 history factor & reports
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS labour_history (
  id                TEXT PRIMARY KEY,
  centre_id         TEXT NOT NULL,
  job_type          TEXT NOT NULL,
  operation_id      TEXT NOT NULL,
  frt_minutes       INTEGER NOT NULL,
  actual_minutes    INTEGER NOT NULL,
  clean_sample      INTEGER NOT NULL DEFAULT 1,
  completed_at      TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_hist_op ON labour_history(centre_id, operation_id);

CREATE TABLE IF NOT EXISTS bay_hours (
  id            TEXT PRIMARY KEY,
  centre_id     TEXT NOT NULL,
  bay_id        TEXT NOT NULL,
  day           TEXT NOT NULL,
  billable_minutes  INTEGER NOT NULL DEFAULT 0,
  available_minutes INTEGER NOT NULL DEFAULT 540
);
CREATE INDEX IF NOT EXISTS idx_bay_hours ON bay_hours(centre_id, day);
