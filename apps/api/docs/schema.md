# Database schema — orientation

Source of truth is `src/db/schema/` (Drizzle): one file per entity group below,
named after each heading, behind the `index.ts` barrel that `db` and
`drizzle.config.ts` read. This document is the map, not the definition — when
they disagree, the code wins. Change flow: edit the group's file →
`bun run db:generate` → `bun run db:migrate`; a new file also gets its
`export *` line in the barrel (`.claude/rules/schema.md`, "Registration"). What
may be added by hand to a generated migration is in
`.claude/rules/database.md`.

## Entity groups

**Identity & access** (`access.ts`)

- `roles`, `role_permissions` — the RBAC matrix as data: role × menu ×
  access_mode (`view`/`manage`) × scope (`all`/`dept`/`self`). Seeded, edited
  from the UM menus. `roles.slug` is derived from the name and rewritten with it
  on a rename, so its unique index keeps names unique (a role renamed before
  migration 0081 keeps its old slug until its next rename). `roles.key` says which
  seeded role a row is and never changes: the seed and account provisioning look
  roles up by it, and a role an administrator made has none.
- `users` — login accounts. Linked to an employee by **NIK** (string), not by
  FK id — see known-issues: renaming an employee's NIK orphans the account.
  `role_id` is the account's **default** role. `updated_at` is when an admin
  last changed the account (not the person's own password change, login or
  role switch); the list orders by it, inactive last. Stamped by the writers.
- `user_roles` — the roles an account holds **beyond** its default
  (`user_id` cascade, `role_id` restrict; PK on the pair, index on `role_id`).
  An account's role set is `users.role_id` plus these rows; a session acts as
  one of them (design D16).
- `devices` — kiosk displays (all four kinds) with their own auth. `updated_at`
  is the list order's key: an admin's create, edit, switch on or off, running-text
  replace or pairing link stamps it; a TV's heartbeat (`last_seen_at`), consuming a
  pairing link and Fleet Setting dropping a pick never do.
- `integration_clients` — other services that read from Universe: name,
  sha256 of the token (never the token), its shown prefix, `scopes text[]`,
  `allowed_ips text[]` (empty = any), creator, `updated_at` (the list order's key: an admin's create, rotate, revoke or
  date change stamps it, a service's reads never do), last use, `valid_from` /
  `valid_until` (site dates, inclusive; null end = never), and a revoke stamp instead of deletion. Rotating rewrites the hash
  and prefix in place. A live name is unique case-insensitively
  (`integration_clients_live_name_idx`, partial on `revoked_at is null`).

**Master data catalogues** (spreadsheet-importable; `catalogues.ts`)

- Units: `unit_types` (with `kind`, the silhouette the phone draws: enum `unit_kind`, default `other`), `unit_brands`, `unit_models`, `unit_classes`
- SIMPER (operator skill licences): `simper_types`, `simper_codes`
- Organisation: `departments`, `companies`, `positions`, `mess`

**People** (`people.ts`)

- `employees` — the personnel record (photo on disk under `PHOTO_DIR`, path in
  the row), status, department, position, mess, blood type, MCU result, and
  an optional `email` (a company `@ungguldinamika.co.id` address, lowercased,
  not unique; the Users form copies it into an account, docs/prd.md →
  _Accounts and roles_).
- `employee_photo_submissions` — a profile photo an employee sent from the
  phone, waiting for an admin (docs/prd.md → _Profile photo from the phone_).
  `file_name` lives under `PHOTO_DIR`; `status` is `pending` / `approved` /
  `rejected`, with `reject_reason`, `reviewed_by` (`users`, set null on
  delete) and `reviewed_at`. A partial unique index allows one `pending` row
  per employee; `(employee_id, submitted_at desc)` serves "the latest of this
  person" and the cascade. Never read by a wall or the ID card: only approval copies
  the file name into `employees.photo_file_name`. Cascades from `employees`.
- `employee_skills` — employee × SIMPER code; what units they may operate.

**Fleet** (`fleet.ts`)

- `units` — the machines; keyed by unit code, classed and typed via the
  catalogues. Since 2026-09-04 a unit also carries **where it is working
  today**: `work_area` (free text, null when it is not part of today's
  operation), `transport_unit_id` (the bus or manhaul that brings its crew,
  route-enforced type BUS or MANHAUL TRUCK), and `fleet_support` — the flag
  that puts a unit on the board without a formation. All three are facts about
  a unit rather than a fleet, because a dozer or a water truck has a location
  and a ride while belonging to no formation.
- `bus_schedules` — crew transport schedule.
- `fleets` — a leader unit and nothing else. `leader_unit_id` is unique (a unit
  leads at most one fleet) and _is_ the fleet's identity — no name column, and
  **no type check**: a formation led by a road unit or a dump truck is
  legitimate (owner, 2026-09-04), which is why the column no longer says
  `digger`. The area and the transport it used to hold moved to `units`; a
  fleet's area is its leader's, and "one formation cannot span two areas" is
  enforced when members are written rather than by storing it twice.
- `fleet_units` — the fleet's haulers; `unit_id` unique across the table, so
  a unit hauls for at most one fleet. Rows cascade with their fleet.
- `unit_status_history` — append-only trail of status changes with mandatory
  reasons. Current status stays _derived_ from `units.breakdown`/`standby`
  (breakdown wins); this table answers "since when, and why". Every writer of
  those two flags appends here in the same transaction: Status Unit's dialog
  with the typed reason, the fleet import and the Fleet Setting form through
  `recordingStatusChanges` (`modules/fleet/status-history.ts`), only for a
  unit whose status changed. Each row keeps its actor (#204) like
  `fleet_plan_history`: `actor_user_id` (set null) beside `actor_name`, both
  null on rows older than the columns.
- `fleet_plan_slots` — the standing PLAN pairings. `employee_id` unique (an
  operator holds one unit); max-2-per-unit and the Day/Night pair rule are
  route-enforced (they need the roster, which the table cannot see).
- `fleet_plan_default_imports` — one row per committed PLAN import (`file_name`,
  `actor_user_id` set null, `actor_name`, `created_at`); the newest row
  describes the saved default and older rows stay as the audit trail.
- `fleet_plan_defaults` — the saved default PLAN, replaced whole by each import
  (the live `fleet_plan_slots` is not touched). `import_id` cascades from the
  import row, `unit_id` is `restrict`, `employee_id` is `set null` (`nik` and
  `name` are kept as at import); unique index on `employee_id` (nulls allowed)
  and an index on `unit_id`. Reset reads it; nothing else does.
- `fleet_plan_history` — append-only trail of PLAN pairing changes:
  `action` (`assigned`/`released`), `source` (`board`/`import`/`migration`/
  `reset`/`generate`),
  the operator's `nik` and `name` as they were, and the actor's user id and
  name. Written in the same transaction as the slot write; read only by the
  history route. `unit_id` is `restrict` like `unit_status_history` (a unit
  with a past is deactivated, not deleted); `employee_id` and `actor_user_id`
  are `set null`, so the trail never blocks removing a person — the kept
  `nik`/`name` still say who it was. `created_at` defaults to
  `clock_timestamp()`, not `now()`, so the release and assignment an import
  move writes in one transaction still read in order.
- `fleet_spare_transports` — the buses the spare pool rides, as the last Fleet
  Setting import set them: at most two, one `work_area` between them,
  `position` in file order; replaced whole by each import. A board copies them
  when it is built. `transport_unit_id` is `restrict`.
- `allocation_priorities` — the order the engine crews vacant units in when
  operators are short: one row per unit description (exactly as
  `units.description` spells it, unique), `rank` 1 crewed first. A description
  with no row is unranked and sorts last.

**Roster** (monthly, imported from spreadsheet; `roster.ts`)

- `roster_documents` — one upload per month × department; approval state.
- `roster_days` — the per-employee per-day shift codes (`roster_code` enum).
- `roster_revisions`, `roster_revision_items` — post-approval corrections as
  explicit revision records, never silent edits.
- `roster_corrections` — one person's day set by hand above what unggul_att
  says (`from_code`, `to_code`, `reason`), laid over every pull that covers its
  date. Withdrawing stamps `revoked_at`; at most one live row per person-day
  (partial unique index). Employee and both user columns `restrict`.
- `induction_holds` — the system's own `aktif → standby` writes for a first day
  back from leave, so the next day's run releases exactly those. Unique on
  (`employee_id`, `date`); `released_at` null while the hold stands. Cascades
  from `employees`.
- The `shift_kind` enum (`day`/`night`) lives here: the timeline, the board,
  the tickets, the points and the phone's notices all import it.

**Displays & schedule** (`displays.ts`)

- `run_texts`, `device_run_texts`, `sounds` — kiosk content (sound files on
  disk under `SOUND_DIR`).
- `mobile_releases` — the sideloaded app's builds, uploaded in Setting → Versi
  Android (2026-12-05). `version_code`, `version_name`, `package_name` are read
  from the APK; `(platform, version_code)` is unique and a row is never
  deleted, so a build number is never reused. `active = false` is withdrawn;
  `file_name` (under `APK_DIR`) is null once the file was deleted, which only a
  withdrawn release may be.
- `device_fleets`, `device_units` — what a fleet wall shows, by
  `devices.subject`: formations, or units picked one by one (2026-11-05). Both
  keep pick order in `sort_order`, unique per device, and cascade from both
  sides.
- `timeline_stages` — the editable timeline, acted on by the scheduler.
  **Two halves**, because FTW and fingerprint are required on both shifts: the
  day's (04:45 FTW deadline + ingest, 05:15 finger-in deadline + ingest, 05:25
  spare validation, 05:30 bus) and the night's, the same six twelve hours later
  (16:45 / 17:15 / 17:25 / 17:30). `shift` (`day | night`, nullable) is what
  tells two rows carrying the same action apart — the alternative, comparing
  their clock times, is the same answer derived worse. Null means the stage
  governs neither shift in particular, which is what an `other` marker is.
- `fleet_actual_documents` / `fleet_actual_slots` — one shift's board: who
  actually took each unit once readiness was known. One document per `date` ×
  `shift` (unique), and regenerating **replaces** it rather than filing a second
  opinion about the same morning. A slot's `employee_id` is **nullable, and null
  is the point** — a unit nobody could be found for is what the board exists to
  surface. `source` (`plan | spare | manual`) keeps "the engine placed them"
  distinguishable from "a supervisor did"; `tapped_at` is the fingerprint moment
  the FCFS order was decided by, so a placement can be explained later rather
  than only asserted. The board is never frozen and keeps no history (owner).
- `fleet_actual_fleets` — the groups of one board, **copied** from Fleet
  Setting when it was generated: `leader_code` and `work_area` as text, plus
  `source_fleet_id` as a breadcrumb (`set null` on delete, so a disbanded
  formation cannot take the record of the shift with it). `kind` separates a
  formation from the one **support group**, which holds the crewed units that
  belong to none and carries neither leader nor area. Transport is per unit, so
  it rides on `fleet_actual_slots.transport_code` instead. Unique on
  (`document_id`, `leader_code`) — null sorts outside it, which is what lets
  the support row coexist. `fleet_actual_slots.board_fleet_id` points
  here, and every reader of a board — the Actual menu, its audit table, the
  fleet TV — groups by this table rather than by `fleets`. Copied rather than
  referenced because Fleet Setting describes _today_ and is rewritten between
  shifts, while a board describes a shift that has already happened; reading
  the second through the first erased old boards from the wall and relabelled
  them with later work areas. Null on boards generated before the table
  existed, which read as "no formation" — the honest answer for a record that
  was never kept.
- `fingerprint_machines` — the fingerprint machines on site: name, `ip`
  (**unique** — the address is the machine's identity, and what a reachability
  probe will dial), `active`. Owned here rather than read from Nakula's
  `tbl_m_absen_to_finger`, which still lists machines dead since early 2026.
  Deactivating, not deleting, is the move for a machine that is merely
  unplugged. Seeded from `seed-master.ts` keyed on IP, so an operator's rename
  survives a re-seed. Carries the prober's reading too — `online`,
  `last_seen_at` (last contact), `checked_at` (last attempt), `status_since`
  (when the current status began, so a screen can say how long) and
  `miss_count`, the persisted debounce counter. `printers` carries the same
  five columns: a printer paired with an active machine is probed in the same
  cycle, since a dead printer means taps that never become slips.
- `printers` — the ticket printers, one per booth: name, `ip` (**unique**),
  `port` (9100), `active` and the prober's five columns.
  `fingerprint_machines.printer_id` pairs a booth with one (unique, set null).
- `tickets` — one slip and whether it reached paper (`ticket_status`:
  `printed` / `failed` / `dry`), with the fields it was built from so a reprint
  reproduces it. Unique on (`nik`, `date`, `shift`, `content_hash`): a repeat
  tap prints only when the content changed. `printer_id` set null.
- `fleet_placements` — every placement made by hand on a board, append-only:
  who placed whom (`placed_by` set null, `placed_by_name` kept), the FTW and
  finger verdicts at that moment, and `overrode` when a warning was dismissed.
  Cascades from the board document and the unit; `employee_id` set null.

**Readiness snapshots** (external sources, ingested; `readiness.ts`)

- `ftw_readings` — per person per day: savera's fit-to-work verdict (sleep
  minutes, sleep category, FTW decision as _text_ — their rules are
  operator-configurable), plus the org snapshot savera reported. Unique
  `(nik, date)`, upserted by the ingest.
- `finger_readings` — per person per day: first IN and first OUT tap with
  device IPs, raw as the machines recorded them. Interpretation (which tap
  means presence for which shift) belongs to the consumer, not the snapshot.
- Both deliberately have **no FK to `employees`**: the snapshot must not drop
  people this system has no record for. NIKs are normalized (digits-only, no
  leading zeros); timestamps are source-local strings, never timezone-shifted.
- `device_requests` — every request this application made to a fingerprint
  machine (`ip`, `command`, `ok`, `note`, `at`). No foreign key to
  `fingerprint_machines`: a removed machine keeps its record.
- `device_taps` — the taps as the machines recorded them, only for NIKs in our
  register, kept three days. Unique on (`ip`, `nik`, `at`) because every pull
  replays the whole log; `at` is the machine's wall clock as text.
- `device_live_events` — taps received live during a muster, kept three days
  like `device_taps`; unique on the tap, `received_at` beside it.

**Points ledger** (Peringkat Operator; `points.ts`)

- `operator_points` — one row per `(date, shift, employee_id)` (unique), written
  when the shift is settled at the next `shift-start` (`modules/points/service.ts`) and
  replaced as a whole shift if settled again. The `outcome` (`point_outcome`
  enum) and the point parts (`base`, `on_time`, `sleep`, `streak_bonus`,
  `total`) as scored, plus the `streak` the shift ended on, which the next
  shift reads, whether they `attended` (an IN tap, on time or late) and
  savera's `sleep_minutes` for the attendance and sleep columns. NIK, name,
  department and unit code are **copied** as they
  stood, so a past month does not move with a transfer or a PLAN edit.
  `unit_type_id` is null for a shift with no seat and no PLAN unit; the
  leaderboard places such rows at read time. Employee cascade, department set
  null, unit type restrict.

**Notifications** (the web's notices and the phone's, docs/prd.md → Mobile
app; `notifications.ts`)

- `notifications` — site-wide notices for the people who run the muster (a
  board that failed to generate, ...): one row per event, `kind` and `tone`
  enums, facts in `params`, never error text. Not a queue: no delivery state.
- `notification_reads` — which of them a user has seen; a row's presence is the
  whole meaning. PK on (`notification_id`, `user_id`), cascades from both.
- `person_notifications` — one row per person per event: their seat
  (`seat-assigned`, `seat-removed`), their PLAN (`plan-changed`,
  `plan-reminder`), `simper-expiring`, `roster-changed`, `finger-open`, `photo-approved` / `photo-rejected`, and
  for the Pengawas `board-built` / `board-failed`. Facts in `params`, never
  a sentence. `shift` is **nullable** (2026-12-04): a PLAN change, a SIMPER
  and a roster correction belong to no one shift, and `date` is then the
  day the row was written. `available_at` holds a spare's seat until
  `finger-second`; `dedupe_key` is unique, so re-running a hook never
  announces the same event twice; `pushed_at` and `read_at` are this
  person's delivery state. Cascades from `employees`. Swept after 90 days,
  as `notifications` is.
- `push_devices` — a phone's FCM/APNs `token` (**unique**: the same phone
  signing in as somebody else moves to them), its `platform`, and the
  sha256 of the session that registered it, so logging out removes it.
  Cascades from `users`.

## Enums

`access_mode`, `scope`, `roster_code`, `employee_status`, `blood_type`,
`mcu_result`, `device_kind`, `display_subject`, `timeline_action`,
`unit_status`, `point_outcome`, `person_notification_kind`, `push_platform`,
among others — Postgres enums, each in the file of the group whose tables use
it, with values from `@universe/contracts`. One used by two groups sits with
the group that owns the concept and the other file imports it (`shift_kind`
in `roster.ts`, `push_platform` in `notifications.ts`).

## Conventions

- Detect duplicate-key errors with `isUniqueViolation(error, "constraint")`
  from `src/db` — never `error.code` (Drizzle wraps the driver error).
- Files never go in Postgres: rows hold paths, bytes live under the storage
  dirs and stream via `Bun.file`.
- Seeds: `bun run db:seed` (idempotent), `db:seed:fresh` resets. Master-data
  seed lives in `seed-master.ts`.
