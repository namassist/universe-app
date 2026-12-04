# Domain map — allocation, displays, tickets

The short version of the three areas where a wrong guess costs a unit its
operator. It points into `docs/prd.md` (the requirement record, and the
tiebreaker) and into the code. Read the relevant section here before touching
any of these areas, then the PRD section it names. If this file and the PRD or
the code disagree, the code and PRD win. Fix this file in the same change.

## Glossary

| Term                             | Meaning                                                                                                                                                                                                    |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Unit                             | A machine (dump truck, excavator, dozer…), `units`. Has `active`, `breakdown`, `standby`, `ftw` (requires FTW), an optional department and SIMPER code, its own `work_area` and transport.                 |
| Formation / fleet                | One **leader** unit (any type, usually a digger) plus 1–13 haulers (`fleets`, `fleet_units`). One work area per formation.                                                                                 |
| Support unit                     | A unit in no formation but crewed (`units.fleet_support`, set by the Fleet Setting import). Grouped as **Support**.                                                                                        |
| No fleet                         | Active units in no formation and not support. Derived and never stored. **Not allocated**, only listed so they don't go unnoticed.                                                                         |
| PLAN                             | Standing unit ↔ operator pairs, max 2 per unit, no date, no shift (`fleet_plan_slots`). **Generate** fills the shift's empty units from its spares, in the PLAN (`plan-generate.ts`).                      |
| SIMPER class                     | A spare's best Prioritas Alokasi rank among active units whose SIMPER code they hold, per unit type (`spare-class.ts`). Orders spares within a tier, before the tap.                                       |
| ACTUAL / board                   | One shift's generated allocation (`fleet_actual_slots`, `fleet_actual_fleets`), built by `spare-validate`.                                                                                                 |
| Default plan                     | The saved whole-file PLAN (`fleet_plan_defaults`, set by the PLAN import, audit in `fleet_plan_default_imports`). Never read by the engine; **Reset** brings the live PLAN to it, skipping stale pairings. |
| Standing operator / holder       | An operator with a PLAN slot.                                                                                                                                                                              |
| Spare                            | An allocatable operator with no seat today: no PLAN slot, or a slot on a unit outside allocation, broken down, or taken by the shift partner.                                                              |
| Roster code                      | Per person per day (`roster_days`, active document only). `D` = day, `N` = night; anything else (`CR`, `OFF`, `A`, `TGS`…) means not working. `rosterShift()` in contracts.                                |
| FTW                              | Fit To Work. Sleep-based verdict from savera, snapshotted into `ftw_readings`.                                                                                                                             |
| Finger / tap                     | Fingerprint attendance, snapshotted into `finger_readings` (derived from `device_taps` by `derive.ts`).                                                                                                    |
| SIMPER                           | Operator's permit. Its codes are the skill key; a unit with a SIMPER code only takes an operator holding it, unexpired.                                                                                    |
| `aktif` / `standby` / `nonaktif` | Employee status. **Only `aktif` is ever allocated or printed a seat.** `standby` may be _planned_, never seated.                                                                                           |
| Muster                           | One shift's run of the timeline gates.                                                                                                                                                                     |
| Wall                             | A paired TV page under `/display/*`.                                                                                                                                                                       |
| Slip / ticket                    | ESC/POS paper printed at a Universe booth after a tap.                                                                                                                                                     |

## The timeline drives everything

Stages are **data** (`timeline_stages`, edited on the Timeline menu), one row
per action × shift. Never hardcode a gate time. Read it (`stage-time.ts`,
`readiness.ts`). Seeded schedule (`db/seed-master.ts`), night = +12 h:

| Time  | Action           | What happens                                                                                                                                                        |
| ----- | ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 04:00 | `shift-start`    | Walls turn over to this shift; tap collection arms; the shift before is settled for points                                                                          |
| 04:00 | `ftw-ingest`     | FTW pull begins, re-pulls every minute until `ftw-deadline`                                                                                                         |
| 04:30 | `finger-ingest`  | Live listening opens on every active machine; a test slip goes to every booth printer (`printer-check.ts`); everybody rostered is told on the phone (`finger-open`) |
| 05:22 | `ftw-deadline`   | An upload at/after this is `late` (does not pass)                                                                                                                   |
| 05:25 | `finger-in`      | A first IN tap at/after this is `late`                                                                                                                              |
| 05:26 | `spare-validate` | **The board is built** (one minute after `finger-in`, never on it); the Pengawas is told on the phone (`board-built` / `board-failed`)                              |
| 05:28 | `finger-second`  | A spare's slip is held until this time (`ticket-issue.ts`); the hook pushes the app notices held for it                                                             |
| 05:30 | `bus-depart`     | Listening/collection windows end (plus grace)                                                                                                                       |
| 19:00 | `plan-notice`    | Both shifts, **not** +12 h: the PLAN for the **next start** of the stage's shift goes to the phones (`plan-reminder`, `notices/plan-reminder.ts`)                   |

- **Missing gate = refuse, never default.** No `finger-in` or `ftw-deadline`
  stage means `spare-validate` builds no board and notifies
  (`no-finger-deadline`). The fleet wall stays on the provisional line-up and
  drops its readiness badges. Tickets need `finger-in`, `ftw-deadline` and
  `finger-second`; without any of them nothing prints (`issueTicket` returns
  `no-deadline`), though the tap is still recorded. Only a missing
  `shift-start`/`ftw-ingest` pair makes a wall say the timeline cannot decide.
- A stage may only be retimed, switched on/off, given another action or shift,
  or **deleted** **before** the running muster passes it (`timeline-edit.ts`,
  `editRefused`, applied in `routes/timeline.ts`). Renaming is always allowed. Reset re-arms listen/collect windows
  and **never** re-runs `spare-validate`.
- Every stage run is also logged to Redis for the Operations Center
  (`ops/stage-log.ts`), with `ok: false` for a refusal or a throw; the
  scheduler's heartbeat is stamped every tick. Logging never blocks a hook.
  The Operations Center and `GET /v1/timeline/runs` (menu `timeline`, the
  phone's monitor) read it through the one reader, `ops/muster-stages.ts`.
- The scheduler ticks once a minute **on second :01** (`msUntilNextTick`),
  so a stage fires about a second after its time, not wherever the last
  restart left the cycle.
- `shiftGateTimes()` (`stage-time.ts`) is the one reading of the gates the
  phone and the walls are told: `rosterIngest`, `shiftStart`, `fingerIngest`
  (the first finger opens, for the phone's "Hari ini" card), `ftwDeadline`,
  `fingerIn`, `board`, `secondFinger`, `busDepart`. `ftw-ingest` is not one.
- `plan-notice` is the one stage about a shift on another day:
  `nextStartDate` (`stage-time.ts`) turns its shift's start into the date
  announced. Every other stage is about the shift whose day it sits in.
- A person's phone notices (`src/notices/`, design D14) are written after
  the work that causes them and never fail it. Besides the stages above:
  PLAN writes (`plan-changed`), roster corrections (`roster-changed`), and a
  daily SIMPER sweep from 07:00 in `tick` (`simper-expiring`). PRD:
  _Notifications on the phone_.
- Hooks: `scheduler.ts` (`HOOKS`). Sound cues: each stage's own
  `sound_offset_minutes`, −5..+5 from its time (default −2): `sound-cue.ts`.
- PRD: _Readiness on both shifts_, _Re-arming a muster_, _The timeline's sounds_.

## Allocation

**Goal:** every unit in scope has a ready, eligible operator at shift start.
Gaps are filled from the spare pool.

### Readiness: may this person take a unit on this shift?

`readiness.ts`, `judge()` (pure, never reads the clock):

- **FTW passes** only when decision = `FTW aman` **and** category =
  `Dapat Bekerja`, uploaded **before** `ftw-deadline`. A missing row fails.
  A late upload is `late`, not `fail`. An unrecognised wording is
  `unreadable`, never a quiet fail.
- **Finger passes** when the first IN of **that shift** is strictly before
  `finger-in`. Resolve the IN with `shiftIn(reading, shift)`, never
  `firstInAt ?? firstInPmAt`. The IN is split at 12:00. An OUT-only row is
  `missing`, but an OUT inside the shift's muster window (`shift-start` →
  `bus-depart` + `DEVICE_COLLECT_GRACE_MINUTES`) by somebody rostered to that
  shift is an arrival (`arrival-window.ts`, `outIsArrival`). `deriveDate` and
  the slip's `firstTapOf` both apply it.
- A unit with `ftw = false` judges the tap alone.
- The category is computed **by Universe from savera's own rules**. savera's
  word is kept in `ftw_readings.savera_category` and not shown.
- External sources (savera, booths) are read-only and **never queried from a
  request path**. Only the ingest stages read them.

### Eligibility: may this person take _this_ unit?

`pairingRefusal()` in `routes/fleet-allocation.ts` (pure; `refusePairing` is
its fetching wrapper). PLAN, the engine, plan seats on slips and the manual
placement candidates all call it. **One exception:** `cannotBeSeated` in
`ticket-issue.ts` restates part of eligibility in SQL (SIMPER held, `ftw =
false`, seatable), so a new eligibility rule must be added there too. The
rule checks:

- the employee is `aktif` (PLAN alone also admits `standby`, via the `planning` flag)
- their position has `fleetAllocation`
- they hold the unit's SIMPER code, unexpired
- a department-owned unit takes only that department

"One unit per operator" is not in `pairingRefusal`. It is enforced by the
engine's `taken` set, the PLAN routes, and a partial unique index on the board
(a 409 naming the unit).

### Scope: which units the board is about

**Active, not breakdown, and (in a formation or `fleet_support`)**. The
formation/support half is `takesPartInAllocation()` in `fleet-scope.ts`; each
caller adds `active` and `breakdown` itself, so check both halves when writing
a new query. Standby units **are** allocated (since
2026-09-15). The web mirror is `inAllocation` / `vacantOn` in
`components/menus/fleet-allocation/data.ts`. Keep both in step.

### The engine: `buildBoard()` in `allocation.ts`

1. Rows come from **`units`**, not from PLAN, so an unpaired unit still shows as a vacancy.
2. For each unit, among its standing holders rostered to the shift, the holder
   is chosen by: ready + eligible → already holds a slip naming the unit →
   earlier tap → NIK. If that holder passes, they keep the unit (`source: plan`).
3. The spare pool (rostered `aktif` allocatable operators not seated, finger
   passed) is sorted **unattached first, then standing-elsewhere** (ordering,
   never filtering), then by tap, then NIK.
4. Vacancies are sorted by **Prioritas Alokasi rank**, then by the database's
   `asc(code)` index. The rank is stored per `units.description` (matched
   exactly, as spelled; `allocation_priorities`), the text the PRD describes as
   a (unit class, SIMPER code) pair. Unranked descriptions sort last.
5. Spares already holding a slip for a vacancy keep it. Then each vacancy takes,
   of the spares ready for that unit and eligible, the one first by **tier
   (unattached first) → highest SIMPER class in the unit's type → tap → NIK**
   (`source: spare`). A class is the best Prioritas Alokasi rank among the
   active units whose SIMPER code the person holds, per unit type
   (`spare-class.ts`, owner 2026-11-05); no ranked code sorts last. A late tap
   with the bigger licence beats an early one with a smaller.

Invariants:

- **Deterministic.** The same inputs give the same board.
- `storeBoard` **replaces** the shift's board. This loses manual placements, so
  never trigger a regenerate implicitly.
- A board **copies** its formations (leader code, area, bus) into
  `fleet_actual_fleets`. Walls and history read the copy, never today's Fleet
  Setting.
- Manual placement (Actual tab) is `source: manual`, logged in
  `fleet_placements`. Placing over a failed or missing FTW requires explicit
  confirmation.
- Failures notify with a reason from a **closed list** (never the error text).

Code: `allocation.ts`, `readiness.ts`, `arrival-window.ts` (OUT at the muster), `fleet-scope.ts`, `spare-class.ts` (SIMPER class), `routes/fleet-allocation.ts`
(PLAN), `routes/fleet-actual.ts` (boards, audit, candidates, manual edit),
`routes/allocation-priority.ts`, `routes/fleets*.ts` and
`routes/fleet-allocation-import.ts` (the PLAN file parsed against the default; Reset lives in `routes/fleet-allocation.ts`),
`plan-generate.ts` + `routes/fleet-allocation-generate.ts` (PLAN Generate: no FTW/finger, shift by noon, same eligibility, priority order and SIMPER class as step 5, NIK in place of the tap).
Web: `components/menus/fleet-allocation/*`, `fleet-allocation.tsx`,
`allocation-priority.tsx`, `fleet-setting*.tsx`, `plan-default-bar.tsx` (default line + Reset dialog), `plan-default.ts`, `plan-generate-dialog.tsx` + `plan-generate.ts` (Generate).
Tests: `allocation.test.ts`, `readiness.test.ts`, `arrival-window.test.ts`, `derive.test.ts`, `spare-class.test.ts`, `routes/fleet-allocation*.test.ts`,
`routes/fleet-actual.test.ts`, `routes/allocation-priority.test.ts`, `routes/fleet-allocation-default.test.ts` (default + Reset), `plan-generate.test.ts`, `routes/fleet-allocation-generate.test.ts`, `crew-rows.test.ts`, `plan-default.test.ts`, web `plan-generate.test.ts`.
PRD: _Asset & Fleet_, from _Fleet composition_ through _The Actual tab_.

### Points (Peringkat Operator)

Points **read** the board's audit (`boardAudit`) once per shift, at the next
`shift-start` (`previousShift`), and write the `operator_points` ledger. They
never judge readiness themselves, never build or regenerate a board, and a
shift with no board settles nothing. A PLAN holder and a spare who did the same
score the same (max 25); keep it that way. A shift is credited to the seat's
unit type, else the PLAN unit's. An untyped row counts, at read time, on the
type the person operated most in the period (a week, a month or a range).

The breakdown page (`/leaderboard/:employeeId`) lays one person's ledger rows
beside their in-force roster days and sums them by the board's rules, so its
total is the board's number; it scores nothing either.

Code: `points-rules.ts` (scoring, pure), `points-settle.ts` (ledger),
`leaderboard.ts` + `routes/leaderboard.ts` (ranking, month board),
`leaderboard-breakdown.ts` (one operator's lines and sums, pure) +
`routes/leaderboard-breakdown.ts` (its reads), values in contracts
`points.ts` (`POINTS`, `POINT_OUTCOMES`, `BREAKDOWN_KINDS`). Web:
`components/menus/leaderboard*.tsx` (menu, period, podium, table, breakdown),
`leaderboard-rows.ts`, `leaderboard-breakdown-rows.ts`.
Tests: `points-rules.test.ts`, `points-settle.test.ts`, `leaderboard.test.ts`,
`leaderboard-breakdown.test.ts`, `routes/leaderboard.test.ts`,
`routes/leaderboard-breakdown.test.ts`, web `leaderboard-rows.test.ts`,
`leaderboard-breakdown-rows.test.ts`.
PRD: _Operator Leaderboard (Peringkat Operator)_.

## Displays (walls)

Paired TVs are a principal of their own: device cookie, read-only, `/display/*`
only, no role, no scope. A signed-in person may also view a wall (needs the
menu's `view`) and is **never** scoped to formations. Every kiosk route opts in
with `allowDevice`. The proxy check is UX, not security.

`GET /v1/display/:kind` (`routes/devices.ts`) is the heartbeat poll. It also
carries the running text and the **next sound cue**, and the server decides
when the sound plays.

| Wall                                                   | Web page                  | API                                                                                                                                         |
| ------------------------------------------------------ | ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| Fleet (per formation, plus built-in Support and Spare) | `app/display/fleet`       | `GET /v1/fleet-allocation/actual/display` (`routes/fleet-actual.ts`)                                                                        |
| Fit to work                                            | `app/display/fitwork`     | `GET /v1/fit-to-work/display` (`routes/readiness-display.ts`)                                                                               |
| Attendance (the latest scan, as a ticket)              | `app/display/attendance`  | `GET /v1/attendance/display/scans` (`routes/attendance-scans.ts`)                                                                           |
| Fingerprint machines                                   | `app/display/fingerprint` | `GET /v1/fingerprint-machines/display`, reading stored probe rows of machines **and their printers** (`prober.ts`, `fingerprint-health.ts`) |

Fleet wall rules:

- **No date or shift picker.** The shift is read from the clock against the
  timeline (`current-shift.ts`). A night board is filed under the date it began.
- From `shift-start` until `spare-validate` it shows the **provisional PLAN**
  read through the roster (`D`/`N`), badged "Line-up sementara". After that it
  shows the board. Before the board, an empty card has no red frame or glow,
  but its small "Kosong" seat chip stays red on purpose (owner, 2026-10-02).
- No-fleet units never reach a TV. Breakdown units are absent. Idle units keep
  a full red card and are **never** summarised away. Header counts are the
  formation's own, never the site's.
- Readiness badges: before a gate shuts, a missing reading is grey ("Belum…").
  After it shuts, red ("Tidak…"). Only screens ask the clock; `judge` does not.
- Every rostered operator appears on **exactly one** wall: a formation, Support,
  or Spare. A unit wall is an extra view and does not count.
- Per-device config: `subject` (`fleet | unit`), `device_fleets` (no rows means
  every fleet; pick order is the screen order), `device_units` (a unit wall's
  picks in card order), `rotate_seconds`, `layout` (`slideshow | monitor-2 |
monitor-4`), `card_layout` (`overlay | identity`), `slide_grid` (`6x3` only on
  the built-ins and unit walls), `sound`. Built-in `fleet-support` and
  `fleet-spare` cannot be deleted. Only their dwell, card layout, rows and
  sound are editable.
- A unit wall (`subject = unit`) shows only active units in Fleet Setting, as
  one group named after the screen, always a slideshow. A pick that leaves
  Fleet Setting drops off silently (`deviceUnitScope`); the form flags it.
- An endpoint never errors on an empty answer. It states "no board yet" or
  "timeline cannot decide", because a blank TV sends someone to check hardware.

Code: `routes/fleet-actual.ts`, `routes/readiness-display.ts`,
`routes/attendance-scans.ts`, `routes/devices.ts`, `current-shift.ts`,
`sound-cue.ts`. Web: `app/display/**`, `lib/queries/{fleet-display,readiness-display,display}.ts`.
Web admin: `components/menus/display-admin.tsx`, `display-unit-picker.tsx`,
`display-unit-picks.ts`.
Tests: `routes/readiness-display.test.ts`, `routes/display-cue.test.ts`,
`routes/devices.test.ts` ("a wall pointed at units"), `routes/fleet-actual.test.ts`
("a screen pointed at units"), `sound-cue.test.ts`, `scan-queue.test.ts`,
web `display-unit-picks.test.ts`.
PRD: _The support wall_ through _A fleet wall shows formations or picked units_,
_Kiosk access_, _The attendance wall shows the scan as a ticket_.

## Tickets (muster slips)

A tap at an **active** booth (live listen, `live-listener.ts`) prints a slip on
the booth's one paired printer (ESC/POS, port 9100). "Active" is a machine's
only switch: an inactive machine — any one ShiftCorner still drives — is never
listened to, because listening sends `enableDevice`.

- **Everyone who taps gets a slip** as proof of attendance. The one exception:
  a **spare at the first finger** is recorded and printed at `finger-second`.
  A plan holder whose unit goes to his shift partner counts as that spare
  (2026-10-11, `planSeatVerdict` → `"partner"`); failing the unit's own
  eligibility still prints SPARE at once.
- Unit, bus, fleet and area are printed **together or not at all**. A person
  with no seat reads `UNIT: SPARE` (an `aktif` allocatable operator) or `-`
  (everyone else).
- **Source of the seat:** before the board, the **PLAN**, judged at the booth
  with the board's own rules and tie-break. After the board, **only the
  board** (engine or manual), printed as-is and never re-judged.
- Spares print at once when they can never be seated (late first tap, or an
  FTW that is a final no on every unit they could take).
- The printed time is always the **first tap of the shift**. A muster-window
  OUT by somebody rostered to the shift counts as that tap, with the same rule
  the reading uses (`arrival-window.ts`), so the slip cannot promise a seat
  the board then refuses.
- **The phone never runs ahead of the slip.** `/v1/me/shift` and the
  personal notifications (`person-notify.ts`) show a holder's board seat at
  once and everybody else's, hand placements included, only from
  `finger-second`. No `finger-second` stage means no spare is announced, as
  no spare slip prints. Before the board, `/v1/me/shift` reads the plan with
  the same rules the booth judges it by (`my-shift.ts`). A seat taken back
  (`withdrawn`, with the cause each `seat-removed` notice records) is read
  only from notices that have come due, so its return is not said early either.
- A repeat tap reprints **only if the slip's content changed**. Arrival time
  and booth don't count, because machine clocks disagree.
- A printer failure is retried ~60 s, then queued for manual reprint. Nothing
  prints unattended later.
- **No late tolerance.** A late person reaches a unit only through a manual
  placement, then taps again.
- Machine clocks are **local wall time**. `parseHexToTime` builds local
  components, and reading them as UTC was a real bug. Test with real-clock
  fixtures, not with the code's own construction.

Code: `ticket-rules.ts` (`ticketFor`, pure; one test per row of the PRD table),
`ticket-issue.ts` (`issueTicket`, `seatOf`, `planSeatHolds`, `cannotBeSeated`,
`reprintTicket`), `ticket-escpos.ts`, `ticket-printer.ts`, `spare-ride.ts`,
`live-listener.ts`, `derive.ts`, `routes/tickets.ts`, `routes/printers.ts`;
for the phone, `my-shift.ts`, `person-notify.ts`, `routes/me.ts`.
Web: `components/menus/tickets.tsx`, `printers.tsx`, `monitoring-tap.tsx`.
Tests: `ticket-rules.test.ts`, `ticket-issue.test.ts`, `ticket-escpos.test.ts`,
`live-listener.test.ts`, `routes/tickets.test.ts`, `my-shift.test.ts`,
`my-shift-facts.test.ts`, `person-notify.test.ts`, `routes/me.test.ts`.
PRD: _Live capture and muster tickets_ (all subsections).

## Keeping this file true

When a change moves a gate, a rule, an endpoint, or a file named here, update
this file in the same commit. Stale guidance here is worse than none, because an
agent will trust it.
