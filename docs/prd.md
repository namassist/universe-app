# Product requirements — durable record

This file is the requirement record, per feature area. Each change keeps it
and the per-app `docs/` up to date. (The earlier OpenSpec archive was retired;
it lives on in git history before the `chore/ecc` change.)

## Asset & Fleet

**Goal:** allocate every unit an operator at the start of each shift — zero
avoidable unit downtime.

**Pain point:** units standing idle at shift start because their operator is
off, on leave, or failed fitness/attendance checks, with no systematic way to
fill the gap from the spare pool.

### Fleet composition (Fleet Settings) — shipped

- A fleet is one **leader unit** and 1–20 **member units** — up to 21 units
  with the leader. Bounds live in `@universe/contracts`
  (`FLEET_MIN_UNITS`/`FLEET_MAX_UNITS`); the form, the API and the import all
  read them, and so do the form's error messages.
- **Twenty haulers, not thirteen** (owner, 2026-12-06). The yard runs
  formations larger than thirteen. The fleet wall's `slideshow` pages a large
  formation (12 or 18 cards a turn); the `monitor-2`/`monitor-4` panels do not
  page and widen their grid instead, which is not yet laid out for 21 cards —
  until it is, a large formation goes on a `slideshow` wall.
- **Any unit may lead** (owner, 2026-09-04). It is usually an excavator, and
  the screen used to offer only those from a private class heuristic; the yard
  runs formations led by a road unit and by a dump truck, and the API never
  enforced the heuristic anyway. The column says `leader_unit_id`.
- **Location and transport are facts about a unit, not about a fleet** (owner,
  2026-09-04). Every unit in today's operation carries its own `work_area` and
  its own transport, because a dozer, a water truck or a spare digger has both
  while belonging to no formation.
- **One formation cannot span two areas.** A fleet's area is its leader's, and
  writing a formation writes that value to every member — the rule is enforced
  on write rather than by storing an area on the fleet as well. Support units
  are not one formation, so they may each work somewhere different.
- **Transport is per unit and changes daily.** Two units of one formation may
  legitimately ride different vehicles. The formation's form (#199) offers each
  unit's ride on its own row, the leader's included, opening on what the unit
  rides now, so an edit about something else cannot flatten them; "samakan
  semua" copies the leader's to every unit. A save states the ride of every unit
  in the formation and of no other. Type is route-enforced: BUS or MANHAUL
  TRUCK.
- The work location is **free text**, not a catalogue (owner, 2026-09-03).
  Pits open and close within days, so a master list of them would grow without
  bound and be mostly dead rows. Two consequences are accepted knowingly:
  nothing keeps the spelling uniform, and nothing records where a unit worked
  yesterday — the column holds today's answer. What a _board_ showed is kept,
  because a board copies it (see the Actual tab).
- A unit leads at most one fleet; a unit hauls for at most one fleet; a fleet
  leader never hauls for another fleet. All held by unique indexes, with route
  prechecks that name the offending unit in the refusal.
- Deleting a fleet releases its members and clears the work area and transport
  it gave them — the units survive and are immediately offerable to another
  formation. Untouched was the right rule while those columns lived on the
  fleet and died with it; on the unit it became "keeps asserting something
  nobody said".
- **The support entry is writable by hand, and the no-fleet entry is not.** The
  difference is what each one _is_: no-fleet membership is derived, so an
  endpoint could only ever disagree with the formations, while support is a
  stored flag with an area and a ride beside it. Until 2026-09-04 only the daily
  import could set them, and a dozer moved to a new panel at ten in the morning
  had nowhere to be recorded. Adding states what the units are rather than
  appending to a list, so pressing save twice changes nothing — and silence
  about a unit's vehicle means it has none, rather than keeping the old one.
  Releasing clears the same three columns the import's sweep does, and only on
  units that are support: a unit crewed through a formation keeps the location
  and ride its fleet gave it, whatever id a caller sends.
- **Work area and transport are both per unit there.** A support group is not a
  formation: two dozers may work on different panels and be brought by
  different buses, so the dialog offers a row per selected unit carrying both,
  with a "samakan semua" shortcut for the case where they are alike. The rule
  that an area must be one value belongs to formations, and stays there.
- **Joining a formation ends support**, or the entry would keep claiming a
  machine listed under its fleet.

### Fleet setting import — shipped

- **One row per unit**: `unit | area | fleet | bus` (owner, 2026-09-04). The
  file is the whole yard for one day — 318 machines in the first real one.
  The previous shape was one fleet per row with its members in a comma list,
  and it could not say that a location and a ride belong to a unit, nor that a
  unit can work without a formation.
- A row's role comes from the `fleet` cell alone: filled means it hauls for
  that formation; blank means it **leads** the formation named after it when
  some other row named it; blank and unnamed means a **support unit**.
- `area` doubles as the status marker: BREAKDOWN (either spelling) records the
  unit as broken down. The word is not kept as a location, because it is not
  one, and a broken unit is not put in a formation.
- **A broken digger's trucks must be moved, not parked** (owner, 2026-09-15,
  reversing 2026-09-08). When a digger reads BREAKDOWN, the admin seats its
  trucks in another formation in the same file. A truck row that still names
  the broken digger is refused — with a blank area ("Fleet EX4001 breakdown —
  pindahkan DT4027 ke fleet lain") or with one — and the import cannot be
  committed until it is fixed. A blank area on a row that names no formation
  stays what it always was: an error.
- **`STANDBY` in `area` marks a unit standby and changes nothing else** (owner,
  2026-09-15). The unit leads, hauls or supports exactly as its row says,
  keeps the ride the file gives it, and is **still allocated**. Matched like
  BREAKDOWN, spaces removed and case folded; the word is kept as the unit's
  area. Any other text is a work area — the yard's older `STBY TUNGGU INFO`
  included. Every row the file writes sets or clears the flag from its area.
- A formation whose digger is down **does not survive the day**. The digger
  files as a broken machine in no formation, and the formation is disbanded —
  to be recreated by the next file that seats it.
- **Every flag the import can set, it can clear.** Seating a unit in a
  formation or crewing it as support clears `breakdown` and `standby` alike.
  Allocation skips both, so a flag left standing would keep a working machine
  off the board with nothing reporting it — the same failure `breakdown` had
  until 2026-09-05.
- Vehicle codes are matched with spaces and dashes removed — the same bus is
  written "UDBU 09", "UDBU09" and "UD-BU09" by three different people, and
  master holds `UD-BU09`. A genuinely unknown vehicle is still refused, by name
  and by row.
- **The file takes things away, and says so first** (owner, 2026-09-04). A
  formation it never names is disbanded; a unit it never names drops out of
  today's operation. Both lists are shown in the preview before the commit, so
  a wrong file is visible rather than only its consequences.
- Refused by row, with the row named: a unit listed twice, a leader with no row
  of its own, a unit that both leads and hauls, and members of one formation
  that disagree about their area.
- **An inactive unit is refused, ride included** (owner, 2026-10-09). A unit
  switched off in master may not lead, haul or support, and an inactive
  vehicle may not be anyone's ride nor the spare pool's — each refused on its
  row ("Unit DT4027 nonaktif", "Transport UD-BU09 nonaktif"), so the import
  cannot be committed until it is fixed. The row still counts toward its
  formation, so an inactive digger is one error, not three. The PLAN import (the default
  plan) is the exception and keeps admitting inactive units (2026-09-23).
- **Released means cleared, not merely unflagged.** A unit the file does not
  name loses its support flag, its work area and its transport together — a
  machine nobody named today is not working anywhere, and a leftover area had
  the Unit Status screen naming a pit the unit had been pulled out of.
- The sweep is **wider than allocation scope**: it reaches any active unit
  still carrying a work area, which is what a formation disbanded by hand
  leaves behind. Disbanding also clears its own units now, so the two paths
  agree; the sweep is what catches everything already stranded.

### Allocation priority (Prioritas Alokasi) — shipped

- **The problem** (owner, 2026-09-09). The engine filled vacancies in unit-code
  order, which is not a decision about which machine matters — it is an
  accident of naming, and here a systematically unlucky one. Excavator codes
  run smallest-first (EX2xxx SMALLDIGGER through EX7xxx BIGDIGGER), so the
  biggest diggers were reliably crewed last. The yard's rule is the opposite:
  biggest first.
- **The orderable row is a (unit class, SIMPER code) pair**, because neither
  half is enough alone. A class is too coarse — SMALLDIGGER spans a 20-tonne
  ZX200 and a 47-tonne ZX470, and the EX4011 that prompted this is a
  SMALLDIGGER. A code is too coarse the other way: `K460 6x6` covers a crane
  truck, a fuel truck, a service truck and a water truck. 55 pairs cover 450
  active units.
- **One ordering across every type, not one per type.** 342 operators hold both
  DUMP TRUCK and REAR DUMP TRUCK codes, so the commonest tie of all is between
  two types; a per-type list would leave it undefined and fall back to the very
  unit-code order this replaces. The screen groups by type only to be readable.
- **`rank` is a priority, not a size.** Nobody has to decide whether a 60t dozer
  is "bigger" than a 100t dump truck; they decide which to crew first when
  operators are short, and that is a judgement rather than a measurement — which
  is why it is admin input and not derived from the class name. The names could
  not carry it anyway: tonnes for trucks, words for diggers, feet for graders,
  kilolitres for fuel trucks.
- **The list is generated, only the ranks are stored.** Rows come from the
  distinct pairs among active units, so a pair introduced by a new model turns
  up on its own, marked unranked, and a pair whose last unit is retired stops
  being offered with nothing to clean up. **Unranked sorts last**, never first —
  a model imported this morning must not take a seat from a machine somebody
  deliberately placed.
- **It only breaks ties between vacancies.** Step 1 of the engine seats each
  unit's own planned operator with no competition; the order matters only in
  step 2, where a spare is offered the first vacancy they fit. Ties inside a
  rank fall back to the database's own `asc(code)` — carried as each slot's
  index rather than re-compared here, because Postgres and `localeCompare` do
  not order these strings alike and re-deriving it reshuffled boards that had
  no priorities set at all.
- The 18 active units carrying no SIMPER code are a pair of their own rather
  than a missing row: they are still machines somebody has to crew.
- **The seed lays down a first order**, so nobody ranks the pairs from an empty
  screen. The class order is the owner's own (2026-09-09) and is written out
  rather than derived, because it is a decision and not a measurement — and
  because no rule could produce it: it interleaves types (REARDUMP100T,
  DUMPTRUCK100T, REARDUMP60T, DUMPTRUCK60T), which is also the plainest
  evidence the ordering has to be one list rather than one per type. Names are
  matched exactly as the register spells them, duplicates included
  (`FUELTRUCK20KL` beside `FUEL TRUCK 20KL`) — tidying the register is a
  separate job from recording the order it is worked in. Within a class the
  SIMPER code's own number decides, `EXC CAT 6020` over `EXC 1200`. A class the
  list does not name arrives unranked rather than first. **It runs only when
  the table is empty**, so an order somebody has adjusted is never overwritten
  by a re-seed.

### Unit status — shipped

- A unit's status is **derived**: `breakdown` > `standby` > `ready`, from the
  two existing boolean columns. A transition rewrites both flags every time,
  so past changes cannot compound into a unit both broken and standing by.
- Changing status requires a reason and a status the unit does not already have
  (see _#195 Status Unit: Ubah Status_); every change appends to a per-unit
  history timeline (`unit_status_history`), written in the same transaction
  as the flags. The list reports only active units. The web's list is paged by
  the server (see _#192 Status Unit list_).
- **Every screen that changes a status keeps it** (#203, 2026-12-15). Two other
  screens move the flags: a fleet import reads BREAKDOWN and STANDBY from its
  area cells, and seating a unit in a formation, by file or by the Fleet
  Setting form, ends its breakdown and sets or clears its standby from the
  formation's area. Each appends a history row in the same transaction as the
  flags, with the screen as the reason, because nobody typed one: `Import fleet` or
  `Fleet Setting`. Only a unit whose status actually changed gets a row: the
  file rewrites every unit it names, and "ready, again" is not history. The
  unit register no longer sets a status at all: a new unit is ready, and
  `POST`/`PATCH /v1/units` ignore `standby` and `breakdown` (contract change).
- **Every change names who made it** (#204, 2026-12-15). The history row keeps
  the user who saved the Ubah Status dialog, committed the fleet import or
  saved the Fleet Setting form, whichever screen it was; the reason stays what
  it was (`Import fleet` stays the reason, the person is a separate fact). The
  actor is kept as the PLAN history keeps it: a name beside a user reference
  that is cleared when the user is removed, so removing a user never blocks or
  rewrites the trail and the name still says who it was. The history drawer
  reads "<reason> · oleh <name>". Rows written before #204 have no actor and
  are not backfilled, since who made them is not known; they show the reason
  alone, with no "unknown". `GET /v1/unit-status/:code/history` gains
  `actorName` (string or null) on every entry: an additive change, so the
  phone's unit status history keeps working and may show it or ignore it.
- A unit's displayed location is **its own** `work_area`. Members of a
  formation all carry their leader's, so the reading is unchanged for them —
  what changed is that a unit outside every formation now has one too.
- The list also names each unit's `className`, `typeName` and `unitKind`
  (2026-11-30), so the phone can draw it and say "Dump truck".

### A unit type says how the phone draws it — shipped

- Each `unit_types` row carries a **`kind`** (owner, 2026-11-30): the
  silhouette the phone draws for every unit of that type. An admin sets it on
  Master → Jenis Unit (a "Jenis alat" select, a column, and a `jenis_alat`
  column in the xlsx import and export), so which type is which kind needs no
  deploy.
- The vocabulary is a contract (`UNIT_KINDS`): `rear-dump-truck`,
  `dump-truck`, `excavator`, `dozer`, `grader`, `manhaul`, `water-truck`,
  `other`. Each value is a picture the app ships, so a **new value needs an
  app release**; an app is told to expect values added later.
- A type nobody has classified is `other` (the column's default), and so is
  `BUS`. Existing types were backfilled by name in the migration
  (`REAR DUMP TRUCK` → `rear-dump-truck`, … `MANHAUL TRUCK` → `manhaul`).
- In the import a blank `jenis_alat` keeps what the type has (`other` for a
  new one); a value that is neither a slug nor a label is a **row error**,
  never a quiet `other`.
- The phone and the web read `unitKind` and nothing else: never a guess from
  the class name or the unit code. It is sent wherever a unit is: the
  `seat` of `/v1/me/shift`, the fleet wall's cards, `/v1/unit-status/` and the
  id card.

### Fleet allocation — Plan tab shipped (Actual: see _The Actual tab_)

- **Plan** holds the standing unit ↔ operator pairs (`fleet_plan_slots`): at
  most 2 operators per unit. The Day/Night pair rule was dropped on 2026-09-23
  (owner): the plan says who holds a machine, and which of them drives today is
  the engine's question against the roster. `sameShift` survives in the
  candidate list as something the dialog states, not as a refusal. The board
  arrives composed from
  `GET /v1/fleet-allocation/plan` — units with status/location/fleet embeds
  and resolved pairs, the fleet filter options, and the spare pool.
- **Candidate eligibility:** employment status is `aktif` or `standby` (see
  below); position carries `fleetAllocation`; if the unit requires a SIMPER code, the operator holds it
  (`employee_skills`) and their SIMPER is not expired; a unit owned by a
  department only accepts operators of that department (a unit with no
  department is global); an operator pairs with at most one unit.
- **The plan admits what the day refuses** (owner, 2026-09-23). Three rules
  were relaxed for the PLAN only, because a plan records an intention while a
  board, a slip and a manual intervention are about today:
  - a **`standby`** operator may be planned onto a unit (`nonaktif` still may
    not, on any path). `pairingRefusal` takes a `planning` flag; the engine,
    ticket issuing and the ACTUAL board pass nothing and keep `aktif`-only, so
    such an operator is never seated or printed.
  - an **inactive unit** may be planned (`unitByCode(code, includeInactive)`).
    It reaches the PLAN board only when the plan holds somebody on it — a
    pairing nobody can see is one nobody can release — badged **Nonaktif** and
    never counted as a vacancy.
  - **both read as vacant.** The board's cards and the crew table count a
    standby holder as not filling the seat (`vacantOn`), and `inAllocation`
    excludes an inactive unit, so the screen agrees with what the engine will
    do on the day. The provisional wall already skipped standby holders
    (2026-09-15).
- **Only `aktif` is allocated** (owner, 2026-09-03, narrowed 2026-09-23 to the
  day rather than the plan). `EMPLOYEE_STATUSES` is
  `aktif | standby | nonaktif`; `standby` is on the payroll but not to be given
  a unit — light duty, a lapsed permit, an investigation. Every gate spells the
  rule out positively (`status = 'aktif'`) rather than excluding `nonaktif`, so
  a status added later is excluded by default, which is the safe direction for
  this list to fail in. The gate runs _before_ readiness: such a person is
  never judged, so their unit reports an empty seat with no verdict rather than
  a late or missing one.
- A rostered shift for anyone not `aktif` is a data mismatch, not an allocation
  outcome. The roster import warns on it by row; the roster itself is left
  alone, because the fix belongs on the Karyawan screen. Note the walls do not
  filter on employment status — such a person still appears on the muster-room
  and FTW displays if they tap and file.
- **Spare pool** = fleet-allocation-position operators with no assigned unit.
  Spares follow their own roster and cannot be called outside their shift.
- **The crew list under the Plan board** (owner, 2026-09-16). A table under
  the board, replacing the pool of spare cards, which described only the half
  of the workforce that holds nothing. **One row is a unit**, not a person
  (owner, 2026-09-16, after the first build read the other way): the fleet
  setting, the board and this table must name the same machines, and a
  person-shaped row dropped a whole unit from the list the moment both its
  operators were on leave — which is the machine somebody opens this screen to
  find. Every unit the board carries has a row, including one nobody is paired
  to; the spares follow, one row each, marked SPARE in the unit column the way
  their slip reads.
- **What a row states:** its operators (name, NIK), their departments, their
  SIMPER codes and their roster codes today, then the unit's own fleet with
  its area, and the unit code. A unit's two operators are
  two lines of the row — rendered as two `<tr>`s with the unit's cells merged
  across them, so each operator lines up with his own department, permits and
  roster code. Units first — formations by leader code, then Fleet support, then
  No fleet (the fleet filter's order), each by unit code — then the spares by
  name.
- **Filters,** in that order — the people first, then the machines, with the
  search last: units/spare, today's shift, SIMPER code (several), department,
  fleet, and a search over operator name, NIK **and unit code**.
  The fleet column and its filter never read a unit outside a formation as an
  absence: it says **Fleet support** or **No fleet**, the two groups the
  board's own fleet filter offers, because both are answers the fleet setting
  gave rather than a gap in it. A row matches when any of its operators does.
  The unit's own status (Ready / Standby / Breakdown) is deliberately not here
  (owner, 2026-09-16): the board states it on the card, and this table is about
  who is on the machine.
- **The table is scoped the way the wall is.** A unit reads _Kosong_ only when
  allocation is about it at all — active, not broken down, and in a formation
  or flagged support, the same `fleet-scope` rule the engine and the
  provisional wall apply. Everything else keeps its row, marked **Di luar
  alokasi**, because the fleet setting gave it an answer and a machine should
  not go quiet unnoticed; but nobody will ever be sent to fill it, and counting
  it made the vacancy figure roughly double what the wall would show (2026-09-16:
  109 real against 108 phantom).
- **Before `spare-validate` the table and the fleet wall agree**, unit for unit
  and name for name: the provisional wall is the same standing plan read
  through the same roster rule (`D`/`N` only). Afterwards they diverge by
  design — the wall becomes the board, where spares fill the vacancies and a
  failed FTW or a late tap costs the standing operator his unit. The table
  knows nothing of taps or FTW, and should not: it is what was planned, not
  what became of it.
- **The shift never removes a unit; it decides what "empty" means.** Choosing
  Siang or Malam keeps every unit on screen and marks the ones no operator
  works that shift — a unit whose day operator is on leave is exactly what the
  morning list is for, and the first build dropped it. A unit whose only
  working operator is on nights therefore reads empty at the morning muster,
  which is the truth of it. For a spare — a row about a person, not a machine
  — the shift still filters him in or out. A second control, **Hanya unit
  kosong**, narrows to the marked ones; the two read as one sentence: "the
  morning shift, only the units nobody is on". The shift opens on the
  shift being mustered, read from the clock at mount: Siang before noon, Malam
  after it. There is no filter on the roster code itself — the code is a
  column, so the _reason_ (CR, OFF, A, TGS) is read off the vacancy rather than
  searched for. The board's payload carries the date it read the roster for,
  and the table states it, because the roster column changes at midnight.
- **The board reads the roster too** (owner, 2026-09-22). Each paired operator
  on a card carries today's roster code, and a card whose unit nobody works on
  the chosen shift is marked **Kosong** — by the same rule as the table
  (`vacantOn` in `fleet-allocation/data.ts`), so a card and its row cannot
  disagree. The shift is **one value for both**: the board has its own shift
  control beside the fleet filter, the table keeps its own, and either drives
  the other. The board's status filter gains **Kosong** (PLAN only).
  Before this, somebody changing a standing operator read vacancy off the
  table, then hunted the unit on the board — the complaint that started it.
- **Both holders on one shift is flagged on the board** (owner, 2026-10-11).
  A pair is checked against the roster only when it is made (one Day, one
  Night); a roster that changes later can put both on the same shift, and
  then whoever taps second becomes a spare. On 2026-10-11 day that operator
  was handed SPARE and left before the board found him another unit. A PLAN
  card whose two non-standby holders both work the chosen shift today is
  found through the status filter **Bentrok shift** (PLAN only; with "all"
  shifts, either shift counts). The card itself carries no extra label (owner,
  2026-10-11, after a first version with a warning badge). Read from today's roster on the board's payload
  (`shiftClash` in `fleet-allocation/data.ts`); no other date is checked.
- **The operator dialog staffs the shift the desk is on** (owner, 2026-10-29;
  clock rule 2026-10-30). "Tambah operator" / "Alokasikan" on a PLAN card
  opens a dialog whose candidates come from
  `GET /v1/fleet-allocation/plan/candidates`, which answers
  `{ shift, candidates }`. The shift follows the clock on the day the dialog
  is opened (`deskShift`): 00:00–11:59 is today's morning (day) shift, 12:00–
  23:59 today's night. It replaced the `shift-start` boundary (04:00 / 16:00,
  `currentShift`) the first version used: an admin at 13:00 is staffing
  tonight, and at 02:00 the coming day shift. The walls, the engine and the
  tickets keep `shift-start`. Each row states, for today:
  - **SIMPER codes**, every one the operator holds, replacing the permit type.
    The unit's own code leads and is highlighted; six are shown and the rest
    counted, the full list on the tooltip.
  - **The roster code**, as the crew table shows it.
  - **The FTW category** as the FTW menu shows it (`Dapat Bekerja`,
    `Istirahat Minimal 1/2 Jam`, `Tidak Boleh Bekerja`), toned the same way,
    and **BELUM** when nothing was uploaded.

  **Layak** lists only operators who are eligible _and_ rostered to that
  shift: opened at 13:00 on a unit whose two holders both work days, it lists
  who can cover the night. **Semua** still lists everybody, and an off-shift
  operator stays selectable there — a standing pairing is not about one day,
  so the roster is a view in the dialog, not a refusal in `pairingRefusal`.
  Where the timeline cannot name the shift, the dialog says so and filters on
  eligibility alone rather than guessing. The ACTUAL tab's dialog is
  unchanged.

- **A search on the board spans every fleet** (owner, 2026-09-22). With text
  in the search box the formation filter is set aside: "DT4014" is a question
  about one machine, and answering "nowhere" because it sits in a formation
  other than the one on screen sent people through the fleet list one entry at
  a time. While a search (or "all fleets") is on screen each card names its
  fleet, since the cards no longer share one. **A unit code in the crew table
  is a link** to its card: it fills the board search with that code and
  scrolls up to it.
- **The long filters are searchable** — the board's fleet filter and the
  table's fleet and department filters (`AsyncSelect` fed from the page's own
  data; a search matches the fleet's area as well as its leader). Selects of
  two or three options stay native.
- **The PLAN file is the default, and Reset applies it** (owner, 2026-10-29).
  Importing a PLAN file no longer writes the live plan. The file is the
  **whole saved default plan**: committing it replaces the default
  (`fleet_plan_defaults`, one `fleet_plan_default_imports` row per commit as
  the audit trail) and leaves `fleet_plan_slots` and `fleet_plan_history`
  untouched. The preview compares the file with the saved default (new / moved
  / unchanged) and lists the **removed** default pairings the file does not name,
  before commit. Capacity (max 2 per unit) is judged inside the file alone;
  an empty file is refused. There is **no default until the first import after
  release**; until then Reset is disabled and the toolbar asks for an upload.
  The PLAN toolbar shows "Default: file, date, who, pairings" and, with manage
  permission, a **Reset** button. Reset never acts by itself: it opens a
  **confirmation dialog** that fetches `GET /plan/reset/preview` and shows how
  many pairings would be released, assigned and skipped, the skipped list with
  reasons, and a warning that the allocation engine, the provisional fleet wall
  and the slips read the PLAN, so a reset before the board is generated changes
  this shift. Confirming calls `POST /plan/reset`: in one transaction (unit rows
  locked, sorted) it releases every live pairing not in the default and assigns
  every default pairing not live, recording both in `fleet_plan_history` with
  source `reset`. **Stale pairings are skipped and listed, not forced**: an
  employee deleted, not `aktif`/`standby`, in a position outside fleet
  allocation, with a missing or expired SIMPER, or in another department than
  the unit (the same `pairingRefusal` the dialog uses, planning flag on). After
  a reset the live plan equals the default minus the skipped; a second reset
  changes nothing. With no default, both reset routes answer 409 `no_default`.
- **Generate fills today's empty units with spares** (owner, 2026-10-30).
  A **Generate** button beside Import and Reset (manage permission) pairs the
  shift's spare operators with the units nobody works on that shift — a unit
  whose operator is on leave, for instance — in the PLAN itself. It is the
  ACTUAL engine's spare step without the FTW and finger checks:
  - **The shift is the clock's**: pressed from 00:00 to 11:59 it fills the day
    shift (spares rostered `D`), from 12:00 the night (`N`), on today's
    roster date.
  - **Empty** means what **Kosong** means on the board: in allocation, and no
    `aktif` holder rostered to that shift (`vacantOn`).
  - **A spare** is an `aktif` fleet-allocation operator with no PLAN slot at
    all, rostered to that shift. `standby` and `nonaktif` operators are never
    assigned; a missing roster cell is not a shift.
  - **Matching** is the board's eligibility: the unit's SIMPER code held and
    unexpired, and a department-owned unit takes only its department.
  - **Priority** is the Prioritas Alokasi order (unranked last, then unit
    code): a spare who fits both EX6xx (rank 2) and EX5xx (rank 3) goes to
    EX6xx. Each unit takes the spare holding the **highest SIMPER class** in
    its unit type, then the lower NIK, so the same day gives the same answer
    (owner, 2026-11-05; _Spares are ranked by SIMPER class_).
  - **A unit already holding two operators** (say a Day operator on leave
    and a Night operator) gives up one to make room — a standby holder first,
    then one not working today, then one on the other shift. Reset brings
    the default pairing back when the operator returns.

  Like Reset it never acts by itself: a dialog fetches
  `GET /plan/generate/preview` and shows the shift, each unit → spare pairing,
  the holder a full unit gives up, the units left empty for want of a SIMPER
  match, and how many spares stay unused, with the warning that the engine,
  the provisional wall and the slips read the PLAN. Confirming calls
  `POST /plan/generate` with the previewed shift and the preview's token, and
  it writes **only what the dialog showed**: if the clock has crossed noon or
  midnight it answers 409 `shift_changed`, if the PLAN, roster or permits
  changed the answer it answers 409 `preview_stale`, and if another PLAN write
  holds it up for more than five seconds, 409 `plan_busy` — each asks for
  Generate to be opened again. Every change is recorded in the history with
  source `generate`. A second Generate on the
  same shift finds nothing more to do.

- **Standing-operator history** (owner, 2026-09-22). Every change to a unit's
  PLAN pairings is kept in `fleet_plan_history` — assigned or released, the
  operator (NIK and name as they were), from the board or an import, by whom,
  when — so the operator a unit had before can be found and put back. An
  import that moves an operator writes two lines: released from the old unit,
  then assigned to the new. The history is written in the same transaction as
  the pairing and read by nothing but its own route
  (`GET /v1/fleet-allocation/plan/units/:code/history`); allocation, tickets
  and the displays read `fleet_plan_slots` alone and are unchanged. Every card
  opens it from a **Riwayat** button, in the same drawer and timeline as the
  Unit Status history, headed by the unit's current pair. The pairings that
  stood when the history began were recorded as its first lines (source
  `migration`, dated from the pairing, no actor). No reason is asked for a
  change (owner, 2026-09-22): the history records who, what and when on its
  own, and assign/release stay one click. Putting a previous operator back is
  an ordinary assignment, so it passes every pairing rule again.

### FTW + attendance ingestion — shipped

- Both readiness signals are **snapshotted into local tables** (`ftw_readings`,
  `finger_readings`, keyed `nik` × `date`) — external sources are read-only
  and never queried from a request path; historical questions are answered
  locally.
- **FTW** comes from savera's `saverawatch` DB (`summary_insights_v2` +
  joins), manual uploads only, filtered to this site's company. The verdict
  is ingested as text (sleep minutes, sleep category, FTW decision) — savera's
  rules are operator-configurable, so re-encoding them here would drift.
- **Only people the employee register knows are kept** (owner, 2026-09-17).
  savera reports FTW for every driver on site, and a quarter of a morning's
  rows belonged to nobody in `employees` (187 of 714 on 2026-09-16) — read by
  no screen that decides anything, but listed raw by Monitoring FTW and its
  export. The pull drops them before writing, the same rule the booth pull
  applies to taps (`modules/roster/registered-niks.ts`, one definition for both), and counts
  them under `skipped`. Any employee counts whatever their status. Somebody
  added to the register later is picked up by the next pass while their date
  is still in the pull window (today and yesterday); older days are not
  back-filled. Rows already stored before the rule stay as they are (owner).
- **Monitoring FTW reads by colour** (owner, 2026-09-17): Tidak Boleh Bekerja
  (red), Istirahat (yellow), Dapat Bekerja (green), then Belum upload — and
  inside each, the newest upload first. The day no longer leads, and a late
  upload no longer lifts a green row above the others. Clicking a column still
  replaces this order entirely.
- **Every row carries the roster's own code for its day** (owner, 2026-09-20).
  savera knows nothing of the roster, so its list showed a day operator's 04:26
  filing and a night operator filing early for tonight as the same kind of row.
  On 2026-09-20 two of the screen's first nine rows were rostered `N`, which is
  why it appeared to disagree with the dashboard's count of eight — the
  dashboard counts one shift, this screen counts uploads. The code rather than
  a shift, because `CR`, `OFF` and the rest answer "why is this person here at
  all", and a reader who can see `D` and `N` will ask it. Null when the roster
  holds nothing for that day; it is read once for the whole range, and the
  export carries it too.
- **Monitoring FTW lists who has not filed** (owner, 2026-09-17). savera sends
  only what was uploaded, so the "Belum upload" category could never hold
  anyone. The list (and its export) now adds a row for every person rostered
  `D` or `N` on a day in the range who owes an FTW — the wall's own
  `ftwObliged` rule — and has no upload for that date at any hour; a late
  upload is an upload, flagged late, not a missing one. Such a row carries
  `rosterShift`, and is placed in Shift 1 or 2 by it, since it has no send
  time. These rows are what the fit-to-work wall counts as "Belum upload", so
  the two screens agree (2026-09-17 day: 12 on both). The operator's trail in the FTW list
  shows them too, as the days an operator did not file.
- **Attendance** comes from Nakula's raw tap log (`tbl_absen_all`), reduced to
  first IN / first OUT per person per day with device IPs — deliberately not
  Nakula's interpreted view (30 s a query vs milliseconds). Raw as recorded;
  shift-aware interpretation belongs to the consumer.
- **Timeline-driven, deadline-final:** the `ftw-ingest` and `finger-ingest`
  stages fire once and re-pull each minute — retry and late-arrival tolerance
  in one. A post-deadline upload does not count: the snapshot is final by rule,
  not stale. Manual sync routes (manage mode) cover pulls outside the timeline
  and recovery.
- **A pull runs until the deadline its readings are judged against**
  (2026-09-10) — `ftw-ingest` until `ftw-deadline`, `finger-ingest` until
  `finger-in`. A pull window is not a duration somebody chose; it is the span
  between a source becoming worth asking and the moment its answer stops
  mattering, and that second moment is already on the timeline. So a pull
  _stage_ is now **when pulling begins**, and widening the muster is a decision
  made on the Timeline screen rather than in a constant.
  - It replaced a fixed five minutes, which left the readings tables standing
    still for the rest of the morning — and with them the wall's two badges,
    which are computed from those tables on every request. The first honest
    picture of a shift arrived minutes before the bus left.
  - A deadline the timeline cannot name **falls back** to
    `INGEST_WINDOW_MINUTES` rather than refusing, and says which happened.
    Elsewhere a missing stage is a refusal; here pulling nothing empties the
    readings tables and takes every screen down with them, so the old five
    minutes is the floor.
  - One pass always runs before the clock is consulted, so a stage firing after
    its own deadline still pulls rather than concluding there is no time left.
  - Each pass logs how long the source took. Whether a cadence is affordable is
    a question about someone else's system; measured on production 2026-09-09
    at **~0.5 s for FTW and ~0.2 s for finger**, which is what settled the
    one-minute cadence.
- NIKs normalize digits-only / no leading zeros (savera's production-proven
  recipe) — the cross-system join key.

### Readiness on both shifts — shipped

- **FTW and fingerprint are required morning and night** (owner, 2026-08-29).
  The timeline is no longer the morning's alone: the day's six stages have a
  mirror twelve hours later (16:45 FTW, 17:15 finger, 17:25 spare validation,
  17:30 bus). Without an afternoon ingest a night worker's 15:00 FTW upload and
  17:00 tap are not pulled until the _next_ morning's run — about fourteen
  hours after a night board would need them.
- **The schedule is the yard's own, and the timeline now matches it**
  (owner, 2026-09-10). The site works to a flowchart with four gates — FTW
  upload, first tap, second tap, departure — and the application ran a
  different morning. The seeded times move to the flowchart's, in both shifts,
  twelve hours apart: shift start and FTW pulling at 04:00, finger pulling at
  04:30, FTW upload closing 05:22, first tap closing 05:25, the board at 05:26,
  the second tap at 05:28, departure at 05:30.
  - **`finger-second` is a new stage.** It is the tap a spare makes _after_ the
    board exists, to collect the unit it gave them, and the timeline had no
    vocabulary for it at all — so the one stage where a spare learns their unit
    existed on paper and nowhere else. It fires nothing yet; the printing that
    will hang off it is a later phase, and until then its value is that the
    screen people plan the morning on shows the morning they run.
  - **The board is built one minute after the tap deadline, not on it.** The
    scheduler ticks by the minute and nothing orders two stages within a tick,
    so sharing the minute would let a board be built before the last pull of
    tap data landed — a race that surfaces as a handful of operators
    mysteriously missing from a board they had tapped in for.
  - **A tick lands on second :01 of every minute.** It used to come every 60
    seconds from whenever the API last started, so a 17:24 stage fired
    anywhere up to 17:24:59 and moved with every deploy (the trial's evening
    boards were built 11–53 s after their stage). Aligned, a stage fires about
    a second after its time, and the minute between `finger-in` and
    `spare-validate` is always a full minute plus that second.
  - **Only new installations take the seeded times.** The seed inserts a stage
    it cannot find by name and never rewrites one, so a running site's schedule
    stays the operator's — which is the whole reason it is a table.
- **The shift lives on the stage, not in the action.** `timeline_stages.shift`
  (`day | night`, nullable) is what tells two rows carrying the same action
  apart. A night-suffixed action per stage would have grown the vocabulary once
  per action and left "day" as the unmarked default, which it is not.
- Nothing in the scheduler changed. Stages are claimed per row
  (`stage:${id}:${date}`), so a second row with the same action fires on its
  own, and both ingest hooks are idempotent upserts. `Dispatch` now carries
  `shift` so a hook doing real work knows which half of the day fired it.
- **`ftw_readings.shift` is not the shift and must never be read as one.**
  savera defines a `Shift 2` and no row has ever carried it: every upload is
  labelled `Shift 1` whatever the hour. The signal that night workers do fill
  FTW is the upload _time_ — savera's uploads peak twice, 03:00–05:00 and
  13:00–17:00. Shift comes from our own roster (`roster_days` +
  `rosterShift()`), the same authority the PLAN board uses.

### The pass rule — shipped

- **May this person take a unit on this shift?** One named, tested function
  (`modules/readiness/model.ts`), not a `where` clause inlined at the single place that
  needs it today. FTW passes when the decision is `FTW aman` **and** the sleep
  category is `Dapat Bekerja`; the fingerprint passes when the first IN tap is
  **strictly before** that shift's `finger-in` deadline, read from the master
  timeline. Both for a unit whose `ftw` flag is set, the tap alone otherwise.
- **The two FTW verdicts are separate axes and they disagree.** In seven days,
  234 readings say `FTW aman` beside a sleep category forbidding work — 105 of
  them `Tidak Boleh Bekerja`. Reading the decision alone is the obvious
  implementation and puts all 234 on a machine. `Istirahat Minimal 1/2 Jam` is
  a failure, not a conditional pass: the rule does not model "may work after
  resting" (owner, 2026-08-29).
- **A missing FTW row is a failure, not an exemption**, and a late upload never
  counts — the ingest window's "final by rule, not by staleness", carried
  through.
- **A verdict savera has reworded reads as `unreadable`, never as a quiet
  failure.** The readings are text precisely because savera's rules are
  operator-configurable; the cost is that a rewording stops matching, and this
  is where that cost becomes visible instead of emptying a board with no clue.
  All four verdict values observed in live data are known; comparison ignores
  casing and padding.
- **A row carrying only an OUT tap is `missing`, not `late`** — 1,466 of 8,906
  rows. It says nothing about arrival rather than denying it. An OUT pressed
  at the muster by somebody rostered to it is not an OUT for this purpose; see
  _An OUT at the muster is an arrival_ (2026-11-14).
- **No deadline in code.** `fingerInDeadline(shift)` returns null when the
  stage is missing or switched off, and a caller must refuse to build a board
  rather than invent one: an early default fails everyone, a late one passes
  everyone, and neither is visible.
- Checked against every live row, not only fixtures: the rule and the
  equivalent SQL agree exactly — FTW 3,406 pass / 378 fail of 3,784, and
  fingerprint 5,053 pass / 2,387 late / 1,466 missing of 8,906.

### Late FTW uploads — shipped

- **A reading uploaded at or after its shift's `ftw-deadline` is `late`, and
  `late` does not pass** (owner, 2026-08-30). Live data: 50 such uploads on
  2026-08-30, 398 on 2026-08-29 — this is the common case, not an edge one.
- **Why it is a rule rather than an accident of timing.** The `ftw-ingest`
  window closes minutes after the gate, but the _night_ pull covers today as
  well as yesterday, so a 05:19 upload lands in the table by the afternoon
  anyway. Without this rule the same board regenerated at 17:00 would place
  people it refused at 05:25 — a board whose answer depends on when the button
  was pressed. Reading `sent_at` makes the answer a fact about the morning.
- **`late` is its own verdict, not folded into `fail`.** `fail` is a medical
  answer (savera judged the person unfit); `late` is an administrative one
  (nobody judged them in time). Only the second is worth escalating, and a
  screen that showed both as "gagal" would send a supervisor looking for a sick
  operator who is standing in front of them, fit, holding a phone.
- **The escalation is manual and already had its button.** The candidate dialog
  shows late uploads in amber with the upload time — "FTW telat 05:19" — and a
  supervisor may place them, exactly as with any other refusal. The Fit To Work
  sync pulls the reading in on demand; the timeline was not changed.
- **`ftw-deadline` stops being a no-op marker** and becomes the rule for
  `late`. Move it and the rule moves. `null` is a refusal to generate, the same
  as a missing `finger-in`: with no configured deadline there is no such thing
  as late, and treating every upload as punctual would re-open the hole.
- A reading with no `sent_at` is judged on its verdict alone — inventing
  lateness from a null would fail people for a gap in our own record.

### The FTW category is savera's rule, applied here — shipped

**The category is worked out by Universe, from savera's own rules** (owner,
2026-09-21). savera still decides the rules; we stopped waiting for it to write
the answer down.

- **Why.** savera's background sync can create a person's insight row early,
  from a trickle of wearable data, and its five-minute job rewrites the
  category some laps later. On 2026-09-21 an operator with 8h30 of sleep read
  "Tidak Boleh Bekerja" at our last pass (05:21:41); savera corrected the row
  at 05:23:03; the board was built at 05:26 on the stale word. Five operators
  with 6h47–8h30 of sleep lost a unit that morning. No pull window fixes this:
  savera was still rewriting rows at 18:45.
- **What.** Each pass reads the active `default` rules from savera's
  `ftw_sleep_rules` and applies them to `summaries.sleep` — the minutes we
  already fetch. First rule by priority whose range holds the minutes, edges
  as the table's own `min_inclusive` / `max_inclusive` say, the rule's
  `decision_label` as the category. Nothing is hardcoded: an edit in savera
  takes effect on our next pull.
- **Evidence it is savera's answer, not a second opinion.** Applied to
  `summaries.sleep`, the rules reproduce savera's settled category on 10,395
  of 10,395 uploads over the fourteen days before the change. The rules name
  their metric `effective_sleep_minutes`, but `stage_effective_minutes`
  agrees on only 8,408 — the data, not the name, decided the input.
- **savera's own word is kept** in `ftw_readings.savera_category`, beside ours,
  so a disagreement is visible rather than overwritten. It is not shown on any
  screen (owner, 2026-09-21).
- **Fail safe.** Rules that cannot be read, or rules narrowed to a shift or a
  sleep type the engine cannot match yet, make the pass keep savera's own
  category — the behaviour before this change — and say so in the log. So do
  minutes no rule covers, and a rule that names no category: never an empty
  category, which every screen reads as "never uploaded" for somebody who did
  (review, 2026-09-21).
- **Unchanged:** the FTW decision (`FTW aman` / `Perlu Tindak Lanjut`) was
  already read from the raw answers for the same kind of staleness, and the
  late-upload rule is untouched.

### FTW uploads are read as they land — shipped

**The fetch reads savera's `summaries`, not its insight rows** (owner,
2026-09-22). savera writes `summary_insights_v2` on a five-minute job, and the
fetch used to require that row, so an upload was invisible for up to five
minutes after it landed. On 2026-09-22 three operators uploaded at 05:17,
05:18 and 05:20; savera wrote their insight rows at 05:21:00–05:21:04, after
our last pass before the 05:22 deadline, and all three read "Belum upload"
until someone pressed Sync at 07:07 — although they were on time.

- Everything the reading needs is on `summaries`: sleep, the three answers, the
  send time. The category comes from savera's rules (see above), so the insight
  row is joined only for `savera_category`, which is null until savera's job
  has run.
- Over the fifteen days before the change, the old and new reads returned the
  same 10,342 rows, field for field. They differ only inside those five
  minutes.
- **A re-upload replaces the earlier one entirely** (owner, 2026-09-22). savera
  keeps one row per person per day and rewrites it when somebody corrects an
  answer — no day in the fortnight held two — so each pass reads the correction
  as it stands, send time included. **A correction made after the deadline is
  late**, like any late upload: judging it by the first upload would let
  anybody file on time and fix it afterwards.
- **An upload nobody can categorise yet waits a pass** (review, 2026-09-22): a
  fresh upload savera has not categorised, on a pass that also lost the rules,
  is not written without a category — the walls would read it as "filed" and
  "not seen" at once. It lands on the next pass, a minute later; before this
  change it was not fetched at all, so the rare case is no worse.
- Unchanged: an upload after the deadline is still not pulled until Sync or the
  next day's window. It is late whatever it says; only the screens lag.

### The IN tap is split at noon — shipped

- **A day holds two shift-starts, so one "first IN" cannot serve both**
  (owner, 2026-08-30). `finger_readings` now carries `first_in_at` (the first
  IN before 12:00) and `first_in_pm_at` (the first at or after it). Resolve
  with `shiftIn(reading, shift)` — never `firstInAt ?? firstInPmAt`, which is
  the bug itself written as a fallback.
- **The bug it closes, from live data.** `distinct on (nik, tanggal) ... asc`
  took the earliest IN of the calendar day. A night worker finishing the
  previous shift taps OUT at 06:20 and presses IN as well; that 06:20 then
  stood as their arrival for the _evening_ shift, comfortably inside a 17:15
  gate. Six such rows on 2026-08-30 — and re-judged against the correct tap,
  three change verdict: two to `missing` (they went home and never came back)
  and one to `late` (real tap 17:16:11, one minute past the gate).
- **The error direction is what makes it worth fixing.** It passed people who
  had not arrived. A board that quietly seats an absent operator is worse than
  one that refuses a present one, because nobody goes looking.
- **Noon is a fixed hour, not a configured stage** (owner, 2026-08-30). No
  timeline stage marks where a night begins, and adding one costs more than it
  returns. The two tap clusters — 04:00–07:00 (1,128 rows) and 15:00–18:00
  (719) — leave a six-hour gap no plausible gate crosses.
- Only the IN is split. A shift's OUT is unambiguous and nothing judges it.

### An OUT at the muster is an arrival — shipped

- **The defect** (2026-11-14). A holder tapped at 04:35 with the machine
  left on _Pulang_. The live session, which hears no direction, took the tap
  as his arrival and the slip printed his unit. About thirty seconds later the
  pull stored the same tap as OUT. His reading became OUT-only (`missing`), and
  at `spare-validate` his unit went to a spare. The reports, which read the
  same readings, said he had not arrived.
- **The rule** (owner, 2026-11-14). An OUT tap counts as an arrival when it
  falls inside a shift's muster window **and** the person is rostered to that
  shift on that date (`D` for day, `N` for night, from the roster in force).
  Every other OUT stays an OUT.
- **The window** runs from `shift-start` up to `bus-depart` plus
  `DEVICE_COLLECT_GRACE_MINUTES` (default 30). That is the moment the booths
  stop being heard and pulled, so on the seeded timeline the windows are day
  04:00–06:00 and night 16:00–18:00. The end is exclusive. A missing stage
  means no window, never a default, and the OUT then stays an OUT.
- **Why the roster half.** The night window is exactly when the day shift
  goes home pressing _Pulang_. Without the roster check, every day worker
  leaving before 18:00 would become a night arrival on the Attendance screen
  and the dashboard. A night worker going home at 05:45 is not rostered `D`
  that date, so their tap stays an OUT too.
- **One rule for the slip and the board.** `deriveDate` (the reading) and
  `firstTapOf` (the slip) both ask `outIsArrival` in `modules/readiness/arrival-window.ts`.
  This reverses the 2026-09-15 rule that an OUT the pull recorded is never an
  arrival, but only inside the muster window and only for those rostered to
  it. A late OUT is still judged `late`, so the wider window seats nobody
  late.
- **Out of scope.** Shifts already past are left as they are: their boards
  and points (owner, 2026-11-14). Monitoring Tap and the Attendance wall still
  show the button the machine recorded (Masuk/Pulang, IN/OUT).
- **One day may read the new rule against the old board** (owner, 2026-11-14,
  accepted). A manual Sync, or regenerating a board, rebuilds today's and
  yesterday's readings from the taps, so the rule reaches yesterday's finger
  column. Its board and points are not rebuilt. For that one day, the report
  can show a holder whose finger passed who has no unit. The reading is the
  true one, and the mismatch ends with the first muster under the rule.

### The Attendance screen is roster-driven — shipped

- **A row is a shift, not a tap** (owner, 2026-08-30). The list is the union of
  every IN tap in range and every roster day that says `D` or `N`. Driven by
  taps alone, someone scheduled who **never tapped at all** had no row: the one
  screen whose job is to notice them could not. Live data for 2026-08-30: 1,833
  tap rows and **326 scheduled-but-absent rows that did not previously exist**.
- **Two contradictions are reported, and only two.** Scheduled and absent (red,
  sorted first — it is the only row here that can leave a unit without an
  operator at 05:30), and present but not scheduled (amber, row tinted). What a
  tap _means_ against a shift still belongs to the allocation engine.
- **A null roster code is not a mismatch.** 2,507 of 3,933 taps come from NIKs
  with no employee record — non-mining, and they will never have a roster.
  Flagging `code NOT IN (D, N)` would light up two thirds of the screen every
  morning to report a gap in our own records as though it were the tapper's
  anomaly. They stay visible, unflagged, with a dash for a roster.
- **Check-out is gone.** It existed only because a reading is keyed by
  (`nik`, `date`), so a night shift's 06:00 checkout landed on the _next_ date
  as a row with no arrival — 461 of them, needing a `checkoutOf` lookup to
  explain they were not faults. One row per rostered shift dissolves the
  question rather than answering it: the night shift's IN is on its own roster
  date. 124 OUT-only rows on 2026-08-30 stop being rows.
- **The roster join now requires the active document.** It did not before, so a
  re-uploaded month held two rows per (employee, date) and the lookup kept
  whichever arrived last — the archive silently overruling the roster in force.
- Depends on a real roster. This was not worth building against the dummy
  all-`D` August: every day read as 990 scheduled and ~660 present, and the
  mismatch bucket cannot exist when every code is `D`.

### The dashboard — shipped

- **Composed server-side, in one request** (owner, 2026-09-01). Every card is a
  count, and a screen that opened with a dozen round trips would spend longer
  assembling itself than reading anything. The whole payload takes ~80 ms.
- **Two gates, and they are not the same gate.** A _grant_ decides whether a
  section is sent at all; _scope_ decides how much of it. Both live in the API,
  because a card the web merely declines to render has still arrived over the
  wire. A withheld section is `null`, never zero — zero and "not yours to see"
  must not look alike.
- **People-shaped sections are scoped, machine-shaped ones are not.**
  Tidak tap, FTW and the personal strip go through `scopeWhere`, which
  fails closed: a `self` account with no NIK reports on nobody rather than on
  everybody. The unit register, the board, the kiosks and the ingest clock
  describe the site rather than a department — and the fleet board spans
  departments by design (the `manpower` scope correction, D8) — so their gate
  is the grant alone.
- **The denominator is the shift, not the roster.** 990 people carry a roster
  row for a given day; 322 of them are off, on leave, travelling or sick. Only
  `D` and `N` schedule a shift, so presence is read against 668. Counting
  against 990 would make an ordinary day look like a crisis, every day.
- **And it is _one_ shift, picked by the clock** (owner, 2026-09-18). Opened
  before noon the dashboard counts the day shift; from noon onwards, the night
  one. Every people-shaped figure obeys it — Tidak tap, FTW, the personal
  strip, the "unit terisi shift ini" card and the attention panel — and the
  payload carries the shift it counted, so the screen labels the cards from
  the site's clock rather than the reader's laptop.

  Both codes used to land in one denominator. On 2026-09-18 at 07:15 that read
  "belum upload FTW 408 dari 657" and "belum absen 657 dari 657", of which 324
  were night operators hours away from starting work: a red number printed
  every morning that nobody could act on. Shift-scoped the same moment reads
  332 rostered, and the FTW shortfall drops to 84.

  The boundary is noon rather than the `shift-start` stage, and deliberately.
  `currentShift` answers "which board does the TV in the yard show" and has to
  turn over exactly when the muster does; this one answers "which shift is the
  person at the desk asking about", where a configured stage would surprise
  them — at 13:00 an admin is looking ahead to tonight, not back at a day shift
  the timeline still calls current until 16:00. Noon is also the boundary the
  application already splits the day on everywhere else: `first_in_at` against
  `first_in_pm_at`, the FTW upload shift, and the plan board's crew table. The
  two live side by side in `libs/domain/shift.ts` as `currentShift` and
  `deskShift`. Between 12:00 and the night `shift-start` they disagree on
  purpose, and the dashboard says which one it used.

- **A tap is read from the shift's own column, never `a ?? b`.** The noon split
  exists because one date holds two arrivals; the fallback it refuses is a
  night operator's 06:20 wrong-button tap on the way home standing as their
  arrival for a shift that starts at 17:00. The personal strip and the seat
  lookup follow the same rule, so "you tapped at" and "you are on" are both
  about the shift the cards are about.
- **A `self` account gets its own day, not a smaller version of the site's.**
  Roster code, FTW verdict, tap time, the unit today's board seated them on,
  and anything they are waiting on. An aggregate over a department means
  nothing to an operator; "you are on D, you tapped at 04:45, you are on
  DT4023" is the only line on the page they can act on. Everyone else gets the
  strip too, because everyone has a shift.
- **The grid is seven cards in a fixed order** (owner, 2026-09-18; _Hadir_ and
  _SIMPER_ left it in #241): _Tidak lolos FTW · Belum upload FTW · Tidak tap_,
  then _ACTUAL shift ini · Unit terisi · Unit tidak terisi · Unit breakdown_.
  The people, then the yard. A card the caller has no grant for leaves a gap
  rather than shifting the rest up: the reader is missing a card, not looking
  at a different one.
- **Unit tidak terisi is its own card.** It used to be the small print under
  _Unit terisi_, where a shortfall of 292 read as a footnote to a 0 — and the
  shortfall is the half somebody has to act on.
- **ACTUAL is about the shift, not the day** (owner, 2026-09-18), and it
  reports the clock rather than a count. It used to read `1/2` for the day's
  two boards, which answers a question nobody at a muster asks — by the time
  tonight's board matters, it is tonight's shift. A board generated at 04:10
  and one generated at 07:04 are very different mornings, and the second is
  the one somebody wants to know about. No board for this shift shows "—" and
  "belum digenerate", never a zero: not generated and generated-holding-
  nothing are different mornings too.

  The instant is sent as an ISO string and rendered through `siteClock`, which
  moved to `lib` when the dashboard became its second caller. `generated_at`
  is a `timestamptz`, and its `::text` form carries a space separator and a
  bare `+00` offset that browsers are not obliged to parse — the card would
  have printed "—" all morning with nothing anywhere saying why.

- **Three cards were taken out** (owner, 2026-09-18). _Fit shift ini_ said the
  same thing as the two beside it with the sign reversed, and the reader who
  needs to act is looking for the failures. _Display TV online_ is not about
  the shift at all. Both counts left the payload with them — `ftw.fit` and the
  whole `devices` section — because a figure no screen reads has still crossed
  the wire. Offline displays keep their rows in the attention panel: a dark TV
  in the yard is exactly the sort of thing nobody notices without being told.
  _Unit belum masuk fleet_ went the same way, and `fleetConfig` with it; the
  gap it reported is Fleet Settings' own business and that screen shows it.
- **Unmatched source readings were a second such card, and were taken out**
  (owner, 2026-09-01). A reading whose NIK matches nobody is not an error
  anywhere — it is simply skipped, by these counts, by the attendance table,
  and by the allocation engine's candidate pool. On 2026-09-01 that was 101 of
  344 FTW rows and 531 of 1155 taps, so every other figure on the page is
  quietly computed over the remainder. The finding stands and is worth chasing;
  the dashboard is simply not where it is reported.
- **The FTW section counts who _owes_ a filing, not who is on shift** (owner,
  2026-09-18). The same narrowing the fit-to-work wall has always applied, and
  now from the same definition: `modules/readiness/ftw-obliged.ts` holds the rule once, as a
  `where` the dashboard drops into its aggregate and as the set the wall, the
  ingest list and the ticket already asked for. On 2026-09-18 the card read
  "belum upload 84" where 10 was the answer — of the other 74, seventy-two hold
  no licence for a unit the master marks `ftw` and two sit in a position that
  is never allocated a unit at all. None of them had filed, which is not a
  failure; it is the rule working. It narrows the whole section rather than
  the missing count alone, because a denominator holding people whose filings
  were never counted makes "240 fit of 332" arithmetic nobody can reproduce.

  **Superseded 2026-12-17 (#241):** this paragraph used to say attendance is
  deliberately not narrowed, because everybody rostered is expected at the
  gate. The not-tapped card now counts Operators only (on 2026-12-01 it read 377
  not tapped, 1 of them an Operator); the reason is under "#241 Dashboard
  figures say whom they are about" at the end of this file.

- **A filing passes on both verdicts or neither** (owner, 2026-09-18). savera
  sends two independent answers — `ftw_decision` ("FTW aman") and
  `sleep_category` ("Dapat Bekerja") — and the board, the walls and now this
  card all require both. The card used to read the decision alone, which made
  it the most optimistic number on the page: on 2026-09-18 it showed 2 people
  worth looking at where the Fit To Work menu showed 7, because six "FTW aman"
  rows carried a category of "Tidak Boleh Bekerja" or "Istirahat Minimal N
  Jam". Neither column is a summary of the other. Lateness is deliberately not
  part of this card — `judgeFtw` fails a filing sent after the deadline, but
  that is an allocation gate rather than anything about the person's fitness,
  and the card sends its reader to Fit To Work to look for a health reason.

  The attention row names the verdict that _failed_, in savera's own words.
  Sending the decision regardless printed "FTW aman" beside a name listed as
  unfit — the row arguing with itself in front of the supervisor acting on it.

  **The Fit To Work menu still tints its rows by category alone**, so a filing
  that clears the category and fails the decision reads green there and counts
  here. That is one person on 2026-09-18, and it is the menu that is short.

- **Four charts replaced the attention table** (owner, 2026-09-18). The table
  listed ten names and a badge; the verdict on it was "jelek dan tidak
  informatif", and fairly — a list of whoever sorted first never did say how
  the shift was going. In its place are the four panels the operations admin
  rebuilt by hand in a spreadsheet for every morning meeting: _Rasio
  Operator_, _Operator Spare_, _Laporan Alat_, _Istirahat_. The numbers were
  always in this database; only the assembling was manual.

  Stacked by how much width each panel needs rather than in a plain grid
  (owner, 2026-09-18): _Rasio Operator_ full width, then _Laporan Alat_ full
  width, then the two treemaps side by side. The first two carry a row per
  category and a group of three columns per unit class — both run out of room
  in half a screen, and a rotated axis label is the first thing to go. The
  treemaps are a handful of tiles each and drop to one column when the
  viewport can no longer hold two.

  **One categorisation across the three operator panels**, so a bar and a tile
  reading "DOZER" are about the same dozers. `unit_types` is nearly the report's
  own vocabulary already; the one place it is too coarse is `EXCAVATOR`, which
  holds both the production digger that leads a formation and the small
  excavator that supports one. `unit_classes` draws exactly that line, so
  excavators group by class and everything else by type. The equipment panel is
  deliberately finer — it wants the tonnage split (`REARDUMP100T` against
  `REARDUMP60T`) that the operator panels would drown in. Two questions, two
  granularities.

  **A spare belongs to the best unit their licences reach.** Over half hold
  licences across two or three categories (58 and 14 of 131 on 2026-09-18), and
  counting one person under each would draw a treemap whose tiles sum to more
  than the pool. Priority rank breaks the tie rather than an arbitrary pick,
  because it is already the order the engine would crew them in. Spares are in
  the ratio chart too, not only in their own tile: a ratio that left out 131 of
  330 people would be a ratio of something nobody asked about.

  **Every operator the shift has lands in exactly one ratio bucket**
  (2026-10-09 trial, when 61 who had tapped in vanished). No tap: _Belum
  finger_. Tapped and owing no FTW — by the FTW cards' own rule
  (`modules/readiness/ftw-obliged.ts`), so a digger, dozer or small excavator whose units ask for
  none — or tapped with a passing filing: _Siap kerja_. Tapped, owing a filing,
  and none passing or none sent: _Tidak lolos FTW_. A standby employee (an
  induction hold included) is not on the ratio, as the engine gives them no
  unit. **Laporan Alat counts standby units as ready** (owner, 2026-10-09): the
  engine crews them, and "Beroperasi" above "Siap" read as an error.

  **Names stay the register's own.** The morning report writes OHT, DT and
  DIGGER; the screen writes `REAR DUMP TRUCK`, `DUMP TRUCK` and `BIGDIGGER`,
  because every other menu spells them the way the register does and one screen
  inventing a second vocabulary is how two people come to count different
  things.

  **The charts need all three grants they are made of** — `fleet-allocation`,
  `attendance` and `fit-to-work`. A bar labelled "tidak lolos FTW" is a
  fit-to-work figure whatever panel it is drawn on, and opening it on the
  allocation grant alone would hand FTW numbers to somebody the FTW section is
  withheld from.

- **The page never loads blank** (owner, 2026-09-18). The request takes
  300–600 ms, and every card, the personal strip and the charts render only
  once their section has arrived — so for that long the page was a title over
  nothing. It now shows a skeleton of its eventual shape, predicted from the
  grants the shell already holds (the same grants the API gates each section
  on) and from whether the account carries a NIK, so an operator whose whole
  dashboard is the personal strip does not watch seven cards and four charts
  appear and vanish. The prediction only places grey blocks; the real cards
  still gate on the payload, never on it.

  Each placeholder is built at its component's own measurements — the card's
  44px icon well and 32px figure, the chart heights (shared constants, so the
  two cannot drift), the table's 40px header and 45px rows — because a
  skeleton a row short makes the page jump when the data replaces it. Only the
  first load shows it: the minute refetch keeps the previous figures on
  screen. A failed first load says so with a retry, rather than leaving a
  blank that reads as "nothing to report".

- **The chart palette is validated, not chosen by eye.** Eight categorical
  slots in a fixed order (identity, never rank — these panels re-sort every
  minute, and a palette assigned by size would repaint DOZER as one more
  operator tapped in), validated against this application's own glass surfaces
  rather than any default: worst adjacent CVD ΔE 8.4 dark / 9.1 light, normal
  vision 19.3 / 19.6. A ninth category is never a generated hue — it folds into
  `LAINNYA`, shown rather than dropped.

  The ratio bar uses the reserved status palette, and **its segment order is
  load-bearing**: status green and status red sit ΔE 4.1 apart under
  deuteranopia, so amber is always between them and they never share an edge.
  Every segment carries its own count and the table beneath repeats them, which
  is also the relief the light-mode contrast warning obliges. The equipment
  panel counts machines on one axis; the spreadsheet it replaces drew
  percentages and printed counts on the bars, which is two scales in one frame.

  The eight named categories were checked against the register, not assumed:
  the first draft carried `WHEELDIGGER` (one machine, in no formation, crewed
  by nobody) and omitted `MANHAUL TRUCK`, which would have folded five real
  operators into `LAINNYA` with nothing saying so.

- **The SIMPER card is gone** (#241). It was withheld until the register carried
  expiry dates (every active employee had a SIMPER _type_, exactly one had a
  date, so a count of zero would have read as "all clear"). Expiry is not a
  shift matter, so the card, its `simper` section and its query were removed
  rather than waited on; see "#241 Dashboard figures say whom they are about".

### Allocation is scoped to formations — shipped

- **A unit takes part when it belongs to a formation** (owner, 2026-08-31): it
  leads one (`fleets.digger_unit_id`) or it hauls for one (`fleet_units`).
  That is the whole rule. Before this the engine was driven by `units` alone
  and built a **447-slot board against 15 units in a formation**, where every
  bus, forklift, lowboy and ambulance was a permanently idle vacancy nobody
  would ever fill.
- **The old "Unit support" filter was a residual, and its name lied.** It meant
  "in no fleet" and held most of the register — dump trucks, excavators,
  dozers. Those are production units nobody had paired to a formation yet, not
  support machines. It is gone, and so is "Semua fleet": the formation filter
  is now purely what Fleet Setting holds, so every option names a decision
  somebody made.
- **No-fleet is a visibility bucket, not a second scope** (owner, 2026-08-31).
  It holds every active unit that belongs to no formation, and the engine
  ignores it entirely — the focus is the units that are in a fleet. It exists
  so a machine cannot fall out of allocation unnoticed, which is a question
  about what an operator can see rather than about what the engine computes.
- **PLAN and the engine have different scopes, and the difference is the
  point** (owner, 2026-08-31). The PLAN board carries the whole active
  register, with the no-fleet entry as an option in its formation filter, so a
  standing pairing can be set on any machine: "operator A holds 4019" is a fact
  about a person and a machine, true whether or not 4019 is in a formation
  today. The engine reads only formations.
- **So an operator whose standing unit has no formation becomes a spare.**
  `buildBoard` scopes `planned` to formations, so their pairing never counts as
  holding a slot, and they fall into the spare pool — which is exactly what an
  empty seat in a fleet needs. An operator whose unit _is_ in a formation keeps
  it first, before any spare is offered anything. Both still follow the roster:
  it decides who is a candidate at all, and being a spare is not a way around
  it. Four tests pin this, including the one that would catch a spare
  outranking a formation's own holder.
- **The board's summary counts the selected formation, not the register.** With
  the whole register on PLAN, a total of 447 beside a screen showing one
  eight-unit fleet describes nothing anybody is looking at.
- **A spare card carries the SIMPER codes its operator holds** (owner,
  2026-08-31), delivered with the board rather than fetched per operator — the
  pool is several hundred people. The badges are deliberately _smaller_ than
  the department badge: the department says who an operator belongs to, the
  codes say what they may drive, and several of the second only fit beside one
  of the first if each is slighter.
- **Six badges, then a count.** The register runs from one code to
  twenty-three; most operators hold two or six. A card rendering twenty-three
  would stand several times the height of the ones beside it and break the
  grid, so the rest becomes `+N` with the full list on the card's tooltip.
- **The pool is filtered by code and paged.** The code filter is a set of
  checkboxes, not a single choice — an operator holds several, and the question
  behind it ("who can drive this") is answered by _any_ of the ticked codes
  rather than all of them. Paging exists because the pool is the whole
  allocatable workforce minus whoever is paired, on a screen whose subject is
  the units above it.
- **Its membership is derived, never stored.** Formations are reshuffled often,
  and a stored list of "everything else" goes stale the moment one is edited —
  silently, because nothing about a stale row looks wrong. Deriving it makes
  the entry correct by construction: a unit pulled out of a fleet is in it on
  the next read, and one added to a fleet leaves without anyone remembering.
  `no_fleet_units` was dropped in `0020` (verified empty first).
- **So there is nothing to edit, and nothing to delete.** The entry is
  read-only: an editing endpoint could only ever disagree with the formations
  it is computed from. It stays pinned above the formations in Fleet Setting,
  and "cannot be deleted" remains a property of having no record behind it.
- **A unit is configured in exactly one place.** `fleets.leader_unit_id` is
  unique and `fleet_units.unit_id` is unique across the table, so joining on
  either can never double a card.
- **A fleet's bus is deliberately not in scope by being a bus.** It is crew
  transport rather than a machine the pool crews — across every board generated
  so far, all 52 bus slots were empty — and two buses serve more than one
  formation, so a bus has no single fleet to be filed under.
- **Support has its own filter option on every screen that has one**: the PLAN
  board, the Actual board, and the audit table. "No fleet" was two answers in
  one — a dozer somebody has to crew, and a forklift nobody does — and on PLAN,
  which carries the whole active register, both sat in the same list. The
  option only appears where the board actually holds one.
- **Support units are in scope, and grouped apart** (owner, 2026-09-04). A
  dozer, a water truck or a spare digger is crewed like anything else; what it
  lacks is a formation, not an operator. `units.fleet_support` — set by the
  import from a row that names no fleet — is what puts them on the board, and
  they arrive as one **Support** group that sorts after every formation, on the
  Actual board and on the TV alike. Never mixed into a pit somebody is standing
  in front of.
- **The flag is set, not derived.** A unit falling into scope because a text
  column stopped being empty is exactly the accident it exists to prevent.
- **The cost that remains, accepted knowingly.** An active unit the import
  never names is not allocated and is not reported idle either — it goes quiet
  rather than loudly empty. This is the failure `modules/allocation/allocation.ts` was rewritten
  to escape once before, when a PLAN-driven board hid nine of fifteen units.
  What answers it is the no-fleet entry: the units are listed, in Fleet
  Setting, where someone deciding formations is already looking.

### Spares are offered in two tiers — shipped

- **An operator who holds no unit anywhere is offered a vacancy before one who
  does** (owner, 2026-09-01). Everyone in the spare pool is unattached _today_,
  but not for the same reason: some hold nothing at all, others hold a machine
  that is broken down, on standby, or in no formation. Seating the second group
  on somebody else's unit is the expensive placement — when their own machine
  comes back, taking it means pulling them off a seat and opening a fresh
  vacancy mid-shift, which the application does not handle and a supervisor
  sorts out by hand.
- **Ordering, never filtering.** If no unattached spare can take a unit — wrong
  SIMPER, wrong department, none left — a standing holder still gets it. A seat
  left empty beside somebody able to fill it would cost far more than the
  reshuffle this avoids. A test pins exactly that case.
- **The price: first-come-first-served no longer holds across the whole pool.**
  An unattached spare who tapped at 05:10 now outranks a standing holder who
  tapped at 04:48. Accepted knowingly; the tap still orders each tier
  internally, so "arrive early" keeps its meaning within a tier.
- **Measured on the 2026-09-01 day board**: all 14 spare placements moved to
  operators holding no standing unit (four had previously gone to standing
  holders), and the number of filled seats did not change — 16 either way. The
  reordering cost no coverage.

### Spares are ranked by SIMPER class — shipped

- **Inside each tier, the spare holding the highest SIMPER class goes first;
  the tap only breaks a tie** (owner, 2026-11-05). On the 2026-11-04 day board
  EX4011 (40T) went to Maswal Ramadan, who tapped first (05:06) and holds
  nothing above EXC 470, while Onesimus Balalembang (05:12, codes up to the
  250T) and Vinsensius (05:15, up to the 120T) went to 20T units. The site
  wants the bigger licence on the bigger machine.
- **A class is the best Prioritas Alokasi rank among the active units whose
  SIMPER code the person holds, counted in the vacancy's own unit type.** Per
  type because the ranks run across types — excavators 1–8, then dump trucks,
  rear dumps, dozers — and a dump-truck code ranked 9 says nothing about
  driving a rear dump ranked 10. A code found only on inactive units or
  unranked descriptions gives no class; such a spare waits behind everyone
  who has one.
- **The order of a vacancy's candidates:** unattached before standing (the
  tier stays first), then class, then tap, then NIK. A late tap holding the
  bigger licence outranks an early one holding a smaller — accepted
  knowingly, as the price of the rule. A spare already holding a slip for a
  vacancy still keeps it.
- **The ripple is accepted.** Vacancies run biggest-first, so the best
  licences go to the biggest open seats, and somebody may land above the
  vacancy that raised the question — Onesimus onto a 200T, say — as long as
  they hold its code (owner).
- **PLAN Generate uses the same rule**, with NIK in place of the tap.
- **Still a greedy fill, so the seat count is not guaranteed.** The loop
  never goes back. A spare holding a high class _and_ the only licence for a
  rarer unit further down the list can be taken by a bigger vacancy that an
  earlier tap could have filled, leaving the rarer unit empty. The old tap
  order carried the same risk, only at random; preferring the widest licence
  makes it more likely. **Measured over 30 shifts** (2026-10-20 to 11-04,
  every board with spares; the same people and vacancies replayed under both
  orders, on today's PLAN and skills): the class order left **no** seat empty
  that the tap order filled — 2,456 spare seats either way, 567 of them
  moved. A perfect matching would have filled one more, once: WT1006 on
  2026-10-24 night, whose only candidate took MH1003 earlier in the list
  under either order. If it grows, the remedy is a repair pass after the fill
  (move a seated spare to an empty unit when someone left over can take
  their seat, never a `plan` seat or one a slip names), not a return to the
  tap.
- **Measured on the 2026-11-04 day board** (replayed with that morning's
  standing seats and its 33 spares; the old rule reproduced the stored board
  exactly): five excavator seats changed — EX7011 (200T) Winarto → Onesimus,
  EX6002 (120T) Simon Bota → Winarto, EX4011 (40T) Maswal → Simon Bota,
  EX2014 Onesimus → Vinsensius, EX2025 Vinsensius → Maswal — and the filled
  seats stayed at 269 of 281. Vinsensius did not reach EX4011: Simon Bota
  holds the same class and tapped first. Counted across types instead, six
  rear dumps would have reshuffled on cross-type rank alone.
- Code: `modules/allocation/spare-class.ts` (`simperClasses`, `classIn`), used by `modules/allocation/allocation.ts`
  and `modules/allocation/plan-generate.ts`.

### The board's audit table — shipped

- **One line per operator the roster put on this shift, and what became of
  them** (owner, 2026-08-31), under the Actual detail's history. Columns:
  fleet, plan unit, operator, SIMPER codes, FTW verdict, finger check-in,
  actual unit. It exists so the two questions behind every disputed slot — did
  they pass FTW, did they tap — stop being answered by opening two other menus
  and matching NIKs by eye.
- **The row is the person, not the slot.** "Plan unit → actual unit" is a
  movement, and a movement needs someone to move. Units nobody filled are
  already on the board above, so the table does not repeat them.
- **The fleet column is where they _worked_, falling back to where they
  belong** (owner, 2026-09-01). A spare who filled a seat in EX4001 worked
  EX4001 that shift, so filtering a formation answers "who was this
  formation's business today": its standing operators, including the ones it
  lost, and whoever drove its units in their place. Inside a formation the rows
  read unit by unit, with the operators the board placed nowhere following.
- **The actual unit closes the row, and carries the decision in its colour**
  (owner, 2026-09-01). Green kept the unit they stand on, amber came in to fill
  one, red left the shift without a machine and reads `NO UNIT` — a badge
  rather than a dash, because "nobody gave this person a unit" is a finding,
  not a blank. It is the only coloured cell in the row and the answer the whole
  line was building towards, so a separate decision column was dropped as a
  second way of saying the same thing. The word stays on the tooltip, which is
  what keeps a spare and a supervisor's placement — both amber, as on the fleet
  wall — distinguishable to anyone who asks.
- **The check-in column sorts** (owner, 2026-09-01): click for earliest first,
  again for latest, again to return to the formation order. Earliest-first is
  the direction the engine itself works in — within a SIMPER class it offers
  vacancies to spares first come first served by the tap — so the sorted
  table replays the order the decisions were made in. Operators with no tap sit at the end whichever
  way the column points: a missing tap is neither early nor late, and putting
  it first on the reverse would parade the people who never arrived above
  everyone who did.
- **Rows within a formation read by decision, not by unit code**: the seats it
  filled, then the people it turned away. Reading a fleet is asking "who is on
  it, and who should have been" in that order; sorting by unit interleaved the
  two and made the second question something to hunt for. Unit code is the
  tiebreaker, so each block still runs unit by unit.
- **The five decisions come from the engine's stored `source`**, never from
  comparing unit codes — only the source can tell a spare who landed on their
  own unit from a holder the plan kept. `not-ready` and `no-seat` stay apart in
  the data even though both render red: when a formation runs short, somebody
  turned away by FTW is a different problem from somebody ready with nowhere to
  sit.
- **The FTW column reports the verdict the engine used for that person, not
  the pool's default.** `candidates()` judges everyone as though FTW were
  required, and a unit that does not require it has the engine ask again — so
  the table applies the rule of the unit they were placed on, or failing that
  their standing unit. Without this a digger with `ftw = false` showed "no
  reading" beside an operator the board had happily seated, and the table
  contradicted the thing it exists to explain.
- **The roster is the gate, and it is the engine's own call** (`candidates()`),
  so the table can neither explain a decision about somebody the engine never
  considered nor omit somebody it did.
- **No standing unit reads SPARE, not a dash.** It is not missing data — it is
  what a spare _is_.
- **Formations first, spares last.** A spare here is anyone with no formation:
  no standing unit at all, or a standing unit that belongs to none.
- **Filtered by formation, FTW verdict, finger verdict, and SIMPER code**
  (owner, 2026-09-01). The formation filter carries one entry beyond the
  formations themselves — the rows in none of them, where every spare and every
  no-fleet unit's holder sits, which is the bucket somebody scanning for "who
  was left over" actually wants. The first three are single choices, because a row has exactly one
  verdict and "pass or fail" asks for everything; only SIMPER is a set of
  checkboxes, because an operator holds several codes at once. Each filter
  offers only what the board actually contains — a verdict nobody on this shift
  has is a choice that can only empty the table. The code filter is ANY, not
  ALL: a unit asks for one code, so holding any of the ticked ones is what
  makes an operator relevant. That checkbox control now also serves the spare
  pool on the PLAN board, extracted rather than written twice.
- **The readiness columns are read as they stand now, not as the engine saw
  them.** `fleet_actual_slots` records outcomes, not the verdicts behind them,
  and readings keep arriving after generation — the 2026-08-30 day board was
  built at 05:20 and 711 of that date's FTW rows synced afterwards. So these
  columns agree with the Fit To Work and Attendance menus, which is what they
  are here to replace, and can differ from what the engine saw. The panel says
  so above the table rather than leaving it to be discovered.

### The allocation engine — shipped

- `spare-validate` is no longer a no-op. It builds and stores one shift's
  board: **every active unit** (minus `breakdown`, which needs no operator;
  `standby` units are allocated since 2026-09-15), its planned operator kept if
  they pass, and every vacancy offered
  to the spare pool **first come first served by `first_in_at`**, subject to
  the same SIMPER and department rules PLAN enforces. (Since refined: the
  tier, then the SIMPER class, come before the tap — _Spares are offered in
  two tiers_, _Spares are ranked by SIMPER class_.)
- **The board is driven by `units`, not by `fleet_plan_slots`.** It was the
  other way round at first, and that hid the units most in need of showing: a
  unit the plan has no standing pairing for is idle by default, and it never
  appeared as a vacancy at all. On the site's first real board nine of fifteen
  units were invisible, and it reported one idle unit while ten had nobody on
  them. PLAN answers "who usually drives this", never "which units exist".
- **The eligibility rules stayed one implementation.** `refusePairing` ran a
  SIMPER query per call, which the engine would have asked thousands of times
  in the one code path that runs against a clock. The rule was extracted as a
  pure predicate over preloaded data (`pairingRefusal`) with `refusePairing` as
  its fetching wrapper — rather than a second bulk copy, whose drift would show
  up as an operator who may be paired by hand but never by the engine.
- **Two refusals rather than a board built on a guess:** a stage carrying no
  shift cannot say which board it is building, and a shift with no active
  `finger-in` stage has no deadline and therefore no pass rule. Both log and
  stop. A full screen of confident nonsense is worse than an empty one.
- **Placement is deterministic** — tier, SIMPER class, `tapped_at`, then NIK — so a regenerated
  board is identical to the one people already read.
- **The plan is standing, so it has no date**: every unit in `fleet_plan_slots`
  appears on every board. Correct for the yard, and the thing that makes shared
  fixtures in tests lie.
- **Not yet verified end to end.** Dev holds no PLAN slots and no roster for a
  date the readings cover, so a live run produces an empty board without error.
  An August roster and PLAN data are the prerequisite for acceptance testing.

### The Actual tab — shipped

- The tab lists the generated boards (newest first, with the **idle count**
  spelled out — the number the screen exists for), and one board opens unit by
  unit with vacancies as rows like any other.
- **Editing is unconditional.** The board is never frozen, so there is no state
  in which a supervisor is told the morning is closed. A person placed by hand
  is recorded as `manual`, never as `plan` or `spare`: the board must not claim
  the engine chose someone it did not.
- **The candidate list shows refusals rather than hiding them.** Every operator
  rostered to the shift appears, with the readiness verdict and the eligibility
  rule's own words beside them. Someone overriding the engine is entitled to
  see what the engine saw — and may place a person it refused, which is the
  point of an override. `ready` is the readiness verdict alone and is not
  "may take this unit"; the refusal is a separate axis.
- One person, one unit per board: enforced by a partial unique index and
  answered as a 409 naming the unit they are already on.
- Generating from the screen **replaces**, the same as the timeline stage, and
  refuses when the shift has no active `finger-in` deadline rather than
  defaulting to one.
- The static port's mock (`ACTUAL_INIT`) and its "create then lock" flow are
  gone. There was never a lock — the board is generated twice a day and stays
  editable.
- **A board carries its own copy of the formations it was built in** (owner,
  2026-09-04). Generating writes the digger code, work area and bus code of
  every formation onto the board itself (`fleet_actual_fleets`), and the Actual
  menu, its audit table and the fleet TV all group by that copy rather than by
  Fleet Setting. Fleet Setting describes today and is legitimately rewritten
  between shifts — five formations in the morning, three different ones at
  night — while a board describes a shift that has already happened. Reading
  the second through the first erased the morning board from the wall when a
  formation was disbanded, and silently relabelled it with a later work area
  when a digger was reused.
- **The copy is a copy, not a link.** Disbanding a formation leaves the board
  intact and only clears the breadcrumb back to Fleet Setting. Boards generated
  before this shipped carry no copy and read as "no formation": that record was
  never written, and borrowing today's is exactly what the defect was.

### The support wall — shipped

- **A reserved screen of its own** (owner, 2026-09-04), id `fleet-support`,
  created the first time anybody opens the Display menu. Support is not a pit:
  its machines are scattered across the site, so putting them in a pit screen's
  rotation would have a TV at one panel cycling through dozers working
  somewhere else. The yard always has support units, so the screen is part of
  the product rather than something to set up.
- **Plan first, then the board — the same as every formation wall** (owner,
  2026-09-18). From the changeover it shows each support unit's standing
  operator, taken from the plan and marked provisional; once `spare-validate`
  has built the board it shows who the board actually put there, spares
  included. The second half always worked, because a board gives the support
  group a snapshot row of its own. The first never did: a support unit belongs
  to no formation, so its plan slot carries no group id, and the wall dropped
  every slot without one. On 2026-09-18 the plan held 42 support units, 28 with
  an operator rostered on, and the wall showed none of them until the board.
  Plan support slots now gather under one fixed key; a slot with no id that is
  not support still drops out, as before.
- **Off the pit walls, not off the site** (fixed 2026-11-13). A formation TV
  never shows the support units, but a person naming no screen — the phone's
  Papan ACTUAL, a browser previewing the whole board — gets every formation
  and then the support group, last. Before the fix that answer took the pit
  walls' rule too, so the phone counted 243 empty units where the Actual board
  had 281: the 38 missing were the empty support units.
- **Fixed in every respect but its dwell.** Name, layout and contents are
  decided by what it is; `rotateSeconds` is the one honest question, because
  how long a slide should hold depends on the room. Changes to the rest are
  refused with a message, not ignored — and refused on a _real_ change, so a
  form echoing values back unchanged still goes through. It cannot be deleted,
  and its id cannot be taken by a new device.
- **Six cards to a slide, one row.** Half a formation slide's widest row,
  because each of these cards carries two badges a formation card does not:
  where the unit is working, and which vehicle brings its crew. Those two are
  the whole reason somebody walks up to this screen. Fifty-nine support units
  is ten slides.
- **The unit's own work area is on the board**, not only its group's. A
  formation's members share one and the group carries it; the support group has
  none, and without a per-slot column each of its machines' whereabouts that
  shift was simply not recorded.
- The formation header drops its leader badge on this screen — the support
  group is led by none.
- **The card shows no NIK** (owner, 2026-09-04). It carries the operator's
  photograph and their name, and a number identifying somebody already looking
  out of the card was a line of height a quadrant on a monitor wall cannot
  spare. It is still fetched, because the photograph is addressed by it.
- **The bus and the two readiness verdicts share one row**, at badge size. The
  work area keeps a line of its own on the support wall: it is prose, and long
  enough that sharing a row would push the badges onto a second one anyway.
- **The bus is on every card, on both walls.** It is a fact about a unit now,
  so a group header can only ever speak for the case where a formation's units
  all ride the same one: it says the vehicle when they agree and says nothing
  when they do not, because a dash there would read as "no bus" about a fleet
  where every card names one. The work area stays off a formation's cards,
  where the header already says it once for all sixty.

- **A TV scoped to particular formations shows only boards it can still match.**
  A screen's picks name live fleets, so a board whose formation has been
  disbanded drops off that screen — it was pointed at a pit that no longer
  exists, and guessing a match would put the wrong pit on the wall. The board
  still shows in full on an unscoped screen and on the Actual menu.

### The fleet wall (Display Fleet) — shipped

- **The wall shows the Actual board of whichever shift is running**, one
  formation at a time. The static mock it replaced showed nothing real.
- **Nobody picks the date or the shift.** A TV in the yard has no operator, so
  the API answers from the clock, and from the master timeline: a shift takes
  the screen at `shift-start`, or its **first** stage, `ftw-ingest`, where no
  `shift-start` is configured —
  when its changeover _begins_, not when its board is finished. The people the
  wall is for are walking to the gate; they need their unit before the line-up
  is final. Before the morning gate the running shift is the night one that
  began **yesterday**, because a night board is filed under the date it
  started.
- **Between the changeover opening and `spare-validate`, the wall shows the
  standing PLAN instead of nothing** (owner, 2026-08-29), marked "Line-up
  sementara — belum digenerate" in the header. The cards were dimmed,
  desaturated and dashed until 2026-09-23, when the owner asked for the
  ordinary card: at six metres the faded version cost more legibility than
  the header badge was buying, and the badge says the same thing in words.
  The empty card is not framed in red here (`UnitCard`) — before the line-up
  is generated nobody has checked FTW or the tap, so an empty unit means its
  standing operator is off today. Its small **Kosong** seat chip does stay
  red, as on the board (owner, 2026-10-02): a quiet reminder that the seat is
  open, without the alarm of a red card. There is a real ten-minute gap twice a day, and it is the exact
  window in which arriving operators most want to know their unit; a blank
  screen there is the least useful thing the wall could do. The provisional
  state persisting past `spare-validate` is also the standing alarm that
  nobody generated the board.
- **The wall carries the shift's gates** (2026-11-13). The display payload
  carries `gates`, the running shift's timeline as "HH:MM" each: Ambil roster
  (`rosterIngest`), Awal shift (`shiftStart`), Batas unggah FTW
  (`ftwDeadline`), Batas finger pertama (`fingerIn`), Validasi spare
  (`board`, the `spare-validate` stage), Finger kedua (`secondFinger`) and Bus
  berangkat (`busDepart`), plus Ambil data finger (`fingerIngest`, the
  `finger-ingest` stage: when the first finger opens, owner 2026-11-30, for
  the Beranda's "Hari ini" card). It is the same object `/v1/me/shift` sends, in
  every state including the spare wall, all null when no shift is running and
  one null where the timeline has no active stage. The Pengawas Beranda draws
  its "Timeline shift" from it and words a provisional line-up "final after
  05:26" from `gates.board`, without needing a seat of their own or the
  `timeline` menu. `board` is the schedule, not a promise: a manual
  regenerate builds the board sooner, and a missed run leaves it provisional
  past that time. The labels are the app's; the API sends only times.
- **Every card says how to draw its unit, and what the phone's Papan shows
  of it** (owner, 2026-11-30): `typeName` (the unit's `unit_types` name) and
  `unitKind`, the type's kind (see _Master data_, "A unit type says how the
  phone draws it"); both empty/null on the spare wall's cards, which are
  people. `placedAt` is the ISO instant of the hand placement that stands, for
  `source: manual` only (the "Manual 05:41" badge, the same instant
  `/v1/me/shift` calls `seat.placedAt`). `ftwCategory` is **Universe's** sleep
  category for the filed FTW, never savera's own word, and `ftwSentAt` the
  "HH:MM" it was filed; both null with no filing, or when the wall shows no
  badges.
- **Every card names its unit class** (2026-11-13): `className`, from
  `unit_classes` (`REARDUMP100T`, `BIGDIGGER`), so the Beranda can list empty
  units per class. Empty on the spare wall, whose cards are people.
- **The provisional line-up takes its shift from the roster, not the plan.**
  `fleet_plan_slots` holds no shift: a unit may carry two standing operators,
  and which is today's is settled by each one's `roster_days` code for the
  date. A unit whose planned operator is off shows unmanned rather than
  showing the wrong name.
- **No deadline, no guess.** A missing gate, or a night gate that does not fall
  after the day gate, leaves the wall saying the timeline cannot decide —
  never a plausible default. The same refusal `fingerInDeadline` already makes.
- **The endpoint never fails on an empty answer.** "No board yet" and "the
  timeline cannot say" are readings the screen states out loud; an HTTP error
  would render as a blank TV and send someone looking for broken hardware.
- **Grouping is the formation**: digger first, then its haulers by code.
- **Units belonging to no fleet never reach a TV** (owner, 2026-08-29). The
  wall answers one question — how each formation is crewed — and a unit in no
  formation has nothing to contribute to it. They stay on the Actual board,
  which is where a supervisor sees and fills them.
- **The counts in the header are the formation's own, never the site's**
  (owner, 2026-08-29). Someone standing in front of the Pit 3 screen acts on
  Pit 3; a site-wide number there would be read as that fleet's and be wrong.
  They cover the whole formation even when it spans two pages, so the header
  does not recount itself every twelve seconds.
- **Idle units keep a full-size card, in red, in their own formation.** They
  are never summarised into a count or paged off the end; a unit standing idle
  is the only thing here that costs money by the hour.
- **The two readiness badges say "not yet" or "not at all", and the clock
  decides which** (owner, 2026-09-10). Before a gate closes a missing reading
  is grey and reads _Belum FTW_ / _Belum Absen_; after it closes the same
  missing reading is red and reads _Tidak FTW_ / _Tidak Absen_.
  - One empty reading, two things worth saying. At ten past four an operator
    with no FTW row has simply not got to it, and grey is a to-do list. At six
    the same empty row is somebody who never filed one and whose unit the board
    has already handed on — and a screen still saying "Belum" describes a wait
    that ended an hour ago. Before this the wall was grey at every hour and
    never turned red at all.
  - Only the empty case moves. A refusal, a late upload, an unreadable one and
    a tap that happened are facts about the morning whenever they are read, and
    they keep the colours they had — including a late tap, which stays green.
  - **The verdicts stay free of the clock.** `judge` answers what the readings
    say and never asks the time, so one morning always describes itself the
    same way and the audit table can depend on that. Whether a gate has _shut_
    is a different question, only a screen asks it, and it is answered beside
    the verdict rather than inside it.
  - The gates are anchored to **the shift's own date**, not today's. A night
    shift outlives the calendar day it began in, so comparing bare clock times
    would call a gate that shut at 17:22 still open at 01:00 and spend four
    hours telling a finished shift it had time left.
  - The wall says "absen"; the audit table says "tap". A deliberate split — one
    is read by people standing in the yard, the other afterwards by someone
    asking a different question.
- Breakdown units do not appear: the board excludes them by design, and the
  wall shows the board. Standby units appear like any other (2026-09-15).
- Readable by a paired `fleet` device or by a signed-in holder of
  `display-fleet`, the same `allowDevice` shape as the other kiosks. Polled
  once a minute — the board only moves when someone corrects it.

### Per-screen configuration — shipped

- **Each TV is pointed at its own formations** (`device_fleets`), picked from
  the real Fleet Settings list. Many TVs, one per pit, each showing the fleet
  it hangs beside — which is the reason the registry lets you add more than one.
- **No rows means every fleet**, the same "having rows" bargain
  `device_run_texts` strikes with the master texts. A screen nobody has scoped
  is a control-room screen, not a blank one, and that is also why the table
  carries no `active` flag: deleting the last pick and switching it off would
  otherwise be two ways to say one thing.
- **A signed-in person is never scoped.** They are previewing the wall, not
  standing in the pit it hangs in, so they see every formation.
- **A pick is refused on any screen that is not a fleet wall**, and on a fleet
  that no longer exists. Storing either would leave a setting that looks
  configured and does nothing.
- `cascade` both ways: a device's picks die with the device, and a fleet
  disbanded in Fleet Settings leaves the TVs that showed it rather than
  blocking its own deletion with an error about a television.
- **Rotation dwell is per screen** (`devices.rotate_seconds`, default 30,
  bounded 3–600). A TV showing one fleet has nothing to rotate to and a long
  dwell costs it nothing; a control-room screen carrying every formation needs
  to move along. `?interval=` still overrides, so a preview can be hurried
  without touching what the TV in the yard is set to.
- `GET /v1/fleets` and its selection list `GET /v1/fleets/options` (#196) are
  readable from `display-fleet` as well as `fleet-setting`, because that is
  where a wall is pointed at its formations. Only these reads: creating,
  editing and disbanding a fleet stay `fleet-setting` alone.
- `lib/display-data.ts` — the last of the display sample data, four invented
  fleets whose selection was discarded on submit — is gone.

### Re-arming a muster after a schedule change — shipped

- **The rule (owner, 2026-09-23): a stage's time may be changed, but only
  before that time arrives.** Moving a gate the muster has already passed
  rewrites what everyone was judged against, and the people it judged have
  already tapped. The Timeline menu now refuses such an edit
  (`modules/roster/timeline-edit.ts`, `editRefused`).
- **"Already passed" is about the running muster, not the clock.** An admin
  preparing tomorrow's 05:00 stage at 20:00 is doing ordinary work, and a rule
  reading "05:00 has gone by today" would refuse them; a night stage keeps its
  muster across midnight for the same reason, in the other direction. The
  boundary is the `shift-start` gate the walls already turn over on. Renaming
  a passed stage, giving it a sound, or moving when that sound plays, is still
  allowed. Refused are a change
  that moves _when it fires_ or _what it governs_ (time, active, action,
  shift) and **deleting** it (2026-10-02): turning today's passed `finger-in`
  into `other`, or deleting it, stops the board and every slip for the shift
  as surely as moving it. Only a value that actually differs counts, since the
  Timeline menu sends the whole row back on every save. Before this, renaming
  a passed stage from the menu was refused too.
- **What actually got stuck, before this.** The markers take effect the moment
  they are saved, because the walls and the verdicts read the timeline live.
  Two things do not: **tap collection** (armed at `shift-start`) and **holding
  the booths open** (armed at `finger-ingest`). Both end at bus departure _as
  it read when they were armed_, so moving bus departure mid-muster left the
  booths closing at the old hour and the taps after it unheard, with nothing on
  any screen saying so.
- **Reset re-arms those two windows** (`POST /v1/timeline/reset/:shift`,
  manage access, a button per shift on the Timeline menu). Each window's end is
  now read every pass rather than captured, so it can move under a running
  window; a window that already closed is re-opened when the new bus time is
  still ahead. The response says when the windows now run until, and the toast
  repeats it.
- **It re-runs no stage hook, deliberately.** Re-firing `spare-validate` would
  rebuild the allocation board — discarding hand placements and reseating units
  already printed on slips, the one thing an admin must never do out of turn
  (owner, 2026-09-15). Re-arming is about the windows, not about the past.

### The timeline's sounds — shipped

- **A timeline stage may name a sound** (`timeline_stages.sound_id` → `sounds`,
  nullable, owner 2026-09-23), chosen in the Timeline menu from the Sound
  master. Optional, and most stages stay silent. `set null` on delete: removing
  a sound from the master silences the stages that used it rather than being
  refused by them.
- **Each stage chooses when its sound plays** (owner, 2026-10-10): whole
  minutes from five before to five after the stage, 0 on the minute
  (`timeline_stages.sound_offset_minutes`, `SOUND_OFFSET_MIN`..`MAX`, checked
  by the database too). The default is two minutes before — what every stage
  played at until it could be chosen, so existing stages did not move. A
  deadline at 05:21 at −5 sounds at 05:16; a bus bell at 05:30 at 0 sounds at
  05:30. The Timeline menu sets it with a `[−] n [+] menit` stepper that
  cannot be typed into, shown once a sound is chosen, with the clock time it
  lands on beside it. Like the sound itself, it may be changed on a stage the
  running muster has passed: it judges nobody.
- **The screens play it; the server decides when.** The API has no speakers, so
  playback is the kiosk's. But a wall must not work the moment out for itself:
  kiosk clocks drift over the weeks they run, and a screen loading at 05:18:59
  would either miss the cue or repeat it. So `GET /v1/display/:kind` — the poll
  every display already makes, which also stamps the heartbeat — carries the
  **next** cue: `{ id, soundId, stageName, playAt }`, where `id` is stage ×
  date. The browser schedules against `playAt - servedAt` less the time the
  response has been in hand, so the sound lands on the second at any clock
  offset, and plays a given `id` once for the life of the page. The rule is
  pure and tested without a database (`modules/muster/sound-cue.ts`).
- **A cue whose own instant has passed is never played**, and one more than
  fifteen minutes out is not carried yet — the screen will be told again,
  several times, before it matters. "Passed" is about the sound, not the
  stage: a sound set after its stage still plays once the stage is behind.
  Yesterday's, today's and tomorrow's occurrence are all considered, so an
  offset carries across midnight both ways (23:58 +5 sounds at 00:03).
- **Which screen sounds is a per-device switch** (`devices.sound`, default
  off). Sound belongs to the room rather than the wall: four screens in one
  muster room would play the same warning four times, a beat apart. Every kind
  of screen may be switched on — the timeline's stages are the muster's, not
  one wall's — including the built-in fleet walls, which are fixed in what they
  show but not in how they sound.
- **A paired television may fetch the bytes it was cued to play**: the sound
  file route is the one sound route a device session reaches; every other stays
  staff-only. The kiosk fetches it as a blob with its own session, the
  convention this app already uses for binary.
- **Browser autoplay is the one real obstacle.** A browser refuses audio until
  somebody has interacted with the page, and a kiosk that rebooted overnight
  has nobody to interact with it. When a play is refused the screen shows an
  "Aktifkan suara" button — one click takes the permission for as long as the
  page stays open — rather than going quietly silent. Players should also run
  Chrome with `--autoplay-policy=no-user-gesture-required`.

### A fleet wall is a slideshow or a monitor — shipped

- **Each fleet TV declares how it spends its screen** (`devices.layout`,
  default `slideshow`). A `slideshow` is the original wall: one formation fills
  the glass. A monitor shows several at once, in one of two sizes (owner,
  2026-09-22), with the page size in `FLEETS_PER_PAGE`:
  - **`monitor-2`** — two formations side by side, each the full height. This
    is what the unsized `monitor` became on 2026-09-04, when four in a 2×2
    proved too short for portrait cards on the 1920×1080 canvas; migration
    0049 renamed the stored value in place, so those walls kept their look.
    Each half lays its twelve cells 4×3.
  - **`monitor-4`** — four in a 2×2, back as a choice for control rooms read
    close up. Each quarter (~950×480) lays its cells 6×2, the slideshow's own
    shape, so the cards stay portrait at about half a `monitor-2` card; its
    heading is tightened to give the height back. The Display menu says so
    beside the option.
  - **Neither panel is laid out for a 21-unit formation yet** (2026-12-06).
    A panel shows one formation whole, so past twelve cards it widens its grid
    — to 7 columns on a `monitor-2` half and 11 on a `monitor-4` quarter. Until
    the panels are reworked, large formations go on a `slideshow` wall.
- The bullets below were written when the monitor held four; where they say
  "four" or "quadrant", read "a page" and "panel".
- **Default `slideshow`, because that is what every wall already registered
  is.** A default that quietly re-laid out the screens hanging in the yard
  would be a migration nobody asked for.
- **Four is a page size, not a ceiling** (owner, 2026-08-31). Neither layout
  caps how many formations a screen may be given; a monitor holding more than
  four rotates a page of four at a time, exactly as a slideshow rotates one
  fleet at a time, and at the same `rotateSeconds`. A screen given nine shows
  three pages of four, four, and one.
- **Four per page, because the grid it implies is 2×2.** On the 1920×1080
  canvas the walls run at, that is ~950×480 a quadrant, which still carries a
  unit code and a full name at a size worth mounting a television for. Six
  would fit geometrically and be unreadable in the yard.
- **A monitor's grid does not reshape itself on the last page.** Nine
  formations end on a page of one, and stretching that one across the wall
  would resize every card as the page came round — on a wall that turns every
  thirty seconds, a card that changes size reads as a different card. Only a
  monitor that never turns fits its grid to what it holds.
- **A monitor drops the summary tiles** (owner, 2026-08-31). Unit Aktif /
  Teralokasi / Tanpa Operator / Spare describe _the_ formation on screen, which
  is a sentence a slideshow can say and a monitor cannot — its screen is about
  four. Each quadrant carries its own counts in its own header instead, and the
  height the tiles were taking goes back to the cards.
- **Pick order is now stored** (`device_fleets.sort_order`) and is the screen's
  order: the rotation sequence on a slideshow, the page and the quadrant on a
  monitor. Alphabetical-by-digger was adequate while a wall showed one fleet at
  a time, but on a monitor it decides which pit lands top-left — and that is a
  choice the control room makes, not the alphabet.
- **A quadrant is always two rows of cards; the columns follow the formation.**
  Card _height_ therefore stays fixed across all four quadrants — a five-unit
  fleet gets wider cards instead of leaving half its quadrant empty, and a
  fourteen-unit fleet narrows instead of spilling. Because the grid holds
  `2 × ceil(n/2) ≥ n`, nothing is ever cut, and the wall keeps its promise that
  an idle unit is never summarised away.
- **Each quadrant names its formation the way the yard does**: `Fleet <digger>`
  with the work location beside it, then the bus and the digger as badges and its
  own counts (`n unit · n siap · n kosong · n spare`). A quadrant whose
  formation has an empty seat outlines itself red, so a missing operator is
  visible before a single card is read.
- **A monitor turns by flipping its panels, not by sliding them** (owner,
  2026-08-31). Four panels sliding together reads as the whole screen jumping;
  four panels flipping in place reads as each quadrant changing its own
  contents. One turn is a three-phase machine — hold, close, swap, open — with
  a 70 ms stagger between quadrants, and the animation's durations live in the
  page rather than only in CSS because the scheduler has to know when a panel
  has finished closing before it swaps what is inside it. Under
  `prefers-reduced-motion` the pages still turn; only the flip is dropped.
- **Blank quadrants on the last page are rendered, not collapsed.** Nine
  formations end on a page of one, and dropping the three blanks would move
  every formation between turns — a crew who knows theirs appears bottom-right
  would have to rescan the wall every time it came round.
- **Each layout heads itself with what its screen is about** (owner,
  2026-08-31). A slideshow is about one formation, so it reads
  `Fleet <digger>` over the work location and the bus. A monitor is about four, so
  no formation can name it — it takes the screen's own registered name
  (`devices.name`, now delivered with the board) over
  `Halaman 1/3 | fleet 1–4 dari 9`. Both keep the shift badge — the wall turns
  from day to night by itself, so only the header can say which one is up — and
  the provisional warning, which is an alarm rather than a label. The
  "digenerate HH:MM" line and the name badge on the right are gone: a monitor
  already carries its name in the heading, and on a slideshow the badge
  answered a question the formation title had answered. The other kiosks keep
  their name badge; they have no name in their heading.
- **A monitor shows page dots, a slideshow shows the progress bar.** From a
  distance the dots are what tell a crew their fleet is coming round shortly;
  without them the wall reads as four formations changing on their own. The
  segmented story bar stays on the slideshow, where one segment is one subject.

### A fleet wall chooses its card layout — shipped

- **Each fleet screen picks how a unit's card is drawn** (`devices.card_layout`,
  owner 2026-09-22), on the Display menu beside the slideshow/monitor choice.
  Two layouts, taken from the owner's reference study (its variants 01 and 05),
  in the project's own colour tokens rather than the study's palette:
  - **Overlay** (`overlay`, the default): the photograph fills the
    card and everything is read in one block over its lower edge — unit code
    in cyan, the seat badge, the name, the area on support, then the bus, FTW
    and tap badges — under one fade into the wall's surface (`--overlay-fill`).
    The top of the face is left clear; before this, the unit code and badge
    sat on a second scrim at the top of the photo.
  - **Identity** (`identity`): the photograph on top, never covered, a
    cyan rule (`--color-primary-bright`), then the same facts on the card
    surface beneath it. The photo gives up height to the facts, so a support
    card's extra area line never pushes the badges off.
- **Only the look changes, never what is said.** Both layouts render the same
  details component, so the seat colours, the FTW and tap wording, the red
  empty seat and the dashed provisional card are identical under either.
- **Both are portrait**, so the walls' 3:4 cells hold either one and a card
  stays one size on every turn. The study's "dispatch compact" variant (07)
  was left out for that reason: it is a short landscape card, and fitting it
  would have meant reshaping the grid and shrinking the faces.
- **The FTW and tap badges are icon chips** (owner, 2026-09-22), as in the
  study: an icon and a short word instead of a sentence. FTW reads "FTW"
  with ✓ passed (green), ⌛ not yet filed (grey), ⊘ never filed once the gate
  shut (red), ✕ refused (red), ⏱ late (amber), ? unreadable (amber); the tap
  reads 🕐 and the time (green), or 🕐 `--:--` grey while still owed and red
  once the gate shut. Colours and gate rules are unchanged; the full wording
  ("Tidak lolos FTW", "Belum Absen"…) is the icon's accessible name.
- **On a Monitor 4 card the unit code has its row to itself** (owner,
  2026-09-22, after the first Monitor 4 cut "DT4012" to "DT4…"). The seat
  badge rides the photo's top-right corner instead, so it costs no row; an
  empty seat drops the "Belum ada operator" line, which the red badge and the
  empty-seat mark already say; the chips are packed tighter; and the identity
  photo is framed lower (`object-position` 30%) so a short box shows the face
  rather than the forehead. Slideshow and Monitor 2 cards are unchanged —
  badge top-right beside the code — which the owner confirmed as right.
- **Editable on the built-in Support and Spare walls,** which are otherwise
  fixed in all but their dwell: they are fixed in what they show, not in how
  a card looks.
- **A partial PATCH never resets it.** The field is a plain union of literals
  rather than `t.UnionEnum`, which fills an omitted optional field with its
  first member — a rename would otherwise put an identity-first wall back on
  the overlay.

### A fleet wall shows formations or picked units — shipped

- **A fleet screen is about formations or about units** (`devices.subject`,
  `fleet | unit`, owner 2026-11-05). "Tampilkan: Per fleet / Per unit" on the
  Display Fleet form. `fleet` is every screen made before this and the
  default. `unit` shows units the admin picks one by one (`device_units`, pick
  order = card order) from any formation and from support.
- **Only units in Fleet Setting may be picked**: active, and in a formation
  (leader or member) or `fleet_support`. The picker reads
  `GET /v1/devices/fleet-units`; the API refuses any other unit
  (`unit_not_in_fleet_setting`) and a unit wall with none (`units_required`).
- **One group, named after the screen.** The picked units stand together under
  the device's name, paginated 12 a slide, or 18 with three rows: `6x3` is open
  to unit walls as well as the built-in ones. Each card shows the unit's work
  area, as on the Support wall, because a unit wall mixes pits. The header's
  area and bus show only when every unit shares them.
- **Always a slideshow** (`unit_wall_slideshow_only`): a monitor lays several
  groups side by side and a unit wall has one. The layout select is hidden.
- **An extra view, not a fourth group.** An operator on a unit wall still
  appears on their formation's (or Support's) wall; "every rostered operator on
  exactly one wall" counts formation, Support and Spare only.
- **A unit that leaves Fleet Setting drops off the wall silently** (inactive,
  removed from its formation, support flag cleared). The pick is kept, so the
  form can mark it "Tidak lagi di Setting Fleet — dibuang saat disimpan" and
  saving drops it. A deleted unit's pick goes with it (cascade).
- **Switching what a wall is about starts its picks over:** fleet picks are
  cleared on the way to `unit` and unit picks on the way back. A request
  cannot carry both (`subject_mismatch`). The built-in Support and Spare walls
  stay locked to their own group (`device_locked`).

### Formerly deferred: the Actual-tab engine — shipped

Both items once listed here have shipped: the engine is _The allocation
engine_ and the screen is _The Actual tab_. The rule they shipped with differs
from the one first sketched here — spares are ordered unattached-first, then by
SIMPER class, then by tap (_Spares are offered in two tiers_, _Spares are
ranked by SIMPER class_), and vacancies by _Allocation priority_ — so read
those sections, not this one.

## Notifications

### What the application tells the people who run it — shipped

- **A board that fails to generate says so where the muster can see it**
  (owner, 2026-09-10). It always said so in the log, but the log is read by
  whoever has the server, which is not who runs the muster. In practice a
  failed board was discovered by noticing the wall had not changed — by which
  time the bus has gone. `spare-validate` now writes what it crewed on success
  and why it could not on failure.
- **A failure names a reason from a closed list, never the thrown error's own
  text.** That text routinely carries a connection string, and a notification
  persists and is read again later by anyone with the menu. What it costs is
  detail; what it buys is that the detail cannot leak somewhere it should not.
  The full error stays in the log beside it, where reading it already requires
  access to the server. Four reasons: no shift on the stage, no `finger-in`
  stage, no `ftw-deadline` stage, and everything else — which says where to
  look rather than what happened.
- **Everything past `buildBoard` is wrapped.** A throw there used to reach the
  tick loop as an unhandled rejection: logged by the runtime, mentioned to
  nobody, on the one stage whose silence is hardest to notice.
- **Rows store a kind and its facts, not a sentence.** Wording is the client's,
  in the language that client is set to — writing English copy into the API to
  satisfy a language toggle puts presentation in the wrong layer — and "5 menit
  lalu" is computed from the timestamp, because a stored one is a lie by the
  time the second person reads it.
- **One shared row, per-person read marks.** A board that failed is one event,
  not one message each; only having seen it belongs to an individual. A read
  mark's presence is its whole meaning — there is no `read: false` to store,
  because not having looked at something is the absence of an event.
- **Behind a menu grant: superadmin and manpower**, and the topbar bell is
  behind the same one. A bell that is permanently empty because the reader may
  not see anything reads as "nothing is happening", which is the wrong thing to
  imply.
- **Ninety days, swept on write.** Two rows a day, so this is not about volume:
  it is about a page that would otherwise bury this week's under years of
  routine success. Writes are rare and the sweep is one indexed delete, so a
  stage that existed only to run it would be more machinery than the problem.
- Not a queue. No delivery, no retry, no per-recipient state, because the only
  reader is a page somebody opens. Notifications that must _reach_ somebody who
  is not looking would be a different table.

### Deferred

- **A failed source pull does not notify yet**, and is the most wanted next
  candidate. One broken morning would write eighty-odd identical rows, so it
  needs repeat-collapsing first — one row with a count rather than a bell
  showing the same sentence seventeen times.
- **A board generated with units left uncrewed** is announced only as a count
  in the success notification. Naming the units would be actionable; it is also
  a longer message than a bell can hold.

## Scan ID Card — shipped

A card held up to a phone at the gate answers who this is and what the muster
gave them on their shift (owner, 2026-09-20). The **QR code** carries the NIK; the screen
shows photograph, name, NIK, department, position, **Simper Code**, the
**SIMPER card** (its number, its type by name, its expiry), roster, shift,
unit, area, bus and check-in time. Anything the records do not hold reads "-".

- **Its own menu**, `scan-id`, beside Attendance — read while asking about a
  person, not about a machine. Granted to **manpower** and **manajer**;
  superadmin holds every slug by reconciliation.
- **Scoped like every other read of the register** (owner, 2026-09-20). A
  `dept` role — manajer — resolves its own department and nobody else, and a
  card it may not see is the same 404 as a NIK nobody holds: which of the two
  it is, is not a screen's business. **Devices never reach it**: a kiosk that
  resolved any NIK would be a way to walk the register.
- **Read-only.** Scanning records nothing; it is looking, not an event.
- **The SIMPER card is read as the Profil screen reads it** (owner,
  2026-11-14): `simperNo`, `simperTypeName` — the type's name, not its code —
  and `simperExp`, one expiry for every code on the card; an empty number is
  null rather than "".
- **What the card draws and the days ahead** (owner, 2026-11-30):
  `unitClassName`, `unitTypeName` and `unitKind` for the unit the card names
  (null for `SPARE` and for nobody), and `upcomingRoster`: the three days
  after today as `{ date, code }`, the roster's own codes as `roster` has them.
  A day the roster does not state is left out, so a person on leave with no
  published roster reads an empty array; the app words "Besok" or "Ganti
  shift", the API never invents a day.
- **The photograph is a ready path** (owner, 2026-11-14): the card carries
  `photoUrl`, `/v1/id-card/:nik/photo?v=<file>`, so a client never assembles
  one from the stored file name, and a replaced photo is a new URL. The photo
  route is in the mobile client's spec as an `image/*` body; the app fetches
  it with the same bearer token as every other call.
- **The NIK is read by what the payload calls it** (owner, 2026-09-21): a
  JSON `nik`, then a link's `nik=` parameter, then the digits themselves —
  bare, or the last segment of a path — with leading zeros and printed
  prefixes stripped, the recipe every other source is matched by. Order
  matters: reading digits out of a whole link would fold a version or a port
  into the number and resolve to somebody else. A reading with no number in it
  is discarded before anybody is asked.
- **QR only.** Each extra symbology is another pass over every frame, and a
  screen that also read the 1D barcode on a parcel label would answer
  confidently about the wrong thing.
- **The card is about the person's own shift** (owner, 2026-11-30), read
  exactly as their own Home (`/me/shift`) reads it, through one helper
  (`personShift`): the running shift if they are rostered to it, else the
  next one if they are rostered to that, else the running one. `shift`,
  `roster`, unit, area, bus and check-in all answer for that shift, and
  `upcomingRoster` counts from its date. The site's running shift alone read
  a night operator scanned in the afternoon as SPARE on the day board, while
  their Home said N and their planned unit.
- **Unit, area and bus** come from `seatOf` — the board if it has decided, the
  standing plan while it has not — and a rostered operator the board could
  have used but did not reads _SPARE_ with the pool's buses and where they
  wait, exactly as the slip prints it. Somebody allocation is not about holds
  nothing rather than SPARE, and so does somebody **not rostered to the
  shift** (`OFF`, `TRV`, `CR`, leave): neither SPARE nor their standing unit
  (owner, 2026-11-30), because the board never takes them. A seat the board
  itself gave them — a hand placement for a call-in — still stands, as on
  their Home: the board's word outranks the roster.
- **`unitSource`** (owner, 2026-11-30) says whose word the unit is: `board`
  (decided, SPARE included once the shift's board exists), `manual` (placed by
  hand on the board) or `plan` (no board yet, not final). Null exactly when
  `unit` is. The app words `plan` "Rencana, belum final", as Home does.
- **`unitReason`** (owner, 2026-12-01) says why the card names no unit:
  `off` (not working on the shift), `employee-not-active` (status standby or
  nonaktif) or `position-not-allocated` (a position allocation is not
  about), checked in that order, the same order and words as Home's
  `reason`. Set exactly when `unit` is null and a shift is running. Before
  it, a standby Operator DT and a clerk read the same blank card.
- **Check-in** is the first IN tap of that shift, read from the live taps, so
  it is right during the muster rather than a minute and a half late.
- **`status`** (2026-12-02, asked by mobile) is the employee's status on the
  register — `aktif`, `standby` or `nonaktif` — whatever the shift says.
  `unitReason` is about the shift and checks an off day first, so somebody
  no longer working who is OFF today read `off` and "back on Thursday";
  only `status` can say they no longer work here. Clients treat a value they
  do not know as not `aktif`, the register's own rule.
- **The list for scanning offline** (2026-12-02, asked by mobile). The pit has no signal for a
  whole shift, so the Pengawas's phone keeps every card it may open and reads
  them there. `GET /v1/id-card/` returns `{ generatedAt, cards }`: each card
  exactly what `GET /v1/id-card/:nik` answers, for everybody that route would
  open — the same menu, the same scope, people off, on leave, standby or
  `nonaktif` included — in NIK order. Both routes are one assembly
  (`modules/ticket/cards.ts`), so the list cannot say of anybody what the scan would not,
  and it reads seats, taps and the board once per shift rather than once per
  person: the whole register (2,759 people) in about 150 ms, 1.5 MB of JSON
  and about 110 KB gzipped. A weak `ETag` hashes the cards alone, never
  `generatedAt`; `If-None-Match` with it answers 304 with no body. Every
  request still assembles the list, because the cards turn with the shift as
  well as with the data. Gzipped when `Accept-Encoding` allows it;
  `Cache-Control: private, no-cache`. No thumbnails and no `?since=` delta:
  the photos are already small (600 px JPEG, 41 KB on average, 35 MB for all
  of them) and the phone shrinks them itself.
- **Decoding** is the browser's own `BarcodeDetector` where it exists (Chrome
  on Android) and a WebAssembly polyfill loaded on demand where it does not
  (Safari). Nothing is fetched until the camera is started.
- **The camera needs a secure origin**, which this installation does not have
  until the tunnel lands — see `docs/deploy.md`. The screen says so and the
  manual NIK field carries it meanwhile; that field is also what a scuffed
  card, a desk without a camera, and a QR reader that types the number use.

## Reports (Laporan) — shipped

- **A menu of its own** (owner, 2026-09-24), slug `report`, label _Laporan_.
  Granted `view` to `manpower`, `manajer` and `admin` (seeded through
  `NEW_SLUG_GRANTS`, so existing installs gain it on the next `db:seed`);
  `superadmin` has it by reconciliation. Read-only: nothing on it writes.
- **Six reports: five for one date × shift each, one for today as a whole**,
  their columns and titles taken word for word from the site's template
  workbooks (kept out of the repo: their sample rows carry real names and
  NIKs; the latest sits locally at `apps/web/docs/templates/`), held once in
  `@universe/contracts` (`REPORT_COLUMNS`) so the screen and the workbook cannot
  drift:
  - **Equipment No Operator**: every seat on the generated board nobody was put
    on. Fleet is the board's own formation copy; location the formation's work
    area, falling back to the unit's.
  - **Operator No Equipment**: every rostered operator the board placed
    nowhere, **ready or not** (owner, 2026-09-24): audit decisions `no-seat` and
    `not-ready`. MATRIX SIMPER lists the codes they hold.
  - **Operator No FTW**: rostered, **tapped in — on time or late — and FTW
    not passed** for the unit that applied to them (owner, 2026-10-09: the
    report lists who came and could not work; someone with no IN tap is
    Operator No Finger's). A unit with `ftw = false` puts nobody here; a late
    upload still counts as not passed. STATUS SAVERA is savera's category
    as savera spelled it; **no reading, or savera's own "Belum mengisi FTW",
    reads _Belum FTW_** (owner, 2026-09-24); a late upload reads _Terlambat FTW
    (HH:MM)_. Each row on the wire also carries **`ftwDecision`**, savera's
    decision as sent (`FTW Aman`, `FTW Perlu Tindak Lanjut`,
    `Belum Mengisi FTW`, …), null with no reading (2026-12-05, for the mobile
    app): the category alone left a "Dapat Bekerja" row on this report with
    no visible reason. It is data, not a column: the screen and the workbook
    do not print it.
  - **Operator No Finger**: no tap reads _No Finger_, **a late tap reads its
    time** (owner, 2026-09-24).
  - **Final Validation**: every rostered operator and the seat they ended on.
    Someone placed nowhere reads **SPARE** and nothing else: printing their
    standing formation beside it would say they worked there.
    **Whoever never tapped and holds no seat is left out** (owner,
    2026-10-11): they did not take part, and Operator No Finger lists them.
    A late tap stays, and so does somebody placed on a unit by hand without
    a tap, so the sheet agrees with the board. **On the phone** it can be
    **narrowed to one position**, by name (`?position=` on
    `GET /v1/reports/{kind}`); the choices are the positions the sheet holds,
    read before narrowing. The web and the workbook narrow by the **Posisi**
    pill instead, on all five reports about people, several positions at once
    and by the register's id (see #219 below).
  - **Induction Operators** (owner, 2026-10-30): everyone on standby for
    today's induction, the first day back from leave (`modules/allocation/induction-hold.ts`).
    The rule is the employee register's _Standby · Induksi_ badge (an open
    hold, on someone still `standby`), narrowed to holds for today. An
    admin who set them back to `aktif` drops off the list. The badge also
    shows a hold left open from yesterday until the first hold run of the
    new day releases it; the report does not, because it is not today's. **Today only, and for the whole day**
    (`REPORT_TODAY_ONLY`): the screen shows today's date fixed and no shift
    toggle, the API reads today by its own clock, and asking for another
    day is a 422 (`today_only`) rather than today under the wrong heading.
    A hold is released the next day, so no other day can be read from it
    honestly. **ROSTER always reads _IN_**, as the template prints it,
    whatever `D`/`N` the roster had them on. **JAM TIDUR** is today's FTW
    sleep category, the template's own words (_Dapat Bekerja_,
    _Istirahat Minimal 1 Jam_…); no reading, or savera's "Belum mengisi
    FTW", reads _Belum FTW_. **KETERANGAN** is left blank for a hand on
    the printed sheet. The holds are written just before each board
    (05:26 / 17:26) and after each roster pull, so the list is complete
    from the morning board on; the sheet is pulled between about 06:00 and
    10:00.
- **The per-shift reports are built on the board's audit lines**
  (`modules/allocation/board-audit.ts`), the same lines the Actual tab's audit table shows, extracted from that route so a sheet and the
  screen cannot name a different outcome for one operator. The readiness
  columns are therefore read as they stand now, not as the engine saw them.
- **A board that was never generated is said, not shown as empty.** The three
  reports that read the board (`REPORT_NEEDS_BOARD`) show _Papan belum dibuat_;
  the FTW and finger reports stand on readiness alone and render either way,
  and Induction Operators reads the register, not the board.
  A shift with no deadline on the timeline is a 422, as on the audit table.
  A per-shift report asked without its date or shift is a 422
  (`missing_date`, `missing_shift`); a missing shift was once read as the
  day's.
- **Department scope is the server's.** An `all` role picks any department or
  the whole site; a `dept` role (admin, manajer) reads its own, and asking for
  another is a 403 rather than a silent swap; a `self` role reads nothing. Person
  reports narrow by the operator's department, Equipment No Operator by the
  unit's, and a unit with no department appears only site-wide. The department
  list comes from `GET /v1/reports/departments`, scoped the same way, because
  manajer holds no grant on the master catalogue. Admin has held `view` on five
  catalogues since 2026-12-11 (see "Admin and the master catalogues"), but the
  report screen keeps using its own scoped list.
- **The workbook is the template rebuilt in code** (owner, 2026-09-24), not the
  template files filled in: title across row 1, Date/Shift in B3:C4, header on
  row 6 in white on `#4E73DF`, rows from 7, header frozen, NIK written as text.
  One addition: **Department** on row 5, since a sheet narrowed to one
  department that did not say so reads as the whole site. The shift reads
  **Siang / Malam**, the app's own words, not the templates' _Pagi_ (owner,
  2026-09-24). Induction Operators leaves the Shift row empty and its file
  carries no shift (`induction-operators-YYYY-MM-DD.xlsx`).
- **Rows read by name** in the person reports — a printed list is searched for
  a person — and board-order (formation, support, no fleet; unit code within)
  in Equipment No Operator.

## #216 Laporan: a page per report, server paging, Tanggal and Shift

The first ticket of spec #214, which moves Laporan to the list and filter
standards (ADR-0012, ADR-0013). Search, Departemen and Posisi follow in their
own tickets. **The phone is unchanged**: `GET /v1/reports/{kind}` answers
exactly as the section above describes.

- **A page per report.** Each report is at `/report/<kind>`: its name is the
  page's title, its description the line under it, and the topbar reads
  _Laporan › <report>_. `/report` has no page of its own: the menu opens
  Equipment No Operator, the first report. **Ganti laporan**, beside the title,
  lists the six with their descriptions, the one on screen ticked, each a link
  (owner, 2026-12-16, on review: the first build's grid of cards followed by a
  row of tabs was two ways to do one thing). An unknown kind is the ordinary
  not-found page. The `report` grant guards every one, and the sidebar keeps
  _Laporan_ lit.
- **The panel is Attendance's shape**: the search, _Tambah filter_ and Export,
  the pills, the table. The note on how the readiness columns are read sits in
  the footer under the row count, on the reports about people.
- **Paged by the server** at 5/10/25 rows (default 10), from
  `GET /v1/reports/{kind}/list`. NO keeps counting across pages, a page past
  the last clamps to it, and the first page arrives with the HTML. The URL holds
  Tanggal, Shift, page and page size; a default is not written, a malformed
  value is the default, and a filter change returns to page 1. Which rows each
  report holds, and their order, are as before.
- **Tanggal and Shift are always applied, one value each.** Tanggal is one day:
  _Hari ini_ (the default), _Kemarin_ or a day from the calendar, future ones
  included. Shift is _Siang_ or _Malam_ and opens on the **desk shift** (day
  before noon, night from noon, by the site's clock), written as `now`, so a
  saved link opens on the current desk shift. Their × returns the default.
  Both are resolved by the API, which echoes what it resolved, and the pills
  say it: _Hari ini_ and _Kemarin_ name the day the rows are for
  (_Hari ini · 16 Des 2026_), _Sekarang_ names its shift. A date in year 0000
  is malformed, like 30 February.
- **Induction Operators** shows Tanggal locked to _Hari ini_ and no Shift. Its
  address carries neither; one that does (old or hand-edited) opens today's
  sheet and drops them, never a 422 on the web.
- **Picking another report keeps the day.** It carries Tanggal and Shift (neither to Induction
  Operators) and the page size, and opens on page 1. Back leaves the report
  rather than stepping through filter changes.
- **States.** An empty sheet keeps its own message; _Papan belum dibuat_ and
  the no-deadline refusal are as before.
- **The workbook** is asked with the screen's query, holds every row of the
  report and is named from the resolved date and shift. The toast counts the
  rows.
- **The web's old toolbar is gone.** Departemen and Posisi are filter pills
  instead (see #218 and #219 below).

## #217 Laporan: search

- **A search box first in the row, on every report.** It matches anywhere in
  the text, case aside: name and NIK on Operator No Equipment, Operator No FTW,
  Operator No Finger and Induction Operators; the unit code on Equipment No
  Operator; name, NIK and unit on Final Validation. It is `q`, in the screen's
  address and on `GET /v1/reports/{kind}/list` and its export. A change returns
  to page 1. The phone's route does not take it.
- **Picking another report carries the search** between the five reports about people, and drops
  it moving to or from Equipment No Operator, so a name is never searched as a
  unit code or the reverse.
- **No match is not an empty sheet.** A sheet emptied by the search or a filter
  says _Tidak ada hasil_ and offers **Hapus semua**, which clears the search
  and every filter and returns Tanggal and Shift to their defaults. Tanggal and
  Shift say which sheet is read, so a sheet empty under them alone keeps its
  own message. _Papan belum dibuat_ comes before either.
- **The workbook follows the search.** It holds only the matching rows and
  names the search on row 5 beside the department
  (`Semua · Pencarian: "ali"`), so a printed sheet says why it is short. The
  header stays on row 6.

## #218 Laporan: the Departemen pill and its scope

Departemen is back on the web's report pages, as the standard choice filter.
**The phone is unchanged**: `GET /v1/reports/{kind}` still takes one
`?department=<id>`.

- **Any of / none of, several departments**, on all six reports:
  `department=in.<id>,…` or `notin.<id>,…` on the page, the list and the
  export. The choices are `GET /v1/reports/departments`, named with their
  company. Reports about people narrow by the operator's department, Equipment
  No Operator by the unit's; a unit with no department appears only when no
  Departemen filter is applied, so "none of" leaves it out too. Picking another
  report carries Departemen to every report. Anything malformed (a bare id included) is no
  filter.
- **A department-scoped role does not see the pill**; the server applies their
  own department. A `department` naming any other department, under `in` or
  `notin`, is a **403** ("Akses ditolak" on the panel), never an empty sheet,
  and so is `notin` their own, which asks for every other one. A `self` role
  reads nothing, as before.
- **This is a deliberate exception** to the other lists, which keep the filter
  inside the scope and answer with what is left: an empty report under the right
  heading reads as "nobody", which is the wrong answer here (ADR-0013,
  amendment of 2026-12-16).
- **An id that names no department is a 422** (`department_not_found`), as on
  the phone's route. A scoped role gets the 403 instead, and learns nothing
  about whether the id exists.
- **Row 5 of the workbook** names one department, several joined by commas (by
  name), _Semua departemen kecuali …_ for "none of", or _Semua_ for the whole
  site. Where a site-wide role **chose** the departments on the web, a name two
  companies share carries its company code (`MINING OPERATION (UDU)`). A
  department-scoped role's row 5 is its own department's **bare name**, with
  no code, whether or not the address names it.

## #219 Laporan: the Posisi pill

Part of spec #214. **The phone is unchanged**: `GET /v1/reports/{kind}` keeps
its name-based `?position=` and its list of position names.

- **Posisi** is a choice pill on the five reports about people, _any of_ or
  _none of_, several at once. Equipment No Operator has none: a unit has no
  position.
- **By the register's position id** (`position=in.<id>,…` / `notin.<id>,…`), not
  by name: a name may hold a comma, and two departments may each have a
  position of one name. **A name more than one position of the register carries
  (case aside) is shown with its department**, _HELPER (PLANT)_, in the
  choices, the pill and row 5 (with the company code where two companies share
  the department: _HELPER (MINING OPERATION (UDU))_). The POSITION column
  prints the bare name, beside the DEPARTMENT column.
- **Its choices are what the sheet holds** for the date, shift and department,
  read before Posisi and the search narrow it (`positions` on
  `GET /v1/reports/{kind}/list`), so choosing one never hides the others.
- **Picking another report carries it** to the reports about people and drops it to Equipment No
  Operator. A carried position the target sheet does not hold stays as a pill,
  by its name, and can be unticked.
- **`chosenPositions`** on the list's answer (`{ id, name }`) names the
  positions `position` asks for, so the pill never reads as an id. A
  department-scoped role is told only the names of **its own department's
  positions and of those the sheet holds**; any other id stays unnamed, and row
  5 does not name it. Until a name is known (loading, a refusal, or such an id)
  the pill counts the choice (_2 dipilih_).
- **A sheet Posisi emptied** reads _Tidak ada hasil_ with _Hapus semua_, not the
  report's own empty message.
- **The workbook follows it**, and row 5 names it beside the department
  (_Semua · Posisi: A, B_, or _Posisi: semua kecuali A, B_), so a short sheet
  says why. The header stays on row 6. Like every text cell of the rows, row 5
  is neutralised against formulas and drops what XML cannot hold.

## Operator Leaderboard (Peringkat Operator) — shipped

- **A menu of its own** (owner, 2026-10-31), slug `leaderboard`, label
  _Peringkat Operator_, under _Laporan_ in the sidebar. Granted `view` to
  `manpower`, `manajer` and `admin` through `NEW_SLUG_GRANTS`;
  `superadmin` has it (`manage`) by reconciliation. Read-only.
  A period of points per operator, ranked, on one board per unit type plus
  an _All units_ board.
- **Points are scored from the board's audit lines** (`modules/allocation/board-audit.ts`), the
  same lines as the audit table and the per-shift reports, so the three never
  name a different outcome for one operator. Scoring is `modules/points/rules.ts`;
  the values are `POINTS` in `@universe/contracts` (`points.ts`).

  | Outcome       | When                                                    | Points                                         | Streak |
  | ------------- | ------------------------------------------------------- | ---------------------------------------------- | ------ |
  | _operated_    | seated, tapped (on time or late), FTW pass/not required | +10, +2 on time, +3 sleep ≥ 6 h, + consistency | grows  |
  | _stood-down_  | not seated, tapped on time, FTW ok                      | the same as operated                           | grows  |
  | _not-counted_ | seated, but FTW not passed or no tap                    | 0                                              | resets |
  | _not-ready_   | not ready, PLAN holder or spare                         | −15                                            | resets |
  | _unreadable_  | FTW unreadable, tap otherwise fine                      | 0                                              | holds  |

  The consistency bonus is +2 for each consecutive counted shift after the
  first, at most +10 (`streakBonus`). The streak runs over rostered shifts:
  a day off the D/N roster is not on the board and neither breaks nor
  extends it, and nor does a shift that settled nothing (no board). The run
  carries on from the person's last settled shift, whatever the gap. Sleep
  is savera's sleep minutes for the date.

- **A PLAN holder and a spare earn the same** (owner, 2026-10-31). Both top
  out at 25 a shift. The draft's +5 substitute bonus was dropped: it made a
  spare's best shift 30 against a holder's 25, and everyone would rather be a
  spare. A stand-down earns the full points, bonuses included, rather than
  the draft's base-only +10, because standing down is the engine's choice,
  not the operator's. The −15 applies to everybody who is not ready, not only
  PLAN holders.
- **Points follow the unit.** A shift is credited to the type of the unit
  sat on, otherwise of the person's standing (PLAN) unit. A shift with
  neither, usually a spare standing down, is stored untyped. A type's board
  counts it for the type that person operated most in the period, counting
  operated shifts only (being not ready against a planned unit does not make
  its type theirs), ties going to the one operated last. Somebody who operated nothing in the period counts
  on _All units_ only. A versatile operator (several SIMPER types) therefore
  appears on each type they actually operated, with those shifts' points.
  Their streak is one run per person, not per type.
- **Settled once, onto a ledger** (`operator_points`, one row per date ×
  shift × employee). A shift is settled when the next one starts
  (`shift-start` in `modules/muster/scheduler.ts`, `previousShift`): the day shift at the
  night's start, a night at the next day's start, filed under the date it
  began. By then manual placements and late FTW uploads have landed. Each row
  keeps the department, NIK, name and unit as they stood, so a later PLAN edit,
  roster change or transfer does not rewrite a past month. Settling a shift
  again replaces that shift's rows only. A shift with no board settles nothing,
  and the board is never generated for it. There is no backfill: the ledger
  starts with the first shift settled after deploy.
- **Departments define the leaderboard** and their scope is the Report
  menu's; `self` reads nothing (see _#231 Leaderboard departments_ below).
  The department list is `GET /v1/leaderboard/departments`, under this menu's
  grant. A new choice keeps the type tab picked (owner, 2026-11-01); a type
  with no points in the chosen departments keeps its tab, over an empty
  leaderboard. A new period still opens on _All units_.
- **Ranking:** total points, then streak, then average sleep (see _#229
  Leaderboard ranking_ below). The search narrows rows already ranked, so a
  name keeps its rank.
- **Periods** (owner, 2026-10-31): _weekly_ (Monday to Sunday, picked by any
  day in the week), _monthly_, or a _custom_ range of at most 366 days
  (`LEADERBOARD_MAX_DAYS`). The menu opens on the current month. The API takes
  `from` and `to`, both ends counted; one without the other, a date that does
  not exist, a range that runs backwards or one too long is a 422
  (`bad_period`, `period_too_long`). A night is filed under the date it began,
  so a period's last night belongs to it.
- **The podium** (owner, 2026-10-31; medal stage 2026-10-31): the board's
  first three above the table, second–first–third on plinths of their places'
  heights (stacked in rank order on a narrow screen). Each place has the photo
  as a medal — framed in gold, silver or bronze, hung from a ribbon — then the
  name, the points, a rank disc and the figures: operation ratio, attendance
  and average sleep on _All units_; operation ratio, penalty, streak and
  average sleep on a unit type, so a tie broken by sleep shows on either
  (spec #228). First place states its lead over second ("Unggul
  17 poin"); second and third their distance to first ("−17 dari peringkat
  1"); a shared first place states neither. The medal follows the rank, so a
  tie shares it. The podium is the board's own top three whatever the search
  holds.
- **Columns** (points last, owner, 2026-11-01). _All units_: rank,
  operator, department, operation ratio, penalty, streak, attendance,
  average sleep, points. A type's board: rank, operator, units operated
  (three shown, the rest behind a _+x_ that names them), operation ratio,
  penalty, streak, average sleep, points.
  - **Operation ratio** = shifts operating a unit ÷ rostered (D/N) shifts on
    the ledger, as _20/27_: a 31-day month with 20 shifts driven, 4 days off
    the roster and 7 stood down or not ready reads 20/27. On a type's board
    the numerator is the shifts on that type and the denominator stays all
    their rostered shifts, so the ratio is the share of their roster spent
    on that type.
  - **Penalty** is the points lost (the not-ready −15s), shown negative.
  - **Streak** is the run their last shift in the period ended on.
  - **Attendance** = shifts with an IN tap, on time or late ÷ rostered shifts.
  - **Average sleep** is over the shifts with a savera reading, in hours and
    minutes; none, or no FTW owed, reads —.
  - Department, attendance and sleep are the person's whatever they drove;
    points, counts, penalty and units are the board's.
- **Point breakdown** (owner, 2026-11-01). An operator's points in the table
  open _Rincian Poin_ (`/leaderboard/:employeeId`), carrying the board's
  period, unit type and department, so its total is the number clicked. One
  line per shift, oldest first: date, shift (D/N, or the roster code), the
  condition, the unit, +10 / +2 / +3 / consistency bonus, the shift's points,
  the streak after it and a running total. A header states the period total,
  the current streak, counted shifts and the penalty; a legend lists the
  scheme's categories with how many of this person's lines fell in each.
  - **Seven kinds of line**: the five outcomes (_Beroperasi_; _Stand down_
    — no unit available; _Beroperasi tanpa lolos FTW_ for `not-counted`;
    _Tidak siap / diganti_; _FTW tidak terbaca_), _Di luar roster D/N_ for
    a day whose in-force roster code is not D or N (OFF, CR, AL, S …: 0
    points, streak unchanged; the code is shown as the roster states it,
    medical and leave codes included — owner, 2026-11-01, under the
    leaderboard grant alone), and _Belum ditetapkan_ for a rostered D/N
    shift with no ledger row — not closed yet, no board built, or before the
    ledger began (0 points, streak unchanged). Roster lines stop at today; a
    settled date shows its ledger line only, whatever the roster now says.
  - **The reason comes from what the ledger keeps** (owner: no schema change
    for this page). A not-ready shift without an IN tap reads _Tidak tap
    absen_, one with a tap _Terlambat atau FTW tidak lolos_; a not-counted one
    reads _Ditempatkan tanpa tap absen_ or _… tanpa lolos FTW_ the same way.
  - **The unit**: a seat's unit for operated and not-counted lines; _PLAN
    DT1_ for a stand-down or not-ready line against a PLAN unit, _Spare_
    with none; an unreadable FTW shows the unit without saying which.
  - **On a type's board every shift is still listed** (owner), because the
    streak runs over all of them. Shifts credited to another type are muted,
    named with that type's board, and left out of the total and the running
    total. Roster lines are muted too.
  - **Scope is the leaderboard's.** The same grant and department rule; ledger
    rows and roster documents are those of the chosen departments. Somebody
    with no settled shift in scope for the period is a 404, which is also
    what another department's operator is to a `dept` role. Somebody whose
    department today is not one of the chosen shows their roster days only up
    to their last shift settled in them.
  - **Back** returns to the board the page was opened from: the board reads
    its whole address (`/leaderboard?from=…`, see _#230 Leaderboard paging_),
    the period kind inferred (a Monday–Sunday week, a calendar month, else
    a custom range). Opened without them, it is this month, every type.
    `GET /v1/leaderboard/operators/:employeeId` takes the board's `from`,
    `to`, `unitType` and `department`; an unknown unit type is a 422.

### #229 Leaderboard ranking

- **The rule** (owner, 2026-12-17), on _All units_ and every unit type's
  leaderboard:
  1. total points, highest first;
  2. then streak, longest first (the run the operator's last shift in the
     period ended on);
  3. then average sleep in whole minutes, longest first, for operators who are
     **FTW-obliged** and have at least one reading in the period. Everybody
     else in the group (not obliged, or obliged with no reading) comes after
     them and is equal to each other at this step.

  Rows equal on all three share a rank and the next rank skips (1, 1, 3).
  Name, then NIK, only orders a shared rank.

- **Counted shifts and the operation ratio are out of the ranking** (owner,
  2026-12-17). An operator without a standing unit does not decide whether the
  admin gives them one, so neither a share of seats nor a count of them may
  rank them. The ratio stays on screen.
- **FTW-obliged is read from the register today**, through the one rule the
  fit-to-work wall and the dashboard use (active, a position that is allocated
  units, a SIMPER code for a unit that asks for an FTW). The ledger does not
  keep it, so a licence or status change can reorder a past tie at step 3;
  points and streaks never move.
- **Rows** of `GET /v1/leaderboard/` carry `ftwObliged`, and
  `sleepAvgMinutes` is null for somebody not obliged, so the figure shown is
  the figure ranked.
- **Sleep reads as hours and minutes** (_7 j 24 m_, _7 h 24 m_ in English) on
  the table, the podium figures and Rincian Poin's per-shift reading. A row
  that owes no FTW reads — with the tooltip _Tidak wajib FTW_. A unit type's
  table has the average sleep column too, before Poin. Rincian Poin's
  per-shift reading is what was measured, obliged or not.

### #230 Leaderboard paging

- **The address is the leaderboard** (owner, 2026-12-17): period, unit type,
  department, search, page and page size are in the URL, so a refresh, Back or
  a shared link opens the same leaderboard on the same page.
  - The period is always written, as `from`/`to`, so a link to this month
    still shows that month when opened next month. Every unit type, every
    department, no search, page 1 and 10 rows are not written.
  - A bare `/leaderboard` (the menu), or a period that cannot be read, is
    redirected by the server to the same address with this month by its clock.
  - Malformed values are ignored. Changes replace the history entry, so Back
    leaves the leaderboard.
  - The period picker's kind (weekly, monthly, custom) is inferred from the
    dates. A custom range it refuses stays a message and is not written.
- **One page from the server** (5/10/25, default 10), the first with the HTML.
  A page past the last clamps.
- **A rank and the podium belong to the whole leaderboard.** Every row is
  ranked, the podium is the first three ranked rows, then the search narrows,
  then the page is cut. The podium shows on every page, whatever the search.
  No column sort.
- **Search**: a name in any case, or a run of NIK digits; it narrows the rows
  only.
- **What a change keeps.** A new period goes to _All units_; a new period,
  tab, department or search goes to page 1. The search and page size are kept
  across the period, the tab and the department.
- **Empty states.** A leaderboard with no rows keeps its own message, without
  a podium. A search that finds nobody shows the "no match" state with _Hapus
  semua_ under the podium.
- **`GET /v1/leaderboard/`** was changed in place, no phone or integration
  reading it. It takes `q`, `page` and `pageSize` and answers
  `{ rows, total, page, pageSize }` with `from`, `to`, `unitTypes`, `podium`
  and `unitType` (`{ id, name }` or null, named even with no points here); the
  `department` member is gone. An unknown unit type is a 422
  (`unit_type_not_found`); a `unitType` that is no uuid is ignored.
- **Rincian Poin** carries the whole address, and its Back returns to it. It
  stays one unpaged page.

### #231 Leaderboard departments

- **Departemen** is the standard choice filter (ADR-0013), any of or none of,
  several departments: `department=in.<id>,…` or `notin.<id>,…`. **+ Tambah
  filter** and its pill sit in the page header beside the period, replacing
  the select. A single id from an old link is malformed in the grammar and
  ignored: the leaderboard opens with no department filter.
- **It defines the leaderboard** (owner, 2026-12-17). Operators are ranked
  among the chosen departments: points, counts, penalty, units, streak,
  attendance and sleep are summed over the ledger rows whose department, as
  copied when the shift settled, is one of them. The tabs are those
  departments' unit types. An operator who moved mid-period is on each
  department's leaderboard with that department's shifts. A ledger row with
  no department counts only when no department is asked for.
- **Why not a narrowing filter:** it would give one operator two ranks for
  one question, one from a site-wide manager who picks department X and
  another from X's own scoped manager.
- **Scope** is the report menu's, for several departments
  (`reportDepartments`): an `all` role may name any; a `dept` role reads its
  own, is not shown the filter, and a `department` naming any other, under
  `in` or `notin` (`notin` its own included), is a 403, shown as _Akses
  ditolak_ rather than an empty leaderboard; a `self` role reads nothing. An
  id that names no department is a 422 (`department_not_found`), and a 403
  for a scoped role.
- **A new choice** keeps the tab, the search and the page size, and goes to
  page 1.
- **Empty states.** A choice that leaves nobody on the leaderboard shows the
  leaderboard's own empty message with _Hapus semua_. _Hapus semua_ under an
  empty table clears the search and the departments, keeping the period and
  the tab.
- **Rincian Poin** takes the same `department` under the same scope, 403 and
  422s, so its total is the number clicked. Ledger rows and roster documents
  are those of the chosen departments. When the person's department today is
  not among them, roster days stop at their last shift settled in them. Its
  response no longer carries `department`; nothing read it.

## Employee register (Karyawan) — shipped

### The register is paged by the server, one slim page per request

- **Contract:** `GET /v1/employees` takes `page` (at least 1, default 1) and
  `pageSize` (1-100, default 10) beside `q`, `departmentId` and `status`, and
  answers `{ rows, total, page, pageSize }`, the roster grid's dialect. There is
  no mode that returns everything. A page past the end answers `rows: []` with
  the true `total`; the screen clamps, the API does not redirect.
- **Scope and total:** the caller's scope is a where clause on the page query
  and on the count, which run in parallel, so `total` follows search,
  department, status and scope. A department-scoped admin never sees a count
  that includes other departments.
- **Slim row:** each row carries only what the table shows: id, NIK, name,
  department and position name, SIMPER type name, number and expiry, the
  person's SIMPER code names (alphabetical, one query for the whole page, an
  empty list when they hold none), status, the induction-hold flag and the
  photo file name. Nothing else of the skills, and no blood
  type, medical, phone, emergency, mess, block or room. The detail read
  (`GET /v1/employees/:nik`) keeps the full record.
- **SIMPER cell:** the category badge (F or P) coloured by the Expiring SIMPER
  threshold, then up to three code chips and a "+N" chip whose tooltip lists
  every code. Codes show even without a category; a dash only when there is
  neither.
- **Screen:** Karyawan drives the footer range, total and pager from the
  response. Search, department, status and page-size changes return to page 1;
  the previous page stays on screen while the next loads; the next page is
  prefetched; deleting the last row of the last page lands on the new last
  page. Add, edit, import, delete and photo approval invalidate the
  `["employees"]` prefix, with no optimistic updates.
- **URL state:** the URL holds `q`, `departmentId`, `status`, `page` and
  `pageSize`, the API's own names, and is the one source of truth. Values at
  their defaults are not written, so the default view is a bare `/employees`.
  Changes are written with the native `history.replaceState` (no server round
  trip, no history entry), the search is debounced 250 ms before it reaches the
  URL, and `pageSize` is limited to 5, 10 or 25. A malformed link (unknown
  status, `page=abc`, `pageSize=999`) opens the default for that field; a page
  past the end clamps to the last, showing the loading skeleton (never the
  empty state) until it has. Back from an employee's detail, a refresh
  and a shared link all reopen the same view, a shared link within the
  opener's own scope.
- **First paint from the server:** the route is an async server component that
  parses the same parameters and prefetches, in parallel, the requested page,
  the active departments and, only when the session has manage access, the
  waiting-photo count. The HTML therefore holds the rows, the department filter
  and the badge; a viewer without manage access makes no photo-queue request.
  A failed prefetch is not rethrown: the client query runs instead. Decision:
  ADR-0012.
- **Measured, no index** (2026-12-08, production copy, 2,759 people): the page
  query takes 1-3 ms and the count under 3 ms for the unfiltered page, a
  search and the largest department, so no index was added.

### The add and edit form puts every refusal on its field

- **Where a mistake shows:** Name, NIK (add only), Company, Department and
  Position are required; Email may be empty, otherwise a company-domain
  address. Each is marked on its own field when Save is pressed, the first
  wrong field in on-screen order is focused and scrolled into view, and there
  is no "check the form" toast. A field's error clears when that field
  changes. A department-scoped caller's Company and Department are read from
  their own record, not from the read-only fields.
- **The API's refusals land on the field too:** a 422 `validation_failed` shows
  each field it names (`errors[].field`, or `issues[].field` on a route still in
  the older shape) that the form renders on that field, a 409 `employee_exists`
  shows "NIK sudah terdaftar" on NIK, and the rest of the form is kept. What
  belongs to no field is a toast: an issue on a field the form does not render,
  403, 5xx and a request that never reached the API.
- **The NIK is checked when its field loses focus (ADR-0014, owner
  2026-12-11), add only.** If its trimmed value is non-empty and differs from
  the last one checked, the form asks `GET /v1/employees/nik-availability?nik=`
  and a taken answer puts "NIK sudah terdaftar" on the field, with no link to
  the record. The route needs `employees: manage` (view-only 403, no session
  401), trims the NIK, ignores the caller's department scope and answers only
  `{ taken: boolean }`. Editing the NIK aborts a check in flight and clears the
  error. The check never blocks Save and a failed check shows nothing: the
  create's 409 stays the authority.
- **The save never gets stuck:** the button is disabled and reads "Menyimpan…"
  only while the request runs. A network failure is caught, shows the toast,
  re-enables the button and keeps everything typed.
- **Rules module:** `apps/web/lib/employees-form-rules.ts` holds the validation,
  the mapping of API errors to fields, the first-invalid-field order and the
  safe return address, with its tests beside it.
- **Saving an add returns to the register as it was:** the register's
  **Tambah karyawan** button passes its current URL (search, filters, page,
  page size) as `returnTo` on `/employees/new`. After a successful add the form
  navigates with replace, so Back does not reopen it, to that address. Only a
  same-origin path that is exactly `/employees`, with at most a query string,
  is accepted; absolute and protocol-relative URLs, backslashes, control
  characters, dot segments and any other path fall back to `/employees`, as
  does a direct visit. Edit still goes to the employee's detail page, and
  Cancel still uses Back with the unsaved-changes dialog.
- **Lihat on the add toast:** the design system's toast takes an optional action
  (label plus callback). The add toast uses it for **Lihat**, which opens the
  new employee's detail page, because the new person may not match the filters
  the register comes back to.
- **A failed photo upload hands off to the edit page:** the photo is uploaded
  after the create (201). If that upload fails, the employee stays saved and the
  page replaces its URL with `/employees/<nik>/edit`, carrying `returnTo` and a
  `photo=failed` marker. The edit page shows the banner "Karyawan tersimpan, foto
  gagal diunggah" with **Ulangi upload**, which retries the staged photo only,
  and **Lewati**, which goes to `returnTo` through the safe-return function. The
  staged file lives in memory only: after a refresh the banner says the photo
  can be chosen again on this page and offers only **Lewati**. Every save from
  the edit page is a PATCH, so the employee can never be created twice.
- **Simpan & tambah lagi (add only):** a second button beside **Simpan
  Karyawan**, absent on edit. On success it invalidates the register queries,
  shows the same success toast with **Lihat**, and resets the form in place:
  empty, keeping Company and Department (a scoped caller's read-only values
  stay too), status back to the default, no staged photo, no skills, no errors.
  `returnTo` is kept, so finishing with a normal save returns to the original
  register address, and focus lands on Name. The reset is the rules module's
  `nextEmployeeForm`. If the photo upload fails, the batch stops: the saved
  employee is handed off to their edit page as for a normal save, and the next
  blank form is not started.
- **Unsaved changes survive a refresh only by asking:** while the form is dirty
  a `beforeunload` listener makes the browser confirm a refresh or a closed
  tab; a clean form never prompts, and the listener is removed before the
  post-save navigation. In-app navigation (sidebar, browser Back) is not
  intercepted.

### The add and edit form finds Department, Position, SIMPER category and Mess by typing

- **Searchable pickers:** Department, Position, SIMPER category and Mess use
  the design system's searchable select in its local-options mode: typing
  narrows the list by substring, and no request is made. Company is a handful
  of entries and stays a native select. Keyboard selection works (arrows,
  Enter, Escape).
- **The chain rules are unchanged:** Departments are those of the chosen
  Company and Positions those of the chosen Department; changing a parent
  clears its children; a child is disabled with a hint until its parent is
  chosen; a department-scoped caller's Company and Department stay read-only.
- **Retired entries:** an entry the record already holds but that is no longer
  active still shows as the control's label, and is not offered for new
  choices.
- **Field errors** (above) work on the pickers: a missing Position is marked on
  the picker, focused on Save, and cleared when it changes.

### The register filters with field pills (ADR-0013, owner 2026-12-10)

- **Toolbar:** the panel has no list title of its own. Its first row holds the
  search box, **+ Tambah filter** and, at the right, Export. Import moved to
  the page title, beside Verifikasi foto and Tambah karyawan. The department
  and status selects are gone: both are choice filters below.
- **Pills:** an applied filter shows as a pill beneath, with **Hapus semua** at
  the end of the row; the row is absent while nothing is applied. The menu lists
  the columns that own a filter, in column order, then **Lainnya** (hidden
  while empty). Nama and NIK own none (owner, 2026-12-10): the search box
  already matches them, and a text filter on them does nothing the search does
  not; they are found through the search.
- **Text filters:** `GET /v1/employees` still takes `name` and `nik`, each
  `operator.value` with `contains`, `notcontains` or `eq`, though the register's
  menu does not offer them (a list whose search does not reach a text column
  uses the type). They are
  case-insensitive, `%`, `_` and `\` match themselves, and they are where
  clauses shared by the page and the count, under the caller's scope. A
  malformed or unknown parameter is ignored.
- **SIMPER expiry (Masa berlaku SIMPER):** `GET /v1/employees` also takes
  `simperExp`, a nullable date field: `on.<date>`, `between.<from>,<to>`
  (inclusive; a reversed pair is normalised) and the value-less presets
  `expired`, `within.7`, `within.30`, `within.60` and `empty`. Presets stay
  presets in the URL and are resolved by the API against "today", the site's
  calendar date. `expired` is expiry before today; `within.N` is today through
  today + N, so an expired SIMPER is excluded and one expiring today is still
  valid. `within.60` is Expiring SIMPER (the shared `EXPIRING_SIMPER_DAYS`).
  It is picked on a two-month calendar (Monday first, localised names) with
  the presets in a column on its left: one click then Terapkan is a single
  day, a second click makes a range (a reversed one is normalised), and the
  hint under the calendar says what the next click does. The field sets no
  maximum date. The pill reads "Masa berlaku SIMPER: Sudah kedaluwarsa",
  "Masa berlaku SIMPER pada 15 Jan 2027" or "Masa berlaku SIMPER di antara
  1 Jan – 31 Mar 2027".
- **Choice filters (Departemen, Status):** `department` (department ids) and
  `status` (`aktif`, `standby`, `nonaktif`), each `in.<a,b>` or `notin.<a,b>`.
  `empty` and `notempty` exist in the grammar for nullable fields only, and
  neither field is nullable, so both are ignored here. Values that are not a
  department id or a status are dropped, and a filter left with none is
  ignored. The old `departmentId` and `status=<value>` parameters no longer
  filter and are not translated, so a stale link opens unfiltered. A
  department-scoped caller does not get the Departemen field, and the API scope
  still applies under any filter (`notin` on their own department shows
  nothing). The editor is the checkbox list; the active departments are
  prefetched with the first page.
- **A field whose options cannot be loaded is not offered** (owner,
  2026-12-10). A caller with employees view but no master view gets 403 for the
  department, position, SIMPER category and SIMPER code catalogues; those
  fields leave the Tambah filter menu rather than open an editor on an empty
  list. SIMPER expiry and status stay.
- **Jabatan and Kategori SIMPER:** `position` (position ids) and
  `simperCategory` (SIMPER category ids), the same `in` and `notin`. A person
  always has a position, so `position` ignores `empty`; `simperCategory` is
  nullable, so it also takes `empty` (no category recorded) and `notempty`, and
  its `notin` keeps people with no category. Both are where clauses in
  `registerWhere`, so the list, the count and the export share them. The menu
  follows the column order: Jabatan after Departemen, Kategori SIMPER under the
  SIMPER column ahead of the expiry field. While Departemen is `in`, the Jabatan
  options narrow to the chosen departments; under `notin` they do not. Changing
  the Departemen filter drops picked positions that no longer belong and
  removes the Jabatan pill if none remain (`lib/employees-positions.ts`). A
  department-scoped caller is offered only their own department's positions,
  and none until their own record has loaded. The active positions (each with
  its department) and the SIMPER categories are prefetched with the first page.
- **URL:** the filters live in the URL under the API's parameter names, with
  the ADR-0012 rules (`replaceState`, defaults omitted, the prefetch building
  the same query key). Any filter change returns to page 1.
- **Empty state:** its action reads **Hapus semua filter** and clears the
  search and every filter, keeping the page size.
- **Kode SIMPER filter:** `GET /v1/employees` also takes `simperCode`, a set
  over SIMPER code ids: `any.<ids>`, `all.<ids>`, `none.<ids>` (ids
  comma-separated) or `empty` (holds no code). It runs as existence checks
  against the person's codes, never a join, so a person never repeats and the
  total counts people. `all` requires every listed code, a repeated id counts
  once. A value that is not a list of uuids is malformed and ignored as a
  whole, so `all` never silently widens. The editor is a searchable checkbox
  list of the active SIMPER code catalogue, prefetched with the first page; the
  field sits under the SIMPER column. Operators read _punya salah satu dari_,
  _punya semua dari_, _tidak punya_ and _tanpa kode_.
- **Measured, no index** (2026-12-10, production copy, 2,759 people, 5,062
  person-code links, 53 codes; handler end to end through `app.handle` with
  auth, page and count in parallel, median of 6): unfiltered page 8.5 ms;
  `any` with the commonest code (486 people) 8.0 ms, with three codes 6.6 ms;
  `none` with three codes 8.5 ms; `empty` 7.9 ms; `all` with two codes 18.4 ms
  and with three 17.7 ms; `any` plus a name filter on page 5 7.0 ms. `all` is
  the slowest, as it counts per person; its count alone runs in 3 ms in
  `EXPLAIN ANALYZE` (an index-only scan on the existing primary key per person),
  and `empty` in 0.7 ms (one anti join). The existing primary key and the index
  on `simper_code_id` cover every lookup, so no index was added.
- **Export follows the search and filters:** `GET /v1/employees/export` takes
  the same `q`, `departmentId`, `status` and filter parameters as the list and
  writes every matching row in the caller's scope across all pages, ordered by
  NIK, with the import's columns unchanged. It builds its where clause with the
  same function as the list (`registerWhere`), so a filter added to the list is
  exported with no further work. The Export button sends the screen's search and
  filters, never the page. With nothing applied it writes the whole scope.

### The add and edit employee pages open ready (owner, 2026-12-11)

- The add and edit pages arrive with the six active catalogues (companies,
  departments, positions, messes, SIMPER categories, SIMPER codes) already
  loaded, plus the edited employee's record on edit and, for a
  department-scoped session, the caller's own record, so Company and Department
  are filled on first paint. One wait, not two: the data arrives with the page,
  so there is no second fetch in the browser and no second wait for the
  dropdowns, and the route skeleton (see Admin shell navigation) covers that
  one wait. An unknown NIK on edit still shows the not-found state.
- Selection lists (active-only catalogues) are reused for 10 minutes. A change
  made in the master screen or master import in the same browser shows in the
  form at once (those invalidate the lists); another admin's change appears
  within 10 minutes or when the form is opened again.

### The register reads most recently edited first (owner, 2026-12-02)

- **Order:** inactive (`nonaktif`) last, then `updated_at` descending, then
  `created_at` descending, then name, then id as the final tie-breaker.
  Active and standby people sit together above the inactive. Rows older than
  the `updated_at` column all carry the migration's time, which is why
  `created_at` breaks the tie.
- **What counts as an edit** (stamps `updated_at`): an admin saving the
  employee form, skills included; an admin's photo upload; an import row that
  changes the stored record; approving a photo the employee sent from the
  phone. An import row identical to what is stored does not stamp. The
  induction hold's automatic status flips never stamp.
- **Set by the writers, not by a hook.** Each writer stamps `updated_at`
  explicitly; there is no automatic on-update behaviour, because that would
  count the system's own status flips as edits.

## Admin shell navigation

Owner decision, 2026-12-11 (spec #124). Changing page in the admin shell
answers at once, and a repeated click does nothing harmful; the admin never
watches the old page and wonders whether the click registered. The owner's
priority is the experience on a slow network or with large data, which wins
over earlier wording that a page opens with no skeleton. This section holds
five parts: the content area, the sidebar and topbar, how the topbar's
breadcrumb fits beside its buttons, reaching every menu in the sidebar drawer,
and the buttons inside pages.

### The content area changes at once

- **Every admin page sits under one loading boundary.** On any page change
  (a sidebar click, a topbar entry, a link or button inside a page, browser Back
  or Forward, a refresh or a pasted link) the content area shows a skeleton of
  the destination. The default is a page title over a panel with a table
  skeleton; the dashboard, the allocation board, the timeline and the add/edit
  employee and unit forms have skeletons shaped like their own page, where a
  table would mislead. The shell (sidebar and topbar) stays on screen. The
  real page streams in over the skeleton when its data is ready. A page added
  later is covered with no extra work.
- **One wait, not two.** Pages that prefetch on the server (ADR-0012,
  ADR-0015) keep doing so: the data arrives with the page, with no second fetch
  in the browser. The skeleton covers the one wait for that data; it does not
  add a second.
- **Changes inside a list do not show it.** A filter, search or paging change
  writes the URL in place and keeps the list's own loading state; the route
  skeleton is for changing page only.
- **Both themes.** The skeleton uses the theme's tokens.
- Out of scope: the walls (`/display/*`), the login and change-password pages,
  and the Operations Center.

### The sidebar and topbar answer the click

- **The clicked menu takes the highlight at once.** From the click until the
  page arrives, the sidebar highlights the page that was asked for, not the page
  still on screen. A menu inside a group lights and its group stays open. The
  highlight follows the latest click: clicking one menu and then another before
  the first arrives moves the highlight to the second, and the second page is
  the one that opens.
- **A thin running line shows under that menu** while its page is on its way,
  and goes away when the page arrives, leaving the highlight on the page now
  shown. It is the same in the collapsed icon rail and in the off-canvas
  sidebar on a narrow screen (which stays open, showing the pending menu, until
  the page changes). It is pure CSS animation, so it keeps moving while the
  browser is busy rendering the page.
- **Repeated clicks are harmless.** A second click on the menu already on its
  way is ignored, so impatience does not restart the work. A click on a
  different menu is never ignored: nothing is locked or disabled.
- **A failed or overtaken navigation puts the highlight back** on the page still
  on screen (for example when the server errors, or the session expired and the
  admin is sent to login). The sidebar never claims the admin is somewhere they
  are not. The same holds when the browser aborts the load (Esc, Stop) or the
  page comes back from the back-forward cache: the highlight and the running
  line are released on the restore or on history moving, and in any case after
  20 seconds, and the item can be clicked again.
- **The topbar's Profile, Setting and "see all" Notifications entries are
  links,** prefetched like the sidebar's menus. The menu still closes as soon as
  an entry is picked, so the page change shows behind it.

### The breadcrumb never covers the topbar buttons

Owner decision, 2026-12-15 (#135).

- **On a phone-width screen (below 640 px) the topbar shows no breadcrumb.**
  Beside the menu button and the language, theme, notification and account
  buttons there is about 43 px left at 390 px, too little for any page name,
  and every page's own title already names the page just below the topbar.
  The breadcrumb is left out altogether, for screen readers too.
- **From 640 px up the breadcrumb shortens instead of running under the
  buttons.** When it does not fit, the text ends in an ellipsis, and the group
  name gives way first: the page name is the last thing cut. Hovering either
  part shows its full text.
- The buttons keep their size and place at every width, in both languages and
  both themes: a long breadcrumb never squeezes them, so the account name
  never wraps to make room. Where the breadcrumb already fits, nothing
  changes.

### Every menu in the sidebar drawer can be reached

Fixed 2026-12-16 (#207).

- **Below 1280 px the sidebar drawer is exactly as tall as the screen.** The
  logo and menu search at its top and Setting at its foot stay in place, and
  only the menu list between them scrolls, so on a short screen (a phone, or a
  tablet) the last menus (Master, User Management) can be scrolled into view
  and tapped, with any group open.
- The desktop sidebar (from 1280 px up, expanded or collapsed) is unchanged.

### No table page is wider than the screen

Fixed 2026-12-16 (#210).

- **A table wider than its panel scrolls sideways inside the panel.** Every
  column can be reached by scrolling the table itself; the page around it
  stays put. This holds for every table, on a phone, in a narrow desktop
  window, and on a wide screen too (the Integrations list used to be cut off
  at the right even at 1440 px).
- **A page with a table never scrolls sideways.** On a phone it is exactly as
  wide as the screen, so the sidebar drawer is as tall as the screen and
  Setting at its foot is on screen. What used to push pages wider gives way
  instead: the pagination wraps (rows-per-page above the page buttons, the
  buttons onto a second line), a row of filter options scrolls sideways inside
  its own outline, and a page's or toolbar's buttons wrap onto the next line.
- From 1280 px up, every page that already fitted looks exactly as before.
- **Prioritas Alokasi fits a phone too** (fixed 2026-12-17, #212). It is a
  ranked list rather than a table. Below 1280 px each row has two tiers.
  - The top tier holds the position, the grip, the name (cut short with an
    ellipsis rather than squeezed out), and the up/down buttons when the role
    may reorder. The buttons sit in the same place on every row.
  - The bottom tier, under the name and the buttons, holds the SIMPER code
    badges, the unit count and the unranked badge. It wraps onto more lines
    when it has to.
  - On a touchscreen the position field and the buttons are the only way to
    move a row, since dragging does not work there, so both stay on screen.
  - From 1280 px up the row is one line.

### Buttons inside pages answer too

- A button that leads to another page (View, Edit, Add, Import, Photos, Back,
  and the move after a save) shows a small spinner in place of its content as
  soon as it is clicked, and stays busy until the page has changed. The button
  keeps its size, so the layout does not shift under the cursor, and it is
  announced as busy (`aria-busy`).
- A Back button stays busy until the previous page has arrived, and is released
  by the history move itself when the previous entry holds the same address
  (nothing would change), so it never spins for good.
- A click on a busy button is ignored, so a double click makes one navigation
  request. A click on a different navigation button is not blocked: it moves
  there, and the last click wins.
- A form that saves and then moves to another page keeps its save button busy
  from the end of the save until the destination arrives, so the save does not
  look hung.
- Every in-page navigation goes through one shared hook (`useNavigation`), which
  wraps the router in a transition and refuses the repeat. The spinner is CSS
  animation only, so it keeps turning while the browser renders a large page.
- Covered: the employee register, the employee detail, the add/edit
  employee form and the photo review; then the unit register, the catalogues,
  the user list, fleet setting, roster data, roster correction (the list and
  its add form) and the Fit To Work history; then the four import pages
  (catalogue and unit, users, fleet allocation, fleet setting), the add/edit
  unit form, roster detail, the fleet allocation board, detail, default bar and
  actual list, and the leaderboard breakdown. After an import the page returns
  to its list and Back shows busy until the list arrives. In the unit form,
  whichever of Save, Cancel and "Leave anyway" was clicked is the one that
  shows busy, and a second save (Enter in a field) is refused while the first
  is on its way out.

## Accounts and roles

### One account, several roles — shipped

**A person holds one account however many roles they work in** (owner,
2026-11-27). Somebody who is both Superadmin and Pengawas Lapangan used to
need two accounts, which their one email and one NIK (both unique) could not
both carry. Now the account holds both, and **a session acts as exactly one**:

- **Login asks every time.** After the password is accepted, an account with
  more than one role is shown **Masuk sebagai…**, one button per role with the
  default marked, plus **Gunakan akun lain**. An account with one role goes
  straight in as before. The choice comes after the password, so it never
  tells a stranger what an account holds.
- **Switching is from the topbar, without a password.** The account menu lists
  the roles under **Masuk sebagai**; choosing one moves the same session to it
  and starts again from the dashboard, since the page on screen may not exist
  for the new role.
- **Permissions and scope follow the active role and nothing else.** Two roles
  never answer one request: the grants of the role not chosen do not come
  along. This is why several roles are safe where they were once refused.
  Two roles can disagree about scope, but a session only ever has one.
- **Every account has a default role.** A login that does not choose acts as
  it. That covers the phone app until it gets a picker of its own. A session
  keeps the role it entered with, even if an administrator later changes the
  default. Reloading the login page while the picker shows leaves the person
  signed in as the default, a role they hold.
- **Taking a role away ends the sessions acting as it** on their next request
  (401, sign in again), the same way deactivating an account does. Sessions
  acting as another role the account keeps are untouched.
- **A NIK is needed if any of the roles needs one** (`dept` or `self` scope),
  not only the default.
- **A role held as an extra is held.** It counts in the Roles screen's user
  count, it cannot be deleted while held (`role_in_use`), and it cannot be
  narrowed to a scope a holder cannot meet (`scope_unsatisfiable`).
- **The last account that can administer roles keeps that ability.** Removing
  the role that gives it is refused (409 `last_roles_admin`), as switching the
  account off and deleting it already were. The import is held to the same
  rule.
- **A role name may not contain a comma** (422 `role_name_comma`). The import
  separates roles with commas.
- **No two roles share a name** (422 `role_exists`; capitals and punctuation do
  not make a name different), on create and on rename alike. Renaming a role
  frees its old name for another one, and an import file must then use the new
  name: the old one is an unknown role.
- **A seeded role stays itself when renamed** (#292). It carries a fixed key, so
  a first login still gets the default role whatever "User" is called now, and
  re-running the bootstrap makes no second role.
- **Users screen:** the dialog ticks every role the person holds and, when
  there is more than one, picks the default. The list shows every role, the
  default highlighted. The export is an .xlsx in the import's own columns
  (see "Accounts — list standards" below), roles comma separated, the default
  first.
- **The list's order** (`GET /v1/users`): switched-off
  accounts last, then the most recently updated, the most recently created,
  name, and id as the final tie-breaker. Accounts carry an `updated_at`,
  backfilled from their creation time, so before anyone edits them the order is
  by creation.
  - **What counts as a change** (stamps `updated_at`): creating the account; an
    admin's edit of the name, email, NIK, role set or default role, when the
    save changes at least one of them (a save that sets the stored values does
    not); switching it off or on; an admin's password reset; an import row that
    creates or changes the account.
  - **What does not:** the person's own password change, login and switching
    the active role; any change to a role the account holds (its name, scope or
    permissions); an import row the preview reports unchanged.
  - **Set by the writers, not by a hook**, so none of the second kind can move
    it by accident.
- **Role selection list:** `GET /v1/roles/options` answers every role slim
  (`id`, `name`, `scope`), unbounded and ordered by name, to anyone holding
  `view` on either the `users` or the `roles` menu (403 with neither). The
  Users screen's role checklist and Role filter read it instead of the role
  list, so an admin who holds `users:manage` without `roles` sees role names,
  not an empty checklist and ids.
- **Import:** the `role` column takes one name or several separated by commas
  (`Superadmin, Pengawas Lapangan`). The first is the default and together they
  are the account's whole role set, so a re-upload replaces the extras. The
  preview reports a change when the set or the default differs, but not when
  only the order of the extras does. An unknown name fails its row and names
  the role.
- **Not done:** accounts already duplicated for this reason are not merged.
  Add the role to the account the person keeps, then switch the other one off
  (**Nonaktifkan**). The Users screen has no delete, on purpose: an account
  that uploaded or decided a roster, or created an integration client, is
  referenced by that record and could not be removed anyway.

**API.** `POST /v1/auth/login` takes an optional `roleId` (a role the account
holds; anything else is 403 `role_not_held`, and no session is issued).
`POST /v1/auth/switch-role { roleId }` moves the current session, and works
before the issued password is changed, because the picker comes first. Both answer
the principal with `roles` (every role held, default first). `roleId`,
`roleName` and `scope` are the active role. `POST`/`PATCH /v1/users` take
`roleIds` (the whole set, the default `roleId` among them; omitted on `PATCH`,
the extras stay). Stored as `users.role_id` (the default) plus `user_roles`
(the extras).

### Role order and the RBAC matrix — shipped

**The role list shows the role changed most recently first**, and the RBAC
matrix below it reads its own list of every role, so the list is free to be
searched, filtered and paged without the matrix losing a column.

- **Order.** Roles carry `updated_at` (backfilled from `created_at`). The list
  orders by latest change, then latest creation, then name, then id.
- **What stamps a role.** Creating it, and an edit of its name, description,
  scope or permissions. Accounts gaining or losing the role do not, so one
  account change never reshuffles the roles.
- **The matrix.** `GET /v1/roles/matrix` (`roles:view`) answers every role with
  its `id`, `name`, `scope` and `permissions`, unbounded and in creation order
  (the matrix's column order, unchanged). It ignores any query. The matrix
  panel reads only this; the list above it reads `GET /v1/roles`.

### Role list standards — shipped

The Role screen follows the list standards of the employee register and the
catalogues (ADR-0012, ADR-0013); its add and edit are pages of their own
(_The role form_ below).

- **Paged by the server, state in the URL.** The first page arrives with the
  HTML, together with the RBAC matrix. The URL holds the search (`q`), the
  filters, `page` and `pageSize` (5, 10 or 25; 10 by default); values at their
  defaults are not written. A malformed or unknown parameter reads as its
  default, a change of search or filter returns to page 1, and a page past the
  last clamps to the last page, so deleting the last role of the last page does
  not strand the admin on an empty page. Back and a refresh return to the same
  view.
- **`GET /v1/roles`** (`roles:view`) takes `page`, `perPage` (10 by default),
  `search`, `filter[scope]` and `filter[inUse]` (`filter[scope]=in.dept`,
  `filter[inUse]=in.yes`), `sort` and `sortDirection`, and answers
  `{ data, meta: { page, limit, totalCount } }` in the envelope, with no
  unbounded mode; a page past the end answers no `data` and the true
  `totalCount`. Rows keep their shape: permissions, user count, locked. The
  footer reads "x–y dari N role".
- **Search** is a case-insensitive substring of the name or the description.
- **Filters** are the shared pills, each at most once, combined with AND:
  **Lingkup** (any of / none of Lintas divisi, Divisi sendiri, Diri sendiri;
  `scope=in.dept`) and **Dipakai** (Ya / Tidak, `inUse=in.yes`). Dipakai counts
  an account that holds the role as its default and one that holds it as an
  extra, so Tidak finds the roles that can be deleted.
- **The matrix ignores the list's view.** It shows every role whatever the
  search, filters and page above it.
- **Export** (`GET /v1/roles/export`, `roles:view`) downloads an .xlsx of the
  roles the search and filters match, without paging, in the list's order, with
  the columns `role`, `deskripsi`, `lingkup` and one column per menu holding
  `none`, `view` or `manage`. The CSV export is gone.
- **Layout.** Tambah role in the page title; Export at the right end of the
  search row. Hapus stays a row action with its confirmation (its button reads
  "Hapus role"), still refused for a locked role or one that is held.

### The role form — shipped

**Adding and editing a role happen on their own pages**, `/roles/new` and
`/roles/[id]/edit`, because the permission matrix no longer fits a dialog
without scrolling (ADR-0015, amended 2026-12-12). The add/edit dialog is gone.

- **Fields:** Nama role, Deskripsi, Lingkup, then the permission matrix grouped
  by section (Tidak ada / Lihat / Kelola per menu). A new role starts at Diri
  sendiri with no menu granted.
- **Errors land on their fields.** A missing name is marked on the name field
  and focused when Save is pressed; the error clears when the name changes. A
  comma in the name (422 `role_name_comma`) and a name already in use (422
  `role_exists`) land on the name. Narrowing Lingkup past what a holder can meet
  (422 `scope_unsatisfiable`, naming how many accounts lack a NIK) lands on
  Lingkup. Everything else (an unknown menu, 403, 5xx, a request that never
  arrived) is a toast, with every choice kept.
- **Save never gets stuck.** It is disabled and reads "Menyimpan…" only while
  the request runs, and is re-enabled after a failure.
- **A locked role** (Superadmin) opens read-only: every field and the matrix
  disabled, the note that it is locked, no Save, and a **Kembali** button.
  It cannot be changed through the API either: `PATCH /v1/roles/:id` refuses
  it with 422 `role_locked`, as the delete does, and writes nothing (#152).
  Only the seed and the bootstrap reconcile it.
- **Return and guard.** The list passes its own address as `returnTo`; Save,
  Cancel and Kembali go back to it (the filtered, paged list as it was), through
  the one safe-return function that accepts only `/roles` with a query. While
  the form has unsaved changes a refresh or a closed tab asks first; the guard
  is off after a save. A dirty Cancel asks before leaving.
- **Ready at first paint.** `GET /v1/roles/:id` (`roles:view`) answers one role
  (permissions, scope, user count, locked) and is prefetched with the edit page.
  An unknown or malformed id is the not-found page.
- **Access.** The pages are for `roles:manage` only: a `view` holder sees no
  Tambah or Edit buttons, the pages are the not-found page for them, and the RBAC
  matrix on the list stays readable.

### The account form suggests from the employee register — shipped

**An admin creating an account for someone already in the register picks them
instead of retyping them** (owner, 2026-11-27).

- **The employee register carries an email**, optional, on the employee form,
  the detail page and the employee import/export (column `email`, after
  `nama`; a blank cell keeps what is stored, an old file without the column
  still imports). **It must be a company address, `…@ungguldinamika.co.id`**:
  anything else is refused on the form and fails its row in the import. It is
  stored lowercased and is **not unique**, being contact data rather than a
  login. The rule is the register's only: an account's own email is not held
  to it, so a Superadmin may still sign in with another address.
- **Tambah User / Edit User:** typing two or more characters into **NIK** or
  **Email** lists up to eight matching employees (a NIK from its start, an
  email anywhere). Each row shows the name, the email beneath, the NIK aside.
  Picking one fills **NIK, Nama and Email** at once, replacing what was typed;
  an employee with no email leaves the email field as it was.
- **An employee who already has an account** (by NIK or by email) is marked
  **Sudah punya akun**, so the admin sees the duplicate before saving is
  refused.
- **The suggestions are a shortcut, never a requirement.** The fields stay
  free text, so an account with no employee record behind it is still made by
  typing.

**API.** `GET /v1/users/employee-suggestions?q=` (`users:manage`) answers
`{ nik, name, email, hasAccount }[]`, nothing else from the register, so an
account admin needs no employee grant to use it. It is unscoped like the rest
of `/users`. Fewer than two characters answers `[]`. `%` and `_` match
themselves. The employee routes take and answer `email` (422 `validation_failed`
on field `email` for another domain), and the employee list search reaches it.
Stored as `employees.email` (nullable).

## Accounts — list standards

The account list (User menu) follows the catalogues' and the unit register's
list standards (ADR-0012, ADR-0013).

**Paged by the server, state in the URL.** `GET /v1/users` answers
`{ rows, total, page, pageSize }`, page sizes 5, 10 or 25 (10 by default), with
no unbounded mode; a page past the end answers no rows and the true total. Rows
keep their shape (every role held, the default first). The URL holds `q`, the
filters, `page` and `pageSize`; defaults are not written, so the default view is
`/users`, and a malformed or unknown parameter reads as its default. A change
of search or filter returns to page 1; a page past the last clamps, so
switching off the only account on the last page leaves the admin on the new last
page. The first page arrives with the HTML.

**Search** (`q`) matches the email, the name and the NIK, case-insensitive,
`%` and `_` as themselves.

**Filters** are the shared pill builder, declared in contracts
(`ACCOUNT_FILTER_SPEC`) and read by the browser, the prefetch and the API
through one parser. Four fields, in this order:

- **Role** (`role`, a set): has any of, has all of, has none of, over every
  role the account holds, its default and its extras
  (`role=all.<id>,<id>`). "Has none" (`empty`) is not offered, since every
  account holds a default role.
- **Status** (`status`): any of / none of Aktif and Nonaktif
  (`status=in.active`, `status=notin.inactive`).
- **Password** (`password`): any of / none of Harus ganti (`mustChange`, the
  issued password is still in use) and Sudah diganti (`changed`).
- **Role default** (`defaultRole`), under Lainnya: any of / none of the role the
  account's login lands on. Only the default counts, never an extra role.

The Role and Role default choices are every role by name, from the role
selection list (`GET /v1/roles/options`). Different fields combine with AND.

**Export** (`GET /v1/users/export`, `users:view`) writes the list's search and
filters without paging as an .xlsx in exactly the import's columns and order:
`nik`, `nama`, `email`, `role` (roles comma separated, default first). The file
re-imports unchanged, which is why there is no status column: the import
refuses unknown columns, and to export only active accounts one filters by
Status first. An account with no NIK is written with an empty `nik`, which the
import refuses on that row (the import requires a NIK). The CSV export is gone.

**Layout.** Tambah User and Import sit in the page title, Export at the right
end of the search row, and the footer reads only "x–y of N".

**Import returns.** The Import button passes the list's address as `returnTo`;
after an import, and on cancel, the import page returns to the list as it was
left. A `returnTo` that is not the account list's own path falls back to the
bare list.

### Account form pages — shipped

**Adding and editing an account have their own pages**, `/users/new` and
`/users/[id]/edit`, because several roles plus the default picker outgrew the
dialog (ADR-0015, amended 2026-12-12). The add/edit dialog is gone; Reset
password and Nonaktifkan / Aktifkan stay row actions with their dialogs.

- **Ready at first paint.** The account being edited and the role selection list
  (`GET /v1/roles/options`) arrive with the page, and a loading skeleton covers
  that one wait. An unknown (or malformed) id is the not-found page.
- **Fields.** Nama; Email and NIK, both still suggesting employees from the
  register (a pick fills NIK, Nama and Email); the role checklist; the
  default-role picker once two or more roles are ticked, which follows when the
  default is unticked; Aktif. **A new account starts with no role ticked**: the
  form no longer ticks the first role by itself, so an account never gets a role
  nobody chose.
- **Errors on their fields** when Save is pressed, the first wrong field in the
  order Nama, Email, NIK, roles, default role, Aktif focused and scrolled into
  view; an error clears when its field changes. When both Email and NIK are
  empty both are marked and Email is focused.
- **The API's refusals land on the field too:** `email_taken` on Email;
  `nik_taken`, `nik_not_registered` and `scope_requires_nik` on NIK;
  `identifier_required` on Email and NIK; `last_roles_admin` and `role_not_found`
  on the role group; `default_role_not_held` on the default picker;
  `own_account` on Aktif; a 422 issue on the field it names. 403, 5xx and a
  request that never arrived are a toast, with everything typed kept. An edit
  sends Email and NIK only when they changed, so an account that predates the
  register check stays editable while it keeps its NIK.
- **Save** is disabled and says it is saving only while the request runs.
- **Return and guard.** Tambah and Edit pass the list's address as `returnTo`;
  Save and Cancel return there through safe return (only `/users` with a query
  string). A dirty form asks before a refresh or a closed tab, and no longer
  asks after a successful save; Cancel of a dirty form asks first.
- **Access.** The pages are for `users:manage`. A `view` holder sees no add or
  edit buttons and the pages are the not-found page for them (the API refuses
  the writes independently).

## #160 Walls show the latest change first

Part of spec #158 (Display Attendance and Display Fleet). The devices list
(`GET /v1/devices`) puts the wall an admin created or changed most recently at
the top and the switched-off walls at the bottom, so the wall just touched is
where the admin looks. The screens keep the order the API returns.

- **Order:** switched-off walls last, then `updated_at` descending, then
  `created_at` descending, then name, then id as the final tie-breaker. The
  built-in walls follow the same rule and are not pinned. Walls carry an
  `updated_at`, backfilled from `created_at`, so before anyone changes anything
  the order is by creation.
- **What counts as a change** (stamps `updated_at`): creating the wall; any
  admin edit (`PATCH /v1/devices/:id`), including one that changes only its
  picks or sends nothing new, and one that changes only its running texts
  (they travel in that same request, see #162); switching it on or off;
  issuing a pairing link.
- **What does not:** a wall's own heartbeat (`last_seen_at`, written when its
  TV reads its content); a TV consuming its pairing link; the support and spare
  walls being created on demand; a formation disbanded or a unit switched off
  in Fleet Setting that drops a wall's pick.
- **Set by the routes, not by a hook.** Each admin act stamps `updated_at`
  explicitly. There is no automatic on-update behaviour, because the heartbeat
  updates the same row and a TV's own activity must never reorder the list.

## #161 Wall lists paged by the server

Part of spec #158. The Display Attendance and Display Fleet lists follow
ADR-0012 and ADR-0013 like the catalogues, the unit register and the access
screens. The add and edit dialog stays a dialog in this ticket (it moves to a
page in a later one).

- **Paged by the server.** `GET /v1/devices` answers
  `{ rows, total, page, pageSize }`, never the whole table. `kind` is required
  (`att` or `fleet` for these screens), and the caller must hold the grant on
  that kind's menu (403 otherwise): a holder of only Display Attendance never
  lists, or learns the IDs of, the fleet walls, and the reverse. A page past
  the end answers no rows and the true total. The first page arrives with the
  HTML, and the list still refreshes every 30 seconds so Online/Offline stays
  true.
- **URL state.** Search, filters, page and page size are in the URL of each
  list: a refresh, Back or a shared link returns to the same view. Defaults
  are omitted (the bare path is the default view), a malformed or unknown
  value falls back to its default, a page past the last clamps to the last
  page, and a change of search or filter returns to page 1. Page size is 5, 10
  or 25, default 10 (it was 5).
- **Search and Status.** The search matches a wall's name and its ID,
  case-insensitive, with `%`, `_` and `\` meaning themselves. Status
  (Aktif / Nonaktif) filters with "any of" and "none of" in the shared grammar
  (`status=in.inactive`); the applied filter shows as a pill with Hapus semua
  at the end of the row. The footer says which rows of how many are shown. The
  filters on Koneksi, Suara, Subjek, Layout and Tampilan kartu come with their
  own ticket.
- **Next ID.** A new wall's ID is suggested by the server, because the browser
  no longer holds the whole list: `GET /v1/devices/next-id?kind=` answers the
  kind's prefix, the highest number in use plus one, two digits at least
  (`DSP-F08`, `DSP-A100`), without filling gaps and `...01` when the kind has
  no wall yet. It needs the manage grant on the kind. The add dialog opens at
  once and fills the ID field from it; the admin can still change it to match
  the tag on the TV, and the create still refuses an ID already taken.
- **The add action** is in the page title, as on the other screens.

## #162 A wall and its running texts in one request

Part of spec #158 (Display Attendance and Display Fleet). A wall, its picks
and its running texts are written together or not at all. Before, saving wrote
the wall and then its running texts in a second request: if the second failed
the wall existed without its texts, and retrying a new wall was refused because
its ID was now taken.

- **One read.** `GET /v1/devices/:id` returns the wall (the list's row shape)
  with its own running texts in screen order, for the edit form. An empty list
  means the wall follows the master texts. An unknown id and a wall of a kind
  the caller's grants do not cover are the same 404 `device_not_found`, so the
  route does not reveal which walls exist. It is a read: it never stamps the
  wall.
- **One save.** `POST /v1/devices` and `PATCH /v1/devices/:id` accept
  `runTexts` (`{ text, color }` entries) and write the wall, its picks and its
  texts in one transaction. On a POST, absent or empty means no texts of its
  own. On a PATCH, absent keeps the texts and a list replaces them; `[]` hands
  the wall back to the master texts. Blank lines are dropped. A create refused
  for its ID (409 `device_exists`, 422 `reserved_id`) or its picks leaves no
  wall and no texts, and an existing wall's texts are never touched by a
  refused create, so the form can simply be sent again.
- **An edit of the texts alone stamps the wall** (it is a PATCH, which always
  stamps `updated_at`, see #160), so the wall moves up the list.
- **Removed.** `GET` and `PUT /v1/devices/:id/run-texts` are gone (the form was
  their only caller); they answer 404. The Running Text menu
  (`/v1/run-texts`) and what a wall displays (`/v1/display`) are untouched.
- **Refusals name their field.** A 422 `validation_failed` carries
  `issues[].field`: `id`, `name`, `rotateSeconds` (the dwell outside 3-600) or
  `unitIds` (a list's entries are named by the list: `unitIds/0` is
  `unitIds`). An ID or a name of only spaces is refused on `id` / `name`.
  Refusals of the route's own (`device_exists`, `reserved_id`,
  `units_required`, `unit_not_in_fleet_setting`, `fleet_not_found`,
  `device_locked`) carry their code and are placed on a field by the form.
- **The dialog** (until its page, #164) reads the wall with its texts in that
  one request before it opens, and saves in one request. Nothing is fetched
  after it opens.

## #163 Remaining wall filters

Part of spec #158. Both wall lists filter by Koneksi and, under Lainnya, by
Suara; Display Fleet adds Subjek and Layout (columns of its table) and Tampilan
kartu (under Lainnya). Every one offers "any of" and "none of", combines with
the others by AND, and is used at most once, like Status.

- **Koneksi** (`connection=in.online`, `in.offline`, `notin.online`...) is
  computed by the API, in the query, with the same three-minute window as the
  row's `online` flag and the badge: one constant
  (`DEVICE_ONLINE_WINDOW_SECONDS`) serves both. A wall is online when it is
  switched on and its last heartbeat is less than three minutes old, so a
  heartbeat of exactly three minutes ago is offline, and a switched-off wall or
  one never seen is offline however recent its last sign. The window is judged
  at each request, so the list's 30-second refresh drops a TV that went dark
  from an Online result on its own.
- **Suara** (`sound=in.yes`, `in.no`): whether the wall plays the timeline's
  sounds (Ya / Tidak).
- **Subjek** (`subject=in.fleet`, `in.unit`: Formasi / Unit), **Layout**
  (`layout=in.slideshow`, `monitor-2`, `monitor-4`) and **Tampilan kartu**
  (`cardLayout=in.overlay`, `identity`) are Display Fleet's own. They are
  declared per kind (`DEVICE_FILTER_FIELDS_OF_KIND`): sent with `kind=att`
  they fall back to absent, in the API and in the URL state, like any unknown
  parameter, so a hand-written Attendance link cannot narrow by them.
- The menu lists the table's columns first (Status, Koneksi, and on Fleet
  Subjek and Layout) and then Lainnya (Suara, and on Fleet Tampilan kartu).
  A malformed value, or an operator the field does not take, is ignored.

## #164 The wall form on its own pages

Part of spec #158. Adding and editing a wall moves from the dialog to its own
page on both menus, as ADR-0015 (amended 2026-12-12) allows for a form that has
outgrown its dialog: `/display-attendance/new`, `/display-attendance/:id/edit`,
`/display-fleet/new` and `/display-fleet/:id/edit`. The dialog form is gone;
the pairing-link and delete dialogs stay dialogs on the list.

- **Ready at first paint.** The route prefetches the wall with its running
  texts (edit), or the suggested ID (add), and on Display Fleet the formations
  and the unit options, so the page waits once, behind its own loading
  skeleton. The suggested ID is still the admin's to change to match the tag on
  the TV; it is fixed once the wall exists.
- **Opening.** Tambah sits in the page title of each list; Tambah and the Edit
  row action navigate (the button shows its pending state) and carry the list
  as it stands (search, filters, page) as `returnTo`. An unknown id, a wall of
  the other menu, and a holder of only `view` get the not-found page.
- **Fields, in today's order and under today's rules.** ID, the locked note,
  Tampilkan (subject), Tipe display (layout), Tampilan kartu, Baris per slide,
  the unit picker or the formation picker, the dwell, the name, the running
  texts, sound and Aktif. A built-in wall's form is locked (dwell, card layout,
  slide grid, running texts, sound and Aktif; name and picks fixed, with the
  note). Switching the subject starts the other mode's picks over; the
  formation search, Pilih semua / Kosongkan and a monitor's order controls stay;
  the dwell help still spells out how long one turn of the wall takes; a saved
  unit pick Fleet Setting no longer offers shows by its saved code and is
  dropped on save.
- **Errors on their fields.** Pressing Save marks every wrong field and
  focuses the first, in the order ID, units, dwell, name. The ID is required
  when adding. A unit wall needs a unit Fleet Setting still offers. The dwell
  is a whole number from 3 to 600 seconds, by the form as well as the API. The
  name is required on Display Attendance; on Display Fleet an empty name is
  filled as before ("Fleet X", "Fleet X +2", "Unit DT-01 +1"), and it is
  required only when there is nothing to name the wall after (no pick on a
  formation wall). A field's error clears when that field changes.
- **The API's refusals on the field.** `device_exists` (409) and `reserved_id`
  on the ID, `units_required` and `unit_not_in_fleet_setting` on the unit
  picker, `fleet_not_found` on the formation picker, and a 422
  `validation_failed` issue on the field it names (`id`, `name`,
  `rotateSeconds`, `unitIds`). Everything else (403, 5xx, a network failure,
  `device_locked`, `subject_mismatch`, `unit_wall_slideshow_only`,
  `slide_grid_built_in_only`, which the form never causes) is a toast with
  everything typed kept.
- **Save never gets stuck.** The button is disabled and says Menyimpan only
  while the request runs; a failed request re-enables it. The wall, its picks
  and its running texts go in one request (see #162).
- **Returns.** Save and Cancel return to the list as it was (replace, not
  push). A new wall returns to the list too; pairing stays a row action. Cancel
  with unsaved changes asks first, in a dialog.
- **The guard.** While the form differs from what it opened on, the browser
  asks before a refresh or a closed tab. A form changed and changed back is
  clean, a clean form never prompts, and the listener is removed before the
  post-save navigation.

## #169 Monitoring FTW: server paging and URL state

Part of spec #166. Monitoring FTW (`/fit-to-work`) is paged by the server and
keeps its view in the URL, as the other migrated lists do (ADR-0012,
ADR-0013). This ticket carries the tracer bullet: the one query, search,
Tanggal and Shift, the register's people columns, the strip, the empty state
and the export. The other filters, the column sorts and the final history
cleanup follow in their own tickets.

- **Default view is "now".** The bare path is today in the upload half the site
  is in now (Shift 1 before noon, Shift 2 from noon). Both are written
  relative in the URL and resolved by the API against the site's local time,
  so a link opened tomorrow afternoon still means "this afternoon" and a
  laptop with a wrong clock cannot show the wrong day.
- **Tanggal** is always present (default `today`), with the presets
  `today`, `yesterday`, `last.7`, `last.30`, one day or a range of at most 62
  days. Its x returns it to Hari ini; `all` is refused. A reversed or longer
  range is `422 invalid_range` on the API, and the date editor refuses it with
  "Maksimal 62 hari" first.
- **Shift** defaults to the current upload half, shown as "Shift N · sekarang";
  choosing both halves writes `shift=all`, the explicit every half. The half
  comes from the send time, or from the roster's shift for an unfiled FTW.
- **One query.** The page, its total, the export and the empty state's count
  read the same SQL: the range's readings joined with `UNION ALL` to the
  unfiled FTWs (rostered `D` or `N`, obliged by the wall's rule, no reading
  that date; a late reading is not unfiled). The late flag, the half and the
  category group are SQL expressions; search, order, `LIMIT`/`OFFSET` and the
  count run in the database. A department- or self-scoped account is limited
  on the page, the total, the strip and the export.
- **Order.** Tidak Boleh Bekerja, Istirahat, Dapat Bekerja, then unfiled
  FTWs; inside each the newest upload first, then name. Lateness is a flag on
  the send time, not a promotion.
- **Search** matches the name shown and the NIK. Name, company, department,
  position and mess come from the register when it holds the NIK, else the
  reading's own text, so a column and a filter will always agree.
- **The strip** (7 days, up to the row's own date) marks Dapat Bekerja `ok`,
  any other reading or an unfiled day `bad`, and a day with neither `na`. It
  is read for the page's people only.
- **Empty states.** When the half chosen by the clock is the only reason the
  list is empty, the response carries `totalAllHalves` and the screen offers
  "Tampilkan semua shift (n)", which writes `shift=all`. Any other empty list
  is the ordinary "no results".
- **Paging.** 5, 10 or 25 rows (default 10), the footer says which of how
  many. No automatic refresh: the list does not reshuffle while it is read;
  Sync and the refetch on returning to the tab stay.
- **Export** sits at the right end of the search row and writes every matching
  row in the list's order, people columns from the register; its file name
  says its dates (`ftw-<from>[-sd-<to>].xlsx`).
- **History.** `/fit-to-work/history` redirects into the list: `?nik=X` to
  `/fit-to-work?q=X&date=last.30&shift=all`, the bare path to the same without
  `q`. Lihat semua opens that view.
- **One category grouping**, in `packages/contracts` (`ftwCategoryOf`): the
  query, the export and the badge read it.
- **Options.** `GET /v1/master/:kind/options` for `departemen`, `jabatan` and
  `mess` also opens with `fit-to-work` view, for the filters that follow.

## #171 Monitoring FTW: column sort

Part of spec #166. Tidur, Tanggal and Jam kirim sort the whole result on the
server (ADR-0012, amendment of 2026-12-14); the sort lives in the URL as
`sort=<column>.<asc|desc>` with the columns `sleep`, `date` and `sentAt`.

- **First click:** Tidur shortest first (`sleep.asc`); Tanggal and Jam kirim
  latest first (`date.desc`, `sentAt.desc`). A second click reverses, a third
  returns to the colour order, which is never written to the URL. A click on
  another column starts that column at its own first direction.
- **Gaps and ties.** Rows with no send time sit at the end whichever way
  Jam kirim points; unfiled FTWs, which have no sleep reading, sit at the end
  of a Tidur sort the same way. Name (then NIK and date) breaks every tie.
- **Paging.** A sort change returns to page 1; the sort applies to the whole
  result, so the shortest sleeper on page 4 is found.
- **Export** follows the sort, in the list's order.
- **Malformed.** An unknown column or direction falls back to the colour order.
- The headers show the active direction with `aria-sort` and an arrow.

## #192 Status Unit list

Part of spec #191. Status Unit (`/unit-status`) is paged by the server and
keeps its view in the URL, as the other migrated lists do (ADR-0012,
ADR-0013). The other pills and the Update terakhir sort are under #193, the
drawer's address under #194 and the Ubah Status dialog under #195, below.

- **Default view.** Every active unit, no filter, 10 rows (5, 10 or 25). The
  first page arrives with the HTML. Search, the Status pill, page and page size
  are in the URL; a malformed value reads as its default and a page past the
  last lands on the last. A change of search or filter returns to page 1.
- **Order.** Breakdown, then standby, then ready, each by unit code. The rank
  is one definition in `packages/contracts`.
- **Search** matches the unit code, its model · brand and its location.
- **Status** (any of / none of Breakdown, Standby, Ready) replaces the four
  buttons Semua, Ready, Breakdown, Standby.
- **Footer.** Which rows of how many, and how many of the whole filtered set
  are ready, broken down and standing by. It used to count the broken-down
  units of the whole register whatever the list showed.
- **Data per** is the time the server read the data, in site time. It used to
  be the browser's clock when the page was opened.
- **Empty states.** A search or filter that leaves nothing says so and offers
  to clear them.
- **The phone is unchanged.** It keeps reading the unpaged list and each unit's
  history; the web's paged list is a route beside them.

## #193 Status Unit pills and the Update terakhir sort

Part of spec #191, on top of _#192 Status Unit list_.

- **Jenis Unit** and **Kelas Unit** (any of / none of) choose from the unit
  type and unit class catalogues' active entries. `unit-status` view opens those
  two selection lists; no catalogue grant is widened.
- **Peran** (any of / none of), under Lainnya. **Formasi**: the unit leads or
  hauls for a formation, active or not. **Support**: a support unit that is in
  no formation. **Tanpa fleet**: in no formation and not support. Every unit has
  exactly one of the three.
- **Update terakhir** sorts by the unit's latest status change: newest first on
  the first click, oldest first on the second, the default order on the third.
  Units that never changed come last both ways; equal times are read by unit
  code. The sort is in the URL, returns to page 1, and stays when the search or
  a filter changes. The column shows the date at site: a change at 01:30 WITA
  on the 16th reads the 16th, not the UTC 15th.

## #194 Status Unit history drawer

Part of spec #191. A unit's history drawer has an address that can be shared.

- **Address.** Riwayat writes `unit=<code>` into the URL, replacing the history
  entry. The drawer opens for that unit whether or not it is on the page or
  matches the filters, and arrives with the HTML when the link names it.
- **Closing.** Only its close button and Escape close it, and remove `unit`.
  Back leaves the screen. With a filter or menu popover, or the status dialog,
  open over the drawer, Escape closes that first and the drawer the next time.
- **The list stays usable.** The drawer no longer lays a scrim over the screen:
  search, filters, paging, another row's Riwayat and Ubah Status work while it
  is open, and none of them closes it. It used to close on a click outside. On
  a wide screen the list makes room for it.
- **After a status change** the open drawer shows the new status and history
  line with the list and its counts.
- **Unknown or inactive unit.** The code leaves the URL and no drawer opens;
  the list is shown as the rest of the URL says.

## #195 Status Unit: Ubah Status

Part of spec #191. The Ubah Status dialog follows the form standard (ADR-0015).

- **Only real changes are recorded** (behaviour change). A status equal to the
  unit's current one is refused, by the dialog and by the API, on the Status
  field. It used to be accepted with a reason and added a history line that
  changed nothing, which moved "since when". Two saves of the same change at
  once record one.
- **Refusals land on their fields.** Simpan is always pressable; pressing it
  marks a blank Alasan and an unchanged Status. A unit someone else changed
  while the dialog was open is refused by the API on Status.
- **The save never gets stuck.** Simpan reads "Menyimpan…" only while the
  request runs. After a failure it is usable again and the reason is kept.
- **After a save** the list, its counts and an open drawer are refreshed, and
  the toast names the unit, even when it has left the filtered list.
- **View only** reads the list and every history, with no Ubah Status.

## Kiosk access

**A kiosk admits two kinds of viewer, because it has two.** A wall-mounted TV
logs in as nobody: it carries the device cookie a pairing link minted, and that
is all it will ever have. A person checking the same wall from their desk
carries a session instead.

- `/display/*` is served to **either** credential; a request with neither is
  redirected to the login page carrying `?next=`, exactly like any other route.
  Admitting only the device cookie made every human visit a redirect to a login
  page that could not help — signing in produced a session, and a session was
  what the check refused.
- The presence check in `apps/web/proxy.ts` is user experience, not the
  boundary. Every kiosk endpoint re-decides independently: a person still needs
  the menu's `view` grant, and a device is still refused on any write and on any
  route not marked `allowDevice`.
- **The user session is resolved before the device session.** Signing a
  _low-privileged_ account into a paired TV's own browser therefore darkens that
  screen — the session wins, fails the grant check, and the device cookie beside
  it is never consulted. Pair TVs, and leave them logged out.

## Fingerprint monitoring

**Goal:** an outage on any of the ~58 fingerprint machines is visible within
about a minute, on a TV, without asking another team.

**Pain point:** when a machine dies, nobody knows until workers pile up at a
gate unable to tap. Nakula's tables cannot answer the question honestly —
`tbl_finger_last_seen` records the last _tap_ (activity, not reachability) and
`tbl_finger_log_error` logs only ping failures, from an external agent that
runs intermittently.

### Machine registry (Mesin Fingerprint) — shipped

- The registry is **owned by universe-app**, not read from Nakula: menu
  `mesin-fingerprint` in the Master group with full CRUD over name, IP, and an
  active flag, seeded with the 58 machines in use across three subnets
  (179.x at KM 31, 150.x workshops/port/mess, 109.x FAS/TF).
- **The IP is the machine's identity** and is unique — it is what a probe will
  dial, so two rows on one address would be probed twice and reported as two
  machines. A duplicate is a 409, a malformed address a 422. Validation runs
  after trimming, so an address pasted from a spreadsheet is accepted.
- Deactivating beats deleting for a machine that is merely unplugged: the row
  keeps its identity and drops out of probing and off the wall.
- The page carries the registry and nothing else. A pairing panel was built
  here and then removed at the owner's request — kiosk access is a person's
  session now, not a second device to administer (see _Kiosk access_ above).
- The list shows the paired **printer's IP**, not its name: the address is
  what a technician pings, and what the site's `netcheck.sh` prints beside the
  machine.
- Rows can be **ticked** (per row, or every row on the page), as in the unit
  registry. With `manage`, a selection can be **activated, deactivated or
  deleted** at once (`POST /v1/fingerprint-machines/bulk-active` and
  `/bulk-delete`, up to 200 ids). Nothing holds a foreign key to a machine, so
  a bulk delete never refuses part of a selection.

### Network check (Ping) — shipped

- A **Ping** button opens a dialog that checks the ticked machines, or every
  active machine when none is ticked. It answers "which booth is the
  problem?" the way `netcheck.sh` did from a shell on the server.
- Per machine: ICMP ping (`ping -c 2 -W 1`), TCP to its SOAP port (normally 80) and to 4370. Per paired printer: ICMP ping and TCP to its port (normally
  9100). **Each check is shown on its own**: a machine that drops ICMP but
  answers 4370 is healthy, and one verdict would hide that.
- One request per machine (`POST /v1/fingerprint-machines/:id/netcheck`), six
  in flight from the dialog, so rows fill in as they answer. Problems sort to
  the top, with a "mesin bermasalah: x dari y" count and a problems-only
  filter.
- Allowed with `view` on `mesin-fingerprint`: the check writes nothing. It does
  **not** touch the prober's online/offline. The wall keeps its debounced
  reading, and this is a person asking the hardware right now.
- Without the `ping` binary on the server, ping reads **n/a**, never a
  failure. The API image installs `iputils-ping`.

### Reachability probing — shipped

- Machines are ZKTeco-compatible (Solution X100-C) and answer **TCP on port
  4370**. A connect-and-close probe is the reachability signal; no ZK
  handshake, so the probe cannot contend with whatever collects taps into
  Nakula. Ping is the wrong test — at least one machine blocks ICMP while
  accepting 4370.
- A background loop (not a timeline stage — monitoring is continuous, not
  deadline-driven) probes every active machine every **30 s** and records
  `online`, `last_seen_at`, `checked_at`, `status_since`. A machine flips
  offline only after two consecutive misses, so one dropped packet does not
  flash red on a wall-mounted TV. The kiosk polls on the same 30 s cadence, so
  an outage reaches the wall in about a minute and a half at worst.
- **The printer is half of the booth** (owner, 2026-10-10). A machine answering
  beside a dead printer records the tap and never prints the slip, yet the
  registry page and the wall both called it "online" — only the Ping dialog
  could tell. So the same cycle also checks each **active printer paired with
  an active machine**, with the same columns and the same two-miss debounce —
  by **ICMP ping only**. The first version opened and closed the printer's raw
  port (9100) every 30 s; that night most booth printers took their slips
  without printing them, having printed the day before, so the port is left
  to the slips. No `ping` on the server leaves a printer unchecked rather than
  calling it dead.
- **A booth's health** is one verdict, computed in the API
  (`modules/fingerprint/model.ts`) and shown the same on the registry page and the
  wall: **Siap** (machine and printer both answer), **Offline** (machine
  down), **Printer mati** (printer down), **Printer nonaktif** (printer
  switched off in the registry — tickets are never sent to it) and **Tanpa
  printer** (none paired), plus **Belum dicek** for a machine or printer not
  yet probed — a device's reading starts as "not answering", so before its
  first probe it was called dead (2026-10-10). Anything but Siap is pinned under "Perlu
  Perhatian", with the printer's address on the card when it is the printer
  that is wrong, and counted as **Bermasalah** in the header.
- The registry page filters by the same verdict (**Kesiapan**): Siap,
  Bermasalah (semua), or one problem — Mesin offline, Printer mati, Tanpa /
  nonaktif printer, Belum dicek. A dead machine and a dead printer stay
  separate choices because they send a technician to different devices; any
  readiness choice leaves inactive machines out, since they are not probed.
- The kiosk reads those stored rows; the request path opens no sockets, the
  same principle as never querying an external source from a request path.
- **Probes are pooled, not fired all at once.** Measured on site: the slower
  machines answer a lone connect in ~1.2 s, but fifty-eight simultaneous
  connects pushed them past a 3 s timeout and reported four reachable machines
  as offline. `PROBE_CONCURRENCY` (10) and a 5 s timeout removed the false
  alarms; a full cycle takes ~3.4 s, far inside its interval. A monitoring wall
  that cries wolf is worse than one that answers a second later.

## Live capture and muster tickets — shipped, rolling out in stages

**Goal:** a person taps at a Universe booth and a ticket prints before they
step away — proof of attendance for everyone, and the unit, bus, fleet and area
for everyone who has one.

**Pain point:** the periodic pull reaches a tap in about a minute and a half on
thirty-odd machines. That is fine for a board and useless for a queue at a
printer. ShiftCorner prints within a second, but only on machines paired with a
printer (33 of the 57 active machines), only inside hard-coded windows, and it
loses every tap made while its connection is down.

### What the spike proved (2026-09-12, dev machine 192.168.1.2)

- **The session must be authenticated.** The machine answers `CMD_CONNECT` with
  `CMD_ACK_UNAUTH` (2005). `CMD_AUTH` (1102) carrying pyzk's commkey — derived
  from comm key `0` and the session id — is accepted (2000). `node-zklib` never
  checks that reply, so an unauthenticated session looks healthy and simply
  never receives an event. `zk-attendance-sdk` surfaces the error but does not
  authenticate either; the handshake is ours, about fifteen lines.
- **The device must be enabled before listening** (caobo171/node-zklib#26):
  `enableDevice()` then `getRealTimeLogs()`. With both, a tap at 18:49:41
  arrived as an event at 18:49:42.
- **Listening does not block counting.** `getInfo` from a second connection
  succeeded 5 of 5 times while a live connection was held for 150 s, so the
  periodic pull stays as the safety net.

### What running it proved (2026-09-13 and 14)

- **A scheduled window holds a booth for a muster.** Opened 04:30:51, closed
  05:59:54, one session, nothing pressed: `[listen] jendela tutup — 1 sesi
dibuka, 0 gagal, 1 ditutup`.
- **The latency is what it promised.** A tap the machine clocked at 05:02:41
  was recorded at 05:02:42.
- **Listening and pulling share a machine.** 240 `getInfo` calls ran at a
  thirty-second cadence while a live session was held, with a single
  `ECONNREFUSED` — about 0.4%, and it cost nothing: the pull only asks for a
  count and the next cycle succeeded. The live session was untouched.
- **A slip reaches paper.** ESC/POS to a printer on port 9100, accepted in 6 ms
  and printed, then the whole path again from a real tap.
- Still unproven: sixteen connections held together for ninety minutes. There
  is one development machine, so this waits for the hardware.

### Two clock mistakes, both found by the owner rather than by a test

Recorded because the same shape will happen again. `parseHexToTime` builds
`new Date(year, month, day, hour, ...)` — _local_ components — so the machine's
wall clock is what the **local** getters return. Reading it as UTC shifted every
stored tap by this process's offset, and a 21:11 tap was written down as 13:11.
Separately, the Live tab printed the received time straight from its ISO text,
putting 13:53 beside a machine clock reading 21:53 on the one screen whose job
is comparing those two numbers.

Both unit tests were green while the code was wrong, because each test
constructed its `Date` the same wrong way the code read it. A test written by
whoever wrote the code is blind in the same place; what caught these was a
person holding a wall clock against a screen.

### Device guard

- **`enableDevice` is allowed; nothing else is** (owner, 2026-09-13). It changes
  device state but deletes nothing — it returns the machine to accepting
  fingerprints. `disableDevice`, `clearAttendanceLog`, `deleteUser` and every
  clear/delete command stay undeclared and rejected by the read-only guard.

### Machines and printers

- **New machines, used by Universe only** (owner, 2026-09-13). They are not in
  `tbl_m_absen_to_finger`, so ShiftCorner never listens to them and no person
  receives two tickets for one tap.
- **Rolled out in stages, not all at once** (owner, 2026-09-14): two machines
  first, then more. Sixteen is where it is going, not where it starts — and
  since sixteen held sessions is the one thing the spike could not prove, the
  staging is also how that gets proven, a few machines at a time.
- **Printers are master data of their own** (owner, 2026-09-13): name and IP,
  with the same create/edit/deactivate treatment as the fingerprint machines.
- **A finger machine is paired with at most one printer, and a printer with at
  most one machine.** ShiftCorner's pairing table has 33 pairs and 33 distinct
  printers — none shared — so one-to-one is the shape the site already runs.
  The printer name is printed on the ticket. ESC/POS over TCP port 9100.
- **"Active" is a machine's only switch** (owner, 2026-10-10). An active
  machine gets everything: probed and shown on the walls, its log pulled, and
  listened to live during the muster window (which sends `enableDevice` and
  prints tickets) or by hand. An inactive machine is ignored entirely — not
  probed, not pulled, not listened to, not listed on the tap monitor.
  Universe cannot see which machines ShiftCorner listens to, so a machine
  ShiftCorner still drives must stay inactive here.
  - This replaced two narrower flags, "operator booth" (which machines are
    pulled) and "Universe only" (which may be listened to). Three switches let
    a machine be monitored but not collected, or collected but not heard, and
    every muster needed them toggled in step by hand. The migration kept a
    machine active only if it was all three; every other one starts
    inactive.

### When it listens and when it prints (day shift; night is +12 h)

| Stage            | Time  | Behaviour                                                                 |
| ---------------- | ----- | ------------------------------------------------------------------------- |
| `finger-ingest`  | 04:30 | Listening opens on every active machine; test slip to every booth printer |
| `finger-in`      | 05:25 | First finger closes; a later first tap is **late**                        |
| `spare-validate` | 05:26 | Allocation runs and is **final**                                          |
| `finger-second`  | 05:28 | Spare tickets start printing                                              |

A spare's repeat tap before 05:28 is recorded and prints nothing, even if the
allocation has already finished (owner, 2026-09-13).

### Listening outside the schedule, and the live log

- **Live listening never touches a production machine** (owner, 2026-09-13).
  Listening sends `enableDevice`, which changes device state, and production
  machines are ShiftCorner's. Scheduled and manual listening both run on every
  **active** machine and nothing else (owner, 2026-10-10), so a machine
  ShiftCorner still drives stays inactive in Universe.
- **Listening follows the timeline by default** (owner, 2026-09-13): it opens at
  `finger-ingest` and stays open through the gap between the two fingers until
  `bus-depart` plus the collection grace. It does not disconnect for the three
  minutes between 05:25 and 05:28 — those taps are still recorded.
- **A manual listen exists for testing** (owner, 2026-09-13). An admin picks
  machines one at a time and starts listening. Only active machines can be
  chosen; an inactive one is not offered, and the server refuses it.
- **A manual listen runs until someone presses stop** (owner, 2026-09-13). To
  keep a forgotten session visible, the screen shows every active listen with
  who started it and since when, and a server restart ends every manual
  session rather than resuming it.
- **The live log is a tab on the tap monitoring screen.** The server holds the
  connections and records each event; the tab refreshes every few seconds, the
  same polling every other monitoring screen uses. No WebSocket or SSE — the
  application has none today, and a testing log does not justify the first.
- Starting and stopping a listen needs `manage` access to the monitoring menu;
  reading the log needs `view`.

### Who gets a ticket

**Everyone who taps gets a ticket as proof of attendance.** Allocation fields —
fleet, unit, bus, area — are filled only for a person who has a unit
(owner, 2026-09-13).

| Person                                        | When          | Ticket                                |
| --------------------------------------------- | ------------- | ------------------------------------- |
| Standing operator, FTW passed, on time        | first finger  | Full                                  |
| Standing operator, FTW not yet in, on time    | first finger  | No allocation fields                  |
| Standing operator, FTW failed or late upload  | any tap       | No allocation fields; never allocated |
| Standing operator, unit on a non-FTW unit     | first finger  | Not judged on FTW                     |
| Standing operator, tapped after 05:25         | any tap       | No allocation fields; not allocated   |
| Fleet setting not filled when they tap        | any tap       | No allocation fields                  |
| Spare                                         | first finger  | **No ticket**; tap recorded           |
| Spare, allocated                              | second finger | Full; time is the **first** tap       |
| Spare, not allocated                          | second finger | No allocation fields                  |
| Spare who skipped first finger                | any tap       | No allocation fields; not allocated   |
| Standing operator whose unit is not allocated | as a spare    | As a spare: waits for second finger   |
| Employee whose status is not `aktif`          | any tap       | No allocation fields; never allocated |

- **A plan seat reaches paper only if the board is about that unit** (owner,
  2026-09-15): active, not broken down, and in a formation or crewed as
  support. Standby units qualify. An operator whose unit does not is a spare
  for the ticket, as he already is for the board — Alif Zainuddin's slip read
  DT4084 while DT4084 was broken down and in no formation.
- **An employee who is not `aktif` gets no allocation fields** from the plan or
  from a board generated before the status changed. The wall of people owing
  FTW leaves them out too. The slip carries no operator kind at all since the
  format change of 2026-09-15.

- **FTW passes only on `FTW aman` and `Dapat Bekerja` together** (≥ 330 minutes
  of sleep, the category savera assigns), uploaded before `ftw-deadline`. This
  is the rule `modules/readiness/model.ts` already enforces; unchanged.
- **The attendance time is always the person's first tap of the shift.** That is
  why a spare taps twice.
- **A second tap prints again only when something on the slip changed for the
  person** — the unit, the FTW category, the spare ride, the notices. Two things
  are left out of that comparison because neither is news to the person holding
  the first slip: which booth printed it (trial, 2026-09-14), and the arrival
  time (trial, 2026-09-21). Every machine stamps a tap with its own clock and the
  clocks disagree: Mesin 18 ran about ten seconds fast, so Onesimus
  Balalembang's later tap at Mesin 20 read as earlier, became his first tap, and
  printed a second slip five seconds different and otherwise identical. A
  corrected arrival that matters — one that turns late into on time — changes
  the seat or the verdict, and those still reprint. The stored slip keeps the
  arrival it was printed with.

### What the slip says

The owner's format of 2026-09-15, on a 32-column roll:

```
PT UNGGUL DINAMIKA UTAMA            (centred, bold)
SITE PROJECT INDEXIM                (centred, bold)
--------------------------------
NIK            : 501241775
NAMA           : Ruben Lottong
JABATAN        : Operator OHT
DEPARTEMEN     : MINING OPERATION
UNIT           : DT4027
NO BUS         : RBU26
FLEET          : EX4012
AREA           : PANEL EAST - UTARA BAWAH
NAMA PRINTER   : MESIN 31 KM 31
JAM ABSEN      : 2026-09-15 17:12:04
STATUS         : IN
FTW            : Dapat Bekerja      (bold)
--------------------------------
LOKASI BERBAHAYA                    (bold)
KASTURI BAWAH, KASTURI ATAS
--------------------------------
BAHAYA FATIGUE MENULAR              (centred)
SESUAI APLIKASI                     (centred)
--------------------------------
Dicetak UNIVERSE                    (centred, small font)
```

- **No title, no operator kind, no thank-you lines.** BUKTI ABSEN MASUK,
  JENIS OPERATOR and the three closing sentences were removed. The kind is
  still stored with the slip, for the Tiket menu's filter.
- **The last line is always `Dicetak UNIVERSE`** (owner, 2026-11-02),
  centred under the closing rule in the printer's small font (Font B), so a
  slip from UNIVERSE is never taken for one from ShiftCorner. A thermal roll
  has no watermark layer; this stamp is the watermark. The booth test slip
  does not carry it. Slips stored before keep their old preview text, but a
  reprint of one carries the stamp.
- **FTW sits in the field column, bold.** A category too long for the roll
  ("Istirahat Minimal 1 Jam") breaks at a word and hangs under the value.
  Nothing uploaded reads "Belum Upload".
- **UNIT reads SPARE for an operator who got no unit** (owner, 2026-09-15),
  standing or spare, whatever the reason: FTW not yet uploaded, failed or
  rest, a late upload or tap, no vacancy, no matching SIMPER. The FTW line
  says which. An operator here is an `aktif` employee in a position that is
  allocated. Everybody else — a standby employee, a mechanic who tapped —
  reads `-`, as does a slip stored before the rule. NO BUS, FLEET and AREA
  stay `-` either way.
- **There is no late tolerance** (owner, 2026-09-15). A tap after the
  finger-in deadline or an upload after the FTW deadline is not allocated by
  the board; an admin places the person by hand.
- **Somebody the board never considers prints at once** (2026-09-15) — a
  mechanic, a standby employee, anybody not `aktif` in an allocated
  position. The full-scenario print test found them held to the second
  finger, waiting for an allocation that is never made for them.
- **A SPARE slip names the spare bus** (owner, 2026-09-15). Fleet Setting
  carries the spare pool's ride as rows of their own — `SPARE | PARKIRAN
KASTURI | SPARE | RBU26`: unit and fleet cells read SPARE, the area is
  where the spare buses wait, the bus must be a transport unit. At most two
  rows, one area between them; a file writing more, or a second area, is
  refused. Every import replaces the last one's rows, since the yard swaps
  the buses between shifts. The board copies them when it is built, so an
  import for the next shift changes nothing for the one under way. The slip
  prints `NO BUS : RBU26/RBU27`, `FLEET : -` and the area on every UNIT
  SPARE; a seat prints its own ride, and `UNIT : -` rides nothing.
- **Fleet Spare is a built-in wall and a pinned entry, like Fleet Support**
  (owner, 2026-09-15). The Display menu always carries a `fleet-spare` screen
  — created on its own, fixed in all but its dwell, never deleted — showing
  one group of spares, each with photo, tap and FTW badge, under the spare
  area and buses. No other screen shows the spare pool. Fleet Setting pins a
  read-only "Fleet spare" row with the area and buses the last import set.
- **Who is on it: the shift's operators whom no other wall shows on a unit**
  (owner, 2026-09-18). From the changeover, the whole spare pool, tapped or
  not; once `spare-validate` has built the board, only the spares it left
  without a unit — the ones it seated are on their own fleet's wall. One rule
  covers both: everybody the roster puts on the shift (`aktif`, in an
  allocatable position, the document in force) less everybody on a unit of
  the line-up the walls are showing, which is the plan before the board and
  the board after. Every operator therefore stands on exactly one screen — a
  formation's, the support wall, or this one; on 2026-09-18 day that was 179
  on plan units and 151 here, the 330 on the roster. A standing operator
  whose unit is broken down, outside allocation or held by a shift partner
  today lands here too, which is also where the engine looks for them.

  It replaced reading the slips (2026-09-15), which showed only people who
  had already tapped and been handed paper saying SPARE: the wall stood empty
  at the changeover, when arriving spares most want to see where they stand,
  and after the board it said nothing about every spare who never tapped,
  though they are exactly as unallocated. Tapped spares lead, in tap order —
  the order a vacancy is offered in — then the rest by name, their finger
  badge reading "Belum Absen" and, past the gate, "Tidak Absen".

- **The slip reads taps and seats the way the board does** (2026-09-15):
  - **Every board is built from freshly derived readings.** `spare-validate`
    and the Actual tab's regenerate rebuild `finger_readings` from every tap
    first, and a tap heard live triggers a rebuild within seconds. Readings
    used to be rebuilt only when a pull stored something new, so a tap heard
    live just before the gate — or a whole morning with the pull down — was on
    the slip and missing from the board.
  - **An OUT the pull recorded is not an arrival** on the slip either, as it
    is not in the reading; a live-only tap still counts as one.
  - **A board seat prints as the board has it**, the engine's and an admin's
    alike. The board judged when it was built; judging again at the booth
    could only disagree with the wall. Only a plan seat, before any board, is
    judged at the booth.
  - **A regenerated board keeps a spare on the vacancy his slip names**, if
    he is still ready and eligible, before refilling by tap order.
- **A seat an admin placed by hand always prints** (owner, 2026-09-15),
  whatever readiness says — even over a failed FTW. A hand placement is how a
  late person reaches a unit at all; judging it again printed SPARE while the
  wall showed him on the unit.
- **A plan seat needs the roster** (2026-09-15). An operator not rostered to
  the shift prints SPARE before the board as after it, since the board never
  considers him; and nothing holds his slip for the second finger.
- **Once the board exists, only the board seats anybody** (2026-09-15).
  Somebody it did not seat prints SPARE, whatever his plan says; the print
  test found a tap heard too late for the board printing a standing unit the
  board had already given to a spare holding a slip for it. An admin places
  him by hand.
- **A spare certain to get no unit prints at once** (owner, 2026-09-15): his
  FTW, judged as if the unit asked for it, is already a final no — Tidak Boleh
  Bekerja, Istirahat, uploaded late, or not uploaded once the FTW deadline has
  passed — and every unit in allocation that he holds a SIMPER for asks for
  FTW. The board seats a spare with a failed FTW on a unit that asks none, so
  while such a unit is within his SIMPERs his slip still waits for the second
  finger, as does a spare whose FTW may still arrive or pass.
- **A spare whose first finger is late prints at once** (2026-09-15). The
  board will not seat him, so waiting for the second finger only made him tap
  twice for the same SPARE.
- **A plan seat on a slip printed before the board asks what the board will
  ask** (2026-09-15): the unit's SIMPER held and in date, the department
  matching (`pairingRefusal`), and — when a partner on the same unit is
  rostered to the same shift — the board's own order: ready and eligible
  first, then **whoever already holds a slip naming the unit**, then the
  earlier tap, then NIK. An eligibility refusal prints SPARE. The slip rule is
  the owner's (2026-09-15): a partner who tapped first but was ready only later
  (his FTW arrived after) does not take a unit already handed to the other on
  paper, on the slip or on the board. A failed print counts as handed.
- **The partner who loses the unit is a spare, and his slip waits for the
  second finger** (owner, 2026-10-11). He used to be handed SPARE at the first
  finger: on 2026-10-11 day, operator A tapped after his partner B, was handed
  SPARE, took it as final and left — while the board then put him on another
  unit he never came back to collect. Now, like every spare, his first tap is
  recorded and nothing prints; he taps again after `finger-second` and gets
  whatever the board found him. Only losing to a partner does this — failing
  the unit's own eligibility (SIMPER, department) or an FTW not yet in still
  prints SPARE at once, as before. The ticket's kind stays TETAP.
- **FTW reads `-` for somebody who owes no filing** and has none: the
  fit-to-work wall's own test (aktif, allocated position, a SIMPER on a unit
  that asks for FTW). An upload is printed whoever made it. An upload that
  arrived late still prints its category; the UNIT line says SPARE.
- **The provisional fleet wall shows `aktif` employees only**, as the board
  and the slip do.
- **Safety messages close the slip, centred, at most two**, each wrapped on its
  own. The wall still shows every active one. Locations stay capped at eight.
- A section with nothing set prints neither its heading nor its rule.
- A reprint renders the stored fields in the current format.

### Filling in a unit later

- Allocation is final. A late person reaches a unit only through a **manual
  placement by an admin**, which the Actual tab already allows.
- After a manual placement, or after the fleet setting is filled, the person
  **taps again** and a full ticket prints. Tickets never print on their own.
- **A repeat tap prints only when the ticket's contents changed** — a unit that
  is now filled, say. The same contents print nothing (owner, 2026-09-13).

### Manual placement of someone who failed FTW

- **Allowed, with a warning, and recorded** (owner, 2026-09-13) — shipped.
  Every manual placement writes a row to `fleet_placements`: the unit, the
  person or the vacancy, who made it and when, and both verdicts as they read
  at that moment rather than as they read later. The name is copied rather than
  joined, so a deleted account still answers "who".
- **The two kinds of override are not alike.** Lateness a supervisor decides on
  their own judgement; a failed or missing FTW on a unit that asks for one is
  refused by the server until it is confirmed, and the screen asks in those
  words before sending the confirmation. The verdict is judged again at the
  moment of the placement rather than trusted from the screen.

### Ticket contents and where each field comes from

- **Two sources, by when the ticket prints.** A standing operator's
  first-finger ticket prints before the board exists, so it reads the
  **standing plan**: the unit held in `fleet_plan_slots`, with bus, fleet and
  area from that unit and the fleet setting. Every later ticket — spares at the
  second finger, anyone after a manual placement — reads the **generated
  board** (`fleet_actual_slots`).
- **The plan is printed as it stands** (owner, 2026-09-13). Making unit status
  final — breakdown, standby, who holds what — is the admin's job when the
  fleet setting is imported at shift start (04:00). The ticket does not second-
  guess it.

The fields below are the generated board's; a first-finger ticket takes the
same fields from the plan.

| Field                | Source                                                     |
| -------------------- | ---------------------------------------------------------- |
| NIK, name            | `employees`                                                |
| Position, department | `positions.name`, `departments.name`                       |
| Unit                 | `units.code` of the seated slot                            |
| Bus                  | `fleet_actual_slots.transport_code`                        |
| Fleet                | `fleet_actual_fleets.leader_code`; support units have none |
| Area                 | `fleet_actual_slots.work_area`                             |
| Printer name         | the booth's paired printer                                 |
| Attendance time      | first tap of the shift                                     |
| Status               | IN                                                         |

### The attendance wall shows the scan as a ticket — shipped

The attendance TV stopped being a list of who has not arrived (owner,
2026-09-19). It now shows **the person who just scanned**, as one large card:
photograph, name, NIK, **Status IN**, the clock-in time to the second, the
**FTW category**, the **shift**, and the **unit, area and bus** their slip
printed. It states facts and **judges none** — no Hadir / Terlambat: whether
a tap was on time is the Attendance menu's question, not the booth's. A value
the records do not hold reads "-". The TV's device-name chip is not shown here.
Every word on it is Indonesian (owner, 2026-09-19): the screen is titled
**Display Absensi** with the shift in the line beneath, and the machine's
IN / OUT reads **Masuk / Keluar**. FTW is coloured as the Fit to Work page
colours its badge — Dapat Bekerja green, Istirahat yellow, Tidak Boleh Bekerja
red, no filing an uncoloured dash — and a SPARE unit is yellow.
The card is design option A, "Split Signal" (owner, 2026-09-19): a cyan
identity panel with the photograph on the left; name, NIK and status pill,
then the check-in time, then a grid of FTW (two columns), unit, shift, area
and bus on the right.

- **Both sources, merged.** Live-session taps (about 1 s) and pulled taps
  (about 90 s, every booth machine) for the running shift — from its
  `shift-start` gate, the same boundary every wall turns on. A tap both saw is
  one ticket, keyed on machine + NIK + machine time, and placed at whichever
  moment we first learned of it.
- **Anyone in the register**, rostered or not. Taps by NIKs we do not carry
  are dropped.
- **Status** is IN, or OUT when a pulled tap recorded that direction; a live
  tap carries none and reads IN, as the slip does.
- **FTW** is savera's sleep category from `ftw_readings` for the shift's date,
  as the fleet wall reads it.
- **Unit, area and bus** are what the slip printed — the seat, or _SPARE_ with
  the spare pool's buses and where they wait, or a dash — found by the rule the
  listener files slips under (the tap's own date and half of the day). No slip,
  and all three read "-".
- **The queue.** The screen polls every 2 s and takes new scans in the order
  they reached us. Each ticket holds the screen for **3 s**; with nobody
  waiting, **the last ticket stays up**. Opening the screen shows only the
  latest scan rather than replaying the shift. A person already on the glass or
  in line is not queued again, so a double press is one ticket.
- **A rush gives way** (owner, 2026-09-19). At most **20** tickets wait — a
  minute behind. Past that the oldest are skipped and the card says
  _+N lainnya_, so the screen never looks as if it showed everyone when it did
  not.
- **Photos** come from `GET /v1/attendance/display/photo/:nik`, which serves
  only people who scanned during the running shift — the fleet wall's rule,
  drawn around this wall — so a paired TV cannot walk the register.
- The previous endpoint, `GET /v1/attendance/display`, is **kept until the new
  screen has run a muster**, as the way back; nothing calls it now.

### When the printer fails

- The tap is recorded as attendance regardless.
- The ticket is retried for about 60 s, then marked for a manual reprint on the
  monitoring screen. Nothing prints unattended after the person has left
  (owner, 2026-09-13).
- **A reprint picks its printer** (owner, 2026-10-10). Cetak ulang opens a
  dialog defaulting to the printer the slip first went to; any active printer
  can be chosen instead (`GET /v1/tickets/printers`, readable with the Tiket
  grant), and the ticket then records the printer its paper last went to. A
  chosen printer that is missing or switched off is refused
  (`printer_not_found`). Raised during the 2026-10-10 night muster, when only
  Mesin 20's printer produced paper.
- **"Tercetak" means the connection closed cleanly** (2026-10-10). The send
  used `node:net` and `destroy()`ed the socket in the write callback; under
  Bun that callback fires before the bytes have left, and destroying there
  drops whatever is queued — on a site radio link, possibly the whole slip.
  It now uses `Bun.connect`: every byte written, `flush()`, a FIN, and waiting
  for the printer to close (3 s grace). Measured on loopback with 64 KB:
  `node:net` lost data 25/25, this none.
- **A test slip at every booth when the first finger opens** (owner,
  2026-10-10). At `finger-ingest`, beside opening the listen, every active
  printer paired with an active machine is sent a short slip — "TES PRINTER —
  BUKAN TIKET", the machine, the printer's address, the shift and time — once,
  with no minute of retries, so the crew sees paper before the queue does. The
  result is a `printer-test` notification: green with the count, or red naming
  the booths whose slip could not be sent. Skipped while `TICKET_PRINTING` is
  off. It knows the same as a ticket does — that the bytes were handed over —
  so paper coming out is still the crew's to see.
- **The same test by hand, from Mesin Printer** (owner, 2026-10-10), to check
  printers before the timeline opens or a new printer before it is paired.
  "Tes cetak" on a row sends one printer a slip; "Tes cetak semua" sends every
  active printer one after a confirmation. The slip reads "Manual" and names
  the printer (and its machine, or "-"). Inactive printers are never sent to.
  The answer comes back on screen — a toast when all went out, otherwise the
  printers that failed with their reason — and no notification is written
  (`POST /v1/printers/test`, `manage` on Mesin Printer).

### Open questions

- **Nakula is no longer read** (owner, 2026-09-14). `modules/readiness/derive-readings.ts` writes
  `finger_readings` directly, the finger-ingest stage only listens, and the
  manual Sync button rebuilds from the taps we hold. The comparison tab and the
  shadow table went with the parallel run they belonged to.
- **Coverage is the thing to watch now, and it is thin.** 330–355 operators tap
  each day across 25–29 machines; Universe listens to two or three. Everyone who
  taps somewhere else has no attendance in this system, so the board will seat
  only the people who reached a Universe booth. That is acceptable while the
  trial runs on a laptop and production still runs the previous branch against
  Nakula — and it is the reason the machine rollout, not the code, is what
  decides when this can be deployed.
- **The "Tap mentah" tab stays until the machine rollout is done** (owner,
  2026-09-14). The Live tab shows only what lands while a listen session is
  open: no in/out direction, no three-day history, no export. While Universe
  hears two machines of sixteen, raw taps are the only place a tap outside the
  scheduled window is visible. When the fleet is fully paired, the tab goes and
  the Excel export moves to Attendance. `device_taps` itself stays either way —
  `modules/readiness/derive-readings.ts` reads it to build `finger_readings`.

## Operations Center — shipped

**Goal:** one page that says whether the application is healthy and whether
this shift's muster is running, without reading a server log (owner,
2026-10-02, after a reference page from another site).

- **Opened with its own password, outside roles and menus** (owner,
  2026-10-02). Not a menu slug and not an account: one shared password, kept
  only as an argon2id hash in `OPS_PASSWORD_HASH`. Unset, the page does not
  exist — every `/v1/ops` route answers 404. Its session is its own (Redis
  `ops-session:`, cookie `universe_ops`, SameSite=Strict, twelve hours, never
  sliding) and opens nothing else; a user or device session does not open it
  either.
- **Guessing is bounded.** Five attempts per client address per fifteen
  minutes, and the attempt is **counted before the password is checked**, in
  one atomic step with its expiry (security review, 2026-10-02): counting
  afterwards let a burst of parallel guesses all read "no failures yet". A
  success clears the count. At most four argon2 checks run at once; the rest
  queue. Failed and refused logins, and each new session, are logged with
  the address (never the password).
- **Rotating the password ends every session** opened with the old one at
  once: a session holds a digest of the hash it was opened under. The address is the socket's, or the
  last `X-Forwarded-For` entry when `TRUST_PROXY=true` (the deploy, where only
  Caddy publishes a port).
- **Read-only.** Nothing on the page changes data. It polls every 15 s.
- **A failed poll never blanks the page.** The last answer stays up, marked
  "Gagal memuat ulang — menampilkan data terakhir" (announced politely to
  screen readers) with the freshness dot gone amber, and every "… lalu" age
  keeps counting on the browser's clock from the server's last moment, so a
  dead feed cannot go on saying _baru saja_. With nothing to show yet, the
  error offers _Coba lagi_. A session that runs out under an open page
  returns to the password form with "Sesi berakhir, masukkan password lagi";
  _Keluar_ drops the cached answer first, so it returns to the plain form.
- **What it shows:**
  - infrastructure: Postgres, Redis, the three storage directories, the
    scheduler's last tick and the prober's last probe — a heartbeat older
    than its own cadence reads as stalled;
  - API, last 60 minutes: requests, 4xx and 5xx, error rate, average and
    slowest duration, per minute (charts) and per route pattern;
  - the muster: every timeline stage on **the date of the muster it belongs
    to** — yesterday's for a night shift still under way after midnight —
    whether the scheduler claimed it, how its last run ended, and
    _Terlewat_ for a stage whose time has come and which never fired, a
    failed run's note shown whole; plus readings, slips and the running
    shift's board, read from its `spare-validate` stage: built at HH:MM,
    not due yet, failed (with the run's note), missed, or not scheduled —
    never a bare "none yet" that hides which;
  - devices: every TV with its heartbeat, fingerprint machines online and the
    offline ones by name, printers, and the booths this API process is
    listening to;
  - **every signed-in user of the last 24 hours** (owner, 2026-10-02, chose
    this over counts): name, role, browser, last route and its status, when,
    and their request and error counts. **Never their NIK or address**
    (owner, 2026-10-02): a user is told apart by name and role, and only
    devices — fingerprint machines, booths — are shown with an IP;
  - one alert feed: server errors and stage runs that failed or refused (both
    red), and amber/red notifications in the bell's own wording, so a failed
    board says why; and the scheduler's own log for yesterday and
    today.
- **Kept in Redis, a day at most.** Request counters are per-minute hashes
  (25 h), user activity expires 24 h after a user's last request, stage runs
  three days. Nothing is written to Postgres for it.
- **Never a message, never a body.** A server error is listed by its error's
  _name_; a stage run by the scheduler's own sentence. A driver's message
  routinely carries a connection string, and the full error stays in the
  server log. No request body or header beyond the user agent is kept.
- **Not counted:** `/health` (the container probe would drown everything),
  `/openapi`, and the Operations Center's own polling. A request with a
  method outside GET/POST/PUT/PATCH/DELETE/HEAD is counted as `OTHER`: the
  method is the one part of a label a client writes, and an open set let
  anyone mint labels without bound.
- **Never cached:** every `/v1/ops` response is `Cache-Control: no-store`.
- **Known limits.** Over plain HTTP the password and its cookie cross the
  network in the clear — the same gap as every login here until TLS lands
  (README → _Not done yet_). The lockout is per client address, so it is
  only as good as Caddy's view of that address (see `docs/deploy.md`).
- **Deferred:** request metrics for longer than a day, push alerts, and
  mobile-upload monitoring (there is no mobile client yet).

## Integration API — shipped

**Goal:** another service on the site network reads the employee register —
with SIMPER codes and photos — without a person's account and without
reaching into the database (owner, 2026-10-09). What that service does with it
is its own business; Universe provides the read.

- **A service is its own kind of caller.** Not a user (no role, no password,
  no session that expires) and not a display. It is registered under
  **Integrasi API** (menu `integrations`, Superadmin by default) and given a
  token `uvk_…` — 32 random bytes — **shown once**; only its sha256 is kept.
  Lost means revoked and re-issued. Revoking stamps rather than deletes, takes
  effect on the next request, and frees the name.
- **A token works between two dates** (owner, 2026-10-09), picked on date
  pickers: _Berlaku dari_ (today unless changed) and _Berlaku sampai_, or
  _Tanpa batas_. Both are site calendar dates, inclusive, compared with the
  site's own date (`localDate`, WITA) — `valid_from` / `valid_until`, null
  end = never. Before the start: 401 `token_not_yet_valid`; after the end:
  401 `token_expired` — their own codes, so a service can tell "not yet" or
  "ask for an extension" from "not our token". An end before the start, or
  already past, is refused 422. The list shows the range and warns two weeks
  ahead (_Habis N hari lagi_, _Hari terakhir_), _Mulai N hari lagi_ before
  the start, _Kedaluwarsa_ after. **Ganti token** issues a new token for the
  same client with new dates — shown once, `no-store` — and the old one stops
  on the next request, with name, scopes and addresses kept. Changing the
  dates alone, and keeping the token, is an edit (below); new dates bring an
  expired token back.
- **The client list** follows the list standards (ADR-0012, ADR-0013): paged
  by the server (`GET /v1/integration-clients` answers `{ rows, total, page,
pageSize }`, 5/10/25, default 10, no unbounded mode), its search, Status
  and page in the URL, its first page in the HTML, footer "x–y of N".
  - **Order:** revoked last, then most recently updated, most recently
    created, name, id. A client carries an updated timestamp, backfilled from
    its creation and stamped by create, edit, token rotation
    edit and revoke. A service's
    own reads (`last_used_at`) never stamp it, so the list is not reshuffled
    by traffic.
  - **Search** matches the client's name.
  - **Status filter** (any of / none of): _Aktif_, _Segera habis_,
    _Terjadwal_, _Kedaluwarsa_, _Dicabut_, judged against the site date
    (`localDate`, WITA) in the query: revoked when revoked, whatever its
    dates; otherwise _Terjadwal_ before `valid_from`, _Kedaluwarsa_ after
    `valid_until`, _Segera habis_ when `valid_until` is at most
    `INTEGRATION_ENDING_WINDOW_DAYS` (14) days away, the last day included,
    and _Aktif_ otherwise. The list's badge reads the same constant, so the
    filter and the badge never disagree.
- **Adding a client has its own page**, `/integrations/new` (ADR-0015, as
  amended 2026-12-12), for `integrations:manage` only. The list's **Tambah
  Klien** passes the list's address as `returnTo`; the page holds the name,
  the access (one checkbox per scope, listing its endpoints, none ticked at
  the start), the addresses and the dates (the rules above). **Buat is enabled
  from the start**: pressed with something missing, it marks the name, the
  access group or the dates on their own fields and focuses the first. The
  API's refusals land on their field too: `name_taken` and `invalid_name` on
  the name, `invalid_ip` on the addresses, `invalid_date`, `invalid_range`
  and `already_ended` on the dates; a 403, a 5xx or a network failure is a
  toast and nothing typed is lost. After creating, the page swaps to the
  **token panel**: the token (shown once), Salin (with the selection fallback
  for plain http) and the `Authorization: Bearer` usage. The browser asks
  before a refresh or a closed tab while the token is on screen (and while
  the form holds unsaved input); **Sudah saya salin** returns to the list as
  it was, and the token is dropped from the page and the client's mutation
  cache. Cancel returns there too, asking first when the form is dirty. The
  add dialog and the token dialog for a new client are gone; **Ganti token**
  keeps its own dialog and its own token dialog.
- **A client can be edited**, on its own page `/integrations/[id]/edit`
  (ADR-0015; `integrations:manage` only, not-found for a `view` holder, an
  unknown id or a revoked client). It replaces the former **Ubah masa
  berlaku** dialog. The list's **Edit** row action (live clients only: a
  revoked client has none) passes the list's address as `returnTo`; the page
  is the add page's form, opened on the stored values, with the same field
  errors, return and unsaved-changes guard, and the token kept: it is never
  shown again and the page holds none. Saving returns to the list as it was.
  - **API.** `GET /v1/integration-clients/:id` serves the record (never the
    token or its hash) for the page's prefetch. `PATCH
/v1/integration-clients/:id` takes any of `name`, `scopes`, `allowedIps`,
    `validFrom`, `validUntil` (null = no end) and nothing else (any other body
    field is dropped, never written); the page sends only the fields that
    changed. Refused: 409 `already_revoked` (a revoked client stays dead),
    409 `name_taken` (a live client holds the name, whatever its case),
    422 `invalid_name`, 422 `invalid_ip`, no scope or an unknown one, and the
    date refusals (`invalid_date`, `invalid_range`, `already_ended`) **only
    when a date is sent** — so an expired client can be renamed without its
    past end being held against it. A start sent alone must still fall before
    the end the client keeps. An edit that changes nothing writes, stamps and
    logs nothing.
  - **Access applies at once.** The scopes and addresses are read from the row
    on every integration request, so a widened or narrowed access, or a new
    address list, acts from the service's next request; so do new dates.
  - **Change log.** Every edit that changes something writes one
    `[integration]` server log line: the client (name and id), the acting
    account (name and id) and each changed field as `field: old → new` (the
    names on a rename, old and new lists for scopes and addresses, the dates).
    Values are written as JSON strings, so a name holding a line break cannot
    forge a second line. Never the token or its prefix.
- **The access column names the endpoints** a scope opens (owner,
  2026-10-09), not a description of them: `INTEGRATION_SCOPE_ENDPOINTS`.
- **Scopes over reads, not menus.** A client holds `INTEGRATION_SCOPES`
  (today only `employees:read`). A second service, or a second kind of read,
  is a new scope, given to an existing client or to a new one — the same
  mechanism (owner: flexible for services that come later).
- **Same network, optionally the same address.** A client may be limited to
  a list of IPs (empty = any). The address is read as the ops login reads it,
  so it relies on `TRUST_PROXY=true` behind the deploy's Caddy.
- **Bounded.** `INTEGRATION_RATE_PER_MINUTE` requests per client per minute
  (default 120); past it, 429 with `Retry-After` — so a sync written as a
  tight loop cannot crowd out the booths during a muster.
- **What goes out** (`GET /v1/integrations/employees`, `/employees/:nik`): NIK,
  name, company, department, position, status, join date, SIMPER codes held
  (`skills`, by name), and the photo as `{ url, version }` or null.
  **Nothing else** — mess, phone, emergency contact, medical notes, blood
  type, MCU and the SIMPER card number stay in. Paged by NIK
  (`page`, `limit` ≤ 500, default 100), filterable by `status` and `q`
  (NIK or name). Every status is returned unless `status` is given.
- **Photos** (`/employees/:nik/photo`) need the same token. `version` changes
  exactly when the photo does; it is also the ETag, so a request with
  `If-None-Match` — strong, weak, a list, or `*` — answers 304 without
  reading the file. Served `nosniff`.
- **Every read and refusal is logged** (security review, 2026-10-09): the
  client's name, the path and the address, never the token or the query
  string. Addresses are compared in one spelling (IPv6 canonicalised, mapped
  IPv4 unmapped), and the allow-list is a second lock behind the token — it
  is only as good as Caddy being the API's sole way in. The token response is
  `Cache-Control: no-store`. If Redis is down, integration reads fail closed
  (500) rather than run without a budget.
- **Deferred:** `updatedSince`. The register now has `updated_at`, stamped by
  an admin's edits only (see _Employee register_); the other writers of the
  employee row (NIK rename, organisation changes, the induction hold's status
  flips) do not stamp it, so it is not yet a complete change feed and a sync
  built on it would silently miss those. Until then a service re-reads the
  pages and re-fetches photos only when `version` moves. Consumer guide:
  `docs/integration-api.md`.

## #314 Integrasi API: the client admin in the envelope

The admin routes of **Integrasi API** (`/v1/integration-clients/*`, menu
`integrations`) take the shape of the other migrated modules (spec #310, #247).
This section supersedes the list shape, the statuses and the answers stated
for them above; the screens, the Status rules, the dates and the token's life
are unchanged. The web follows in #247's web phase, so the screens are broken
on `development` until then. The public API (`/v1/integrations/*`) is not
touched here.

- **Routes and access.** List and detail are `view` on `integrations`; create,
  edit, **Ganti token** (`POST /:id/rotate`) and revoke (`POST /:id/revoke`)
  are `manage`. A session that holds neither is a 403, no session a 401, and a
  device session is refused by the access check. There is no delete route:
  revoking stamps rather than deletes.
- **The list.** `GET /v1/integration-clients/` answers `{ data, meta }` in the
  envelope, `meta` being `{ page, limit, totalCount }`. Query: `page`,
  `perPage` (at most 100, default 10), `search` (the name), `sort` (`recent`,
  the default, or `name`), `sortDirection`, and `filter[status]` as
  `in.<status,...>` or `notin.<status,...>` over `active`, `ending`,
  `scheduled`, `expired`, `revoked`. The default order is unchanged (revoked
  last, then the latest change, the latest creation, name, id). An unknown
  filter key or an unreadable status is a 400, an unknown `sort` a 422; a page
  past the end answers no rows and the true total.
- **The detail.** `GET /v1/integration-clients/:id` answers the client, a
  revoked one included, never its token or its hash; an id that matches no
  client is a 404 `integration_client_not_found`, one that is no uuid a 422.
- **What the answers carry.** Create answers 201 and rotate 200, each with the
  client and its `token` in `data` and `Cache-Control: no-store`: the one time
  a token is shown. Edit and revoke answer 200 with `data: null`, so the page
  reads the client back through the detail route.
- **The statuses that move.** A name a live client holds (`name_taken`) and a
  client already revoked (`already_revoked`, on edit, rotate and revoke) are
  422, no longer 409. A blank name (`invalid_name`), an address that is not an
  IP (`invalid_ip`), a date that is no real day (`invalid_date`) and an end
  before the start (`invalid_range`) are 400, no longer 422. An end already
  past (`already_ended`) stays 422. Every refusal names the field at fault in
  `errors[]` (`name`, `allowedIps`, the date's own field, `validUntil`, `id`),
  where the date refusals carried a top-level `field` before. A body the
  schema refuses (no scope, an unknown scope, a date that is not
  `YYYY-MM-DD`, too long a name, more than 50 addresses) is a 422
  `validation_failed`.
- **Writes.** An edit runs in one transaction with the client's row locked and
  writes and stamps only what changed, so an edit that changes nothing leaves
  the client where it stands in the list. Each edit that changes something is
  one structured log line (`integration client edited`) with the client, the
  acting account and each changed field's old and new value, never the token or
  its prefix; this replaces the `[integration]` console line described above.
  Rotating sets the new dates and clears the last use; revoking stamps who and
  when, and two revokes at once cannot both succeed.
- **Scopes.** A request names its scopes through a written-out union with a
  check against `INTEGRATION_SCOPES`, so an edit that leaves the scopes out
  never hands the client the first one. Addresses are kept in one spelling and
  without repeats.

## #313 Integration API: refusals thrown, success unchanged

**Goal:** the public integration API is built to the API rules without FMS
noticing (spec #310). A success answer is byte for byte what it was: the bare
employee, the page `{ data, page, limit, total }`, the query `page`, `limit`,
`status` and `q` with its bounds and defaults, the photo's ETag, 304 and cache
headers.

- **What changes** is the body of an error: every refusal now also carries
  `status` (the HTTP status) and `success: false`, and `data: null` (a 422 keeps
  its `errors`). The `code`, the `message` and the HTTP status of 401
  (`unauthenticated`, `token_not_yet_valid`, `token_expired`), 403 (`forbidden`,
  `ip_not_allowed`), 404 (`not_found`) and 429 (`rate_limited`, with
  `Retry-After`) do not change, nor does their order: identity, then
  permission, then the budget.
- **Logging.** Each read and each refusal is a structured log line with a fixed
  message and the client, method, path and address as fields: never the token
  and never the query string.
- **The document** handed to other teams
  (`docs/openapi/integration-api.openapi.json`, `docs/integration-api.md`) is
  regenerated and says every error carries `status` and `success`.
- **Phone contract:** none of these routes is called by the phone. **External
  contract:** FMS sees only the added error fields.

## Mobile app — operator and Pengawas screens built

**Goal:** the people a muster is about can see where they stand without
walking to a wall, and the people who run it can watch it from the pit
(owner, 2026-10-17). Two audiences: the operator (role **User**) and the
**Pengawas Lapangan**. **The phone has no Superadmin screens, and no
Dashboard.** Both were built (S6 and S7, below) and later removed in the
mobile repository (found 2026-12-12, #137). Running the muster, placing by
hand, managing accounts and the Dashboard stay on the web.

- **One client, two homes, chosen by role name** (the mobile repository's
  decision, found 2026-12-12, #137). The app signs in with
  `Authorization: Bearer` against the same session store as the web. It
  offers only the roles named **User** and **Pengawas Lapangan** (case and
  spaces ignored), and a session acting as a role whose first word is
  "Pengawas" ("Pengawas Lapangan", not "Pengawasan") gets the Pengawas home;
  any other gets the operator's. Grants still decide what the API answers: a
  Pengawas whose role lacks `scan-id` sees the Scan tab, but the API refuses
  the card and the phone keeps no cards for scanning without signal. The cost
  of choosing by name: renaming either role on the Roles screen moves its
  accounts to another home, or out of the app's choice.
- **A person with several roles** (see _Accounts and roles_) chooses as on the
  web: with two app roles the login asks **Masuk sebagai…** and Profil
  switches through `POST /v1/auth/switch-role`. An account with one app role
  that is not its default (a Superadmin who is also Pengawas Lapangan) is
  switched to it; an account with none (a Superadmin only) stays on its
  default and gets the operator home, which reads its own NIK.
- **The app judges nothing.** Readiness, eligibility, the board and the slip
  come from the API exactly as the walls and the booth printer get them.
  A phone that worked a seat out for itself would one day disagree with the
  paper in the same hand.
- **Configuration stays on the web.** Imports, master data, Fleet Setting and
  timeline edits are not on the phone. A spreadsheet upload or a retimed gate
  at 05:20 is the wrong thing to do one-handed in the pit.

### User (operator) — read only, scope `self`

Operators may not carry a phone while working, so the app is read **before
the shift** and **afterwards as history**. During the muster the phone is
already handed in, and that is accepted.

- **Unit saya hari ini.** The question it answers is _am I a holder or a
  spare, and why_, so nobody has to guess (owner, 2026-10-17).
  - **Before `spare-validate`** it shows the plan, labelled as provisional
    ("Rencana, belum final"), the same wording a wall uses for its line-up:
    - _Pegangan unit X_: holds a PLAN seat on a unit the board is about, and is
      rostered to this shift.
    - _Pegangan unit X, tapi unit **breakdown**: kamu SPARE_.
    - _Pegangan unit X, tapi unit **tidak masuk alokasi fleet**: kamu
      SPARE_: inactive, or in no formation and not support.
    - _Pegangan unit X, tapi **SIMPER** tidak berlaku untuk unit ini: kamu
      SPARE_.
    - _Pegangan unit X, **partner juga dijadwalkan shift ini**_: one of the
      two is seated when the board is built, the other becomes a spare. A
      warning, not a verdict.
    - _SPARE_: no PLAN seat.
    - _Tidak dijadwalkan_: the roster code for this shift is not `D`/`N`.
    - Nothing at all for a person allocation is not about (not `aktif`, or a
      position without `fleetAllocation`), exactly as the ID card holds
      nothing rather than SPARE.

    The reasons are the rules the board and the slip already apply
    (_Spares are offered in two tiers_, _Who gets a ticket_), surfaced rather
    than restated. The answer extends `seatOf` / `cardSeat` behind its own
    `self` route, so the app, the scanned card and the slip cannot disagree,
    and no operator needs `scan-id` to read their own seat.

  - **After `spare-validate`** it follows the ticket. A holder's seat shows as
    the board has it. A spare's seat is held until `finger-second`, as the
    slip is, and shows "SPARE, menunggu finger kedua" until then. A person
    with no seat on the board reads what their slip reads.
- **Status FTW hari ini**, plus history: verdict, category and upload time,
  judged by `modules/readiness/model.ts`. Late reads `late`, not `fail`.
- **Jadwal roster saya**: the month's codes from the document in force.
- **Riwayat kehadiran**: first IN per shift, and whether it beat `finger-in`.
- **Riwayat unit**: past seats from stored boards and slips.
- **Notifikasi** and **Profil**: department, position, SIMPER codes with expiry.

### Pengawas Lapangan — read only, scope `all`

A new role, seeded as rows like the other six. It needs no new menu. It
sees every formation (owner, 2026-10-17) and changes nothing.

- **Papan ACTUAL**: who holds which unit, per formation and Support and Spare,
  as configured in Fleet Setting and as the board decided. Read only.
- **Lihat status unit**: active, breakdown, standby, with history. Not
  editable (owner, 2026-10-17).
- **Laporan** and **Scan ID card** (camera, QR), which also works without
  signal from the cards kept on the phone (_The list for scanning offline_,
  under Scan ID Card).
- **Notifikasi**: "papan sudah dibuat, X unit kosong", as the person's own
  `board-built` notice (and `board-failed` when the board could not be built;
  _Notifications on the phone_).
- Grants: `view` on `fleet-allocation`, `unit-status`, `dashboard`, `report`,
  `scan-id`, `notifications`. `dashboard` opens the web's Dashboard only.

### Profile photo from the phone (owner, 2026-12-07)

Only a role with `employees` + `manage` could put a photo on an employee, so
the admin carried every one of the ~2000. An employee now sends their own from
the phone, and an admin looks at it before it is official: the SOP names no
fixed criteria, so the check is only that the photo is not odd and is really
that person. Decision: D17 in `apps/api/docs/design.md`.

- **A submission is not the photo.** `employees.photo_file_name` is what the
  walls, the ID card, the leaderboard, `/v1/me/photo` and the integration API
  read, and a submission never touches it. Only an approval writes it, so an
  unchecked photo cannot reach any of them.
- **While one waits, the current photo stays official** (owner). The employee
  sees "menunggu verifikasi" on Profil.
- **One waiting submission per person** (`employee_photo_submissions`, a
  partial unique index on `pending`). Sending another replaces it and removes
  its file. Rows of decided submissions stay as the audit trail
  (`reviewed_by`, `reviewed_at`, `reject_reason`).
- **Existing photos count as verified** (owner). Only photos sent through this
  flow are reviewed.
- **Who reviews** is a role holding `employees` + `manage`, narrowed by its
  scope as an employee edit is: a person outside it is a 404 on every route.
  No new menu and no new role. **An admin may decide their own photo** (owner,
  2026-12-07): the same grant can already put a photo on themselves through the
  direct upload below, so keeping them out of their own queue only blocked the
  lone admin. It is never anonymous: `reviewed_by` is the deciding account. An
  employee _without_ the grant still cannot decide anything (403).
- **An admin's direct upload** (`POST /v1/employees/:nik/photo`) is official at
  once. It withdraws the person's waiting submission and clears a refusal they
  had not yet answered, so a reason about a photo that is no longer the
  question does not come back on Profil. Approved rows stay as the audit trail.
  Deleting an employee removes the file that was waiting for them.
- **A refusal needs a reason** (1–300 characters, trimmed). The employee reads
  it on Profil, and is told through `photo-rejected`; an approval is
  `photo-approved`. Neither carries a shift.
- **Same file rules as the admin's upload** (`checkPhotoFile`): `image/*`,
  `.jpg`/`.jpeg`/`.png`/`.webp`, 5 MB, a generated name, and the bytes must
  begin like a JPEG, PNG or WebP: a page called `x.png` is refused rather than
  stored for the admin's browser. The file routes send `nosniff`.

| Route                                              | Who                    | What                                                                                                                                    |
| -------------------------------------------------- | ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /v1/me/photo`                                | the signed-in employee | multipart `file`; answers `{ photoSubmission }`                                                                                         |
| `GET /v1/me/photo/submission`                      | the signed-in employee | their own waiting file; 404 when none                                                                                                   |
| `GET /v1/me/profile`                               | the signed-in employee | `photoSubmission: { status: pending \| rejected, rejectReason, submittedAt } \| null`                                                   |
| `GET /v1/employees/photo-submissions`              | `employees` + `manage` | the queue (waiting: oldest first), with `total` for the badge; `?status=` pending (default), approved, rejected (history: newest first) |
| `GET /v1/employees/:nik/photo/submission`          | `employees` + `manage` | the file under review                                                                                                                   |
| `POST /v1/employees/:nik/photo/submission/approve` | `employees` + `manage` | the submission becomes the official photo; the old file is deleted                                                                      |
| `POST /v1/employees/:nik/photo/submission/reject`  | `employees` + `manage` | body `{ reason }`; the file is deleted                                                                                                  |

- **Web**: Employees → "Verifikasi Foto" (with the waiting count), a button
  beside "Tambah Karyawan" that opens a page of its own, `/employees/photos`
  (owner, 2026-12-07; first built as a dialog), with a way back to the list. It
  needs `employees` + `manage` (a page for anybody else is a 404). The queue
  is on the left and the current photo sits beside the new one. There is no checklist: the SOP
  has no fixed criteria, so the admin only looks that the photo is not odd and
  is really that person (owner, 2026-12-07). Approving needs nothing more;
  rejecting needs the reason.
- Code: `modules/notice/photos.ts`, `modules/notice/photo-submissions.ts`, the `/photo`
  routes in `modules/auth/me.ts`, `modules/notice/photo-decided.ts`. Web:
  `employee-photo-review.tsx`, `photo-review-rules.ts`. Tests:
  `modules/notice/test/photo-submissions.test.ts`, `modules/notice/test/push-text.test.ts`, web
  `photo-review-rules.test.ts`.
- Not built, on purpose: a rate limit on `POST /v1/me/photo` (the one-waiting
  rule already bounds the queue and the disk), and an image-content check (the
  SOP is a human's call).

### Notifications on the phone

- **The shared notification stays on the web bell.** `spare-validate` still
  writes it ("papan X butuh alokasi X") for every role that reads it there,
  Superadmin included. The phone reads only the person's own notices, so the
  Pengawas Lapangan is told there by `board-built` and `board-failed` (below).
- **The operator gets a personal one: which unit they take** (owner,
  2026-10-17), e.g. "Shift D: unit X, area Y, bus Z". It is per person, so
  it is a new table beside the shared one, with delivery state and device
  tokens. The shared table stays as it is (_Notifications_).
- **It never runs ahead of the slip** (owner, 2026-10-17):
  - a **holder** is told when `spare-validate` builds the board;
  - a **spare** is told at `finger-second`, when the slip would print. A push
    at 05:26 would name the unit two minutes before the paper does.
- **A manual placement after the board tells the person placed** (owner,
  2026-10-17), or the app goes on showing a seat that is no longer true.
- **Delivery is push**, through FCM on both platforms: FCM forwards an iOS
  token's message to APNs, so the API keeps one sender (owner, 2026-12-04).
  The in-app list is the same rows, so a push that never arrives is still
  read the next time the app opens.

#### The notices beyond the seat (owner, 2026-12-04)

The table stops being "about their own seat": it holds a person's notices in
general. Every one keeps the rules above: the list is the record and the
push a nudge; no seat is named ahead of the slip; a failure names a reason
from a closed list, never the error; a notice is written after the work that
caused it commits and can never fail it; each is written once (`dedupe_key`
per person and event); facts in `params`, the sentence composed at send time.
Only somebody with an active account is ever written to.

| Kind              | To whom                                             | When                                                                                                                                                                                    |
| ----------------- | --------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `plan-changed`    | the person whose PLAN pairing moved                 | after every PLAN write: a pairing made or cleared on the board, Reset, Generate. One per person per write, net of it (`assigned`, `released`, `source`).                                |
| `plan-reminder`   | everybody rostered `D`/`N` whom allocation is about | the `plan-notice` stage (19:00 for both shifts), about the **next start** of its shift: holder and unit, or spare, as "Unit saya" reads it; "belum final".                              |
| `simper-expiring` | the person, not `nonaktif`                          | a daily sweep at 07:00 of everybody 1–30 days from `simper_exp`, told once per mark (30, 7, 3, 1) and expiry date with the days left; a missed sweep catches up, a renewal starts over. |
| `roster-changed`  | the person corrected                                | a roster correction or its withdrawal, once per request, the days with `from → to`. Days already past are left out; today counts.                                                       |
| `finger-open`     | everybody rostered to the shift that day            | `finger-ingest` (04:30 / 16:30), operators and Pengawas alike, while the phone is still in hand.                                                                                        |
| `board-built`     | the Pengawas Lapangan                               | `spare-validate`, beside the shared `allocation-generated`: crewed, units, spares and the codes of the units left empty.                                                                |
| `board-failed`    | the Pengawas Lapangan                               | `spare-validate` refused or threw, beside `allocation-failed`, with its reason from `ALLOCATION_FAILURES`.                                                                              |
| `photo-approved`  | the person who sent the photo                       | an admin approved it (`POST .../photo/submission/approve`). No params.                                                                                                                  |
| `photo-rejected`  | the person who sent the photo                       | an admin refused it, with `reason` as the admin wrote it.                                                                                                                               |

- **Who is the Pengawas** for `board-built` and `board-failed` is a grant,
  not a role name: an active account with an employee NIK that holds,
  through its default role or an extra one, a role viewing
  `fleet-allocation` with scope `all` (owner, 2026-12-04, "role mana pun").
  A role that _manages_ it (Superadmin, Manpower) does not count by itself,
  and keeps the web bell; a role scoped to one department does not either.
  A Superadmin account that also holds Pengawas Lapangan is told.
- **A notice of no shift** (`plan-changed`, `simper-expiring`,
  `roster-changed`, `photo-approved`, `photo-rejected`) carries a null `shift`, and its `date` is the day it was
  written. `GET /v1/me/notifications` returns `shift: null` for it.
- **The push carries** `data { id, kind, date, shift, unit }`, strings, so
  the app can open the right screen and mark the right row read; `shift` is
  `""` for a notice of no shift. Android posts to channel `notices`, which
  the app creates; iOS is sent with `apns-priority: 10` and a sound.
- **One switch** on Profil, operator and Pengawas alike: on registers this
  phone (`POST /v1/me/push-devices`), off removes it. No setting on the
  server.

### What the API serves — built (stage 2, 2026-10-17)

The app's server side, before the app itself (`apps/api/docs/design.md` D13,
D14):

- **`GET /v1/me/shift`**: the coming shift for the caller's own NIK. That is
  the running shift if they are rostered to it, else the next one, so the
  evening before a day shift it is tomorrow's. It returns the phase (`plan`
  or `board`), the status (`holder`, `spare`, `off`, `not-allocated`), the
  reason (`employee-not-active` or `position-not-allocated` with
  `not-allocated`, naming which half of "allocatable" fails, 2026-12-01;
  `breakdown`, `not-in-fleet`, `ineligible` with the board's own
  sentence, `partner-rostered`, `no-plan-seat`, `awaiting-second-finger`,
  `not-seated`), the standing unit, the seat, today's FTW verdict and the
  first tap. Null when the timeline cannot say which shift is running.
  **`off` comes before `not-allocated`** (2026-12-01): not working today is
  true of anybody, and checking allocation first read "Masuk Shift D" to a
  standby operator, or a clerk, on their OFF day. A board seat still
  outranks the roster. A NIK the register does not hold has no roster, so it
  reads `off` too.
- **`GET /v1/me/seats?from&to`**: past board seats, two months at most,
  only for shifts before the running one. The running shift and anything
  after it are `/me/shift`'s, held as the slip is.
- **FTW and attendance history** are `GET /v1/me/fit-to-work?from&to` and
  `GET /v1/me/attendance?from&to` (2026-11-22): the web lists' own rows and
  shape, for the caller's NIK alone, two months at most, no menu needed. They
  include the shifts the person was rostered for and filed or tapped nothing.
  The Riwayat tabs read these, not the lists. The lists narrow by scope, so
  an account that sees a department or the site would download all of it to
  show one person (found by the mobile team). `GET /v1/fit-to-work` and
  `/v1/attendance` stay in the mobile spec until the app stops calling them.
  **Found while building the lists' use here (2026-10-17):** both answered
  every caller for everyone, whatever their scope. The `user` role could
  read the whole site's sleep and taps, and the `dept` roles every
  department's. Both are now scoped, with their exports. Admin and Manajer
  see their own department there, as they already did everywhere else.
- **Profile** is `GET /v1/employees/:nik`, already self-scoped.
- **`GET /v1/me/notifications`**, `POST …/:id/read`, `POST …/read-all`:
  the person's own notices that have come due.
- **`POST` / `DELETE /v1/me/push-devices`**: a phone's FCM token, five per
  account at most. Logout removes the phone it registered. A deactivated
  account, or one reset to the issued password, is not pushed to.
- **A regenerated board takes back what it no longer says**: a seat still
  waiting for the second finger is withdrawn unseen, and one already shown
  gets a `seat-removed` notice.
- **`GET /v1/mobile/version?platform=android`**, no session: minimum build,
  latest build, their names (`minimumVersionName`, `latestVersionName`, for
  "Versi 1.1 tersedia"), the latest APK's `downloadUrl` (relative,
  `/v1/mobile/releases/<id>/apk`), its `sha256`, `sizeBytes` and `notes`.
  Answered from the releases uploaded in Setting → Versi Android (see
  [App releases](#app-releases-setting--versi-android--shipped)); with none
  uploaded every field is null and the app requires nothing.
- **`GET /v1/mobile/releases/<id>/apk`**, no session: the APK, resumable
  (`Range` → 206). A withdrawn release is a 404.
- **Added for the redesign (owner, 2026-11-30)**:
  - `seat` on `/v1/me/shift` carries `className`, `typeName`, `unitKind`,
    `brandName` and `modelName` of its unit, each null where master data does
    not know the unit. The phone draws the unit's silhouette from `unitKind`
    and from nothing else.
  - `GET /v1/me/photo` serves the caller's own photo (the principal's NIK,
    never a parameter), and `/v1/me/profile` carries `photoUrl`
    (`/v1/me/photo?v=<file>`, null without one), as the id card does.
  - `gates.fingerIngest` (above) is sent on `/v1/me/shift` and the wall.
  - Not built, on purpose: the privacy and terms links, the help contact, and
    server-side notification preferences (the Notifikasi switch is the app's).
- **Pengawas Lapangan** is seeded with its six view grants. `db:bootstrap`
  adds it to an installation without touching the roles there.
- **Push** goes out through FCM once `FCM_SERVICE_ACCOUNT_FILE` names the
  Firebase service account key. Until then the notices are only in the app.
- **Added after the screen audit (2026-11-09)**, for designed states the API
  could not yet feed:
  - `/v1/me/shift` also says **how the seat came and went**: `boardAt`
    (when the board was last built), `seat.source` (`plan`, `spare`,
    `manual`) with `seat.placedAt` for a hand placement ("Final · manual
    05:41"), and `withdrawn` for a seat the person was told of and has
    lost: the unit, when, why (`regenerated` or `manual`, now recorded on
    each `seat-removed` notice), the time of the slip that named it, and
    the unit's last status change in the day before ("DT4023 dilaporkan
    breakdown 05:33"). It moves only when the notice comes due, so a seat
    given back to a spare is not said before the second finger.
  - **`GET /v1/me/profile`**: the caller's own department, position and
    company, needing no menu. The staff Profil reads it, since the
    Pengawas Lapangan has no `employees` grant and should not get one for
    this.
    It also carries the SIMPER card (`simperNo`, `simperTypeName`,
    `simperExp`) and the codes held (`skills`: name and the catalogue's
    description), sorted by name: the unit versatility the Profil "SIMPER"
    list shows (2026-11-10). One expiry for the card, as the register keeps
    it; the design's per-code dates all read that one date.

### The app — operator screens built (stage 3, 2026-10-18)

Built in `apps/mobile` at the time, now in the mobile repository (see
_Client stack_), translated screen for screen from the approved prototype and
its `DESIGN.md`. This round was the API
additions, the foundation and the operator; the rest follows.

- **Built:**
  - **Sign-in**: NIK and password, `transport: "bearer"`. The session id is
    kept in the app's private storage, out of backups and device transfer.
    The API's own sentence is shown for a refusal (wrong password,
    `first_login_on_site`, `too_many_attempts`). An account still on the
    issued password can go nowhere but the password change, or log out.
    A saved session the API no longer knows asks for login again; one that
    could not be checked offers a retry, not a login.
  - **Version gate** on every launch, before any session is read; a check
    that gets no answer blocks nobody.
  - **Screens from grants**: the bottom bar and the home were chosen from
    the menus the session holds. Since replaced by the choice by role name
    (top of this section): each home has a fixed bar.
  - **Operator**: Beranda (the unit, SPARE or the roster code at display
    size, with its status line), Unit saya (badge, reason, the two
    requirements, the timeline's gates as a rail), Jadwal (the month from
    the active roster documents), Kartu (the QR holds the NIK, the screen
    goes to full brightness), Riwayat (unit, FTW and taps over 30 days),
    Notifikasi (read one, read all), Profil (today's readiness, password,
    version, Keluar). Every time named on screen is the timeline's, sent by
    `/v1/me/shift` as `gates`.
- **API additions for it** (`apps/api/docs/design.md` D14):
  `GET /v1/timeline/runs` for the Superadmin's monitor (removed
  2026-12-17 with no client left, #236); the fleet wall's
  `GET /v1/fleet-allocation/actual/display` now also opens to the
  `fleet-allocation` menu, so Papan ACTUAL on the phone is the wall itself.
  That payload is the whole running shift with names and readiness, not
  scoped to a department, as the allocation screens are not: allocation is
  scoped to formations, and a person viewing a wall never is. It carries
  `gates` (the shift's seven gate times, as `/v1/me/shift` sends them) so
  the Beranda can draw the shift's timeline and say when a provisional
  line-up is due to become final, and each unit's `className` so it can
  count empty units per class.
- **Pengawas Lapangan, built (S5, 2026-10-19):** Beranda (crewed of total
  units, the empty ones, how many came from the spare pool, breakdowns from
  unit status), Papan ACTUAL with Semua / Kosong / Spare / Manual (the pool
  of spares as its own group, never counted as seats), Cari, Status unit with
  each unit's trail, and Scan ID: the camera reads the QR on the phone itself
  (ML Kit's bundled model, so a gate with no signal still reads a card), with
  the NIK typed by hand as the way that always works. A scan is read with the
  web scanner's own rules and looks, records nothing. The Superadmin got
  Papan (read only) and Scan ID with it (since removed, top of this section).
  The board and the units are re-read when the app comes back and every
  minute while it is in front.
- **Superadmin, built (S6, 2026-10-19), since removed** (top of this
  section); the record of what was built: Beranda (the next stage's time at
  display size, the heartbeat, "Perlu tindakan" for empty units; its top
  button is the profile, since the Superadmin's bar has none), **Isi** on an
  empty unit of Papan ACTUAL (the Actual tab's candidates and endpoint; an
  FTW that did not pass must be ticked as confirmed before the button opens,
  and the API records it by name; no regenerate button), **Akun** (search,
  reset password, deactivate) and the **timeline monitor** (each stage ran,
  was refused or is next; "scheduler mungkin berhenti" past two minutes
  without a heartbeat). The stages' notes are the scheduler's own sentences.
- **Dashboard and Laporan, built (S7, 2026-10-21):** for the Pengawas
  Lapangan and the Superadmin, each on Beranda only when the account holds
  its menu (`dashboard`, `report`). **The Dashboard has since been removed**
  (top of this section), and Laporan is now a tab of the Pengawas home; the
  rest is the record of what was built. The **Dashboard** read
  `/v1/dashboard`:
  fact cards (Sudah finger, FTW lolos, Unit terisi, Unit aktif), "Perlu
  perhatian" (empty units, FTW not filed, SIMPER expired or due) and the
  per-category operator counts, **no charts** (they stay on the web
  console). A section the API withholds for a missing grant is left out,
  never shown as zero, and a figure opens only a screen that lists exactly it
  (Unit terisi → Papan, Unit aktif → Status unit, empty units → Equipment No
  Operator). **Laporan** reads `/v1/reports/{kind}`: the five reports for a
  date and shift (opening on the running board's), each with its row count,
  each opening a searchable, view-only list; a report made from the board
  says "Papan belum dibuat" instead of a zero. The workbook download stays on
  the web.
- **Next:** push once the Firebase project exists, and iOS.
- **Decided while building:**
  - The NIK field takes digits only, as the prototype has it. An account
    that signs in with an email cannot use the app until the staff screens
    revisit it.
  - "Notifikasi HP" in Profil says push is not active yet rather than
    offering a switch that does nothing.
  - Android builds against SDK 37 (what Compose Multiplatform 1.12 needs) and
    targets 36.

### Client stack and distribution

- **Kotlin Multiplatform with Compose Multiplatform**, one codebase for
  Android and iOS (owner, 2026-10-17). It lives in **its own repository**
  (owner, 2026-11-25), built with Gradle; it began in `apps/mobile` here.
  This repo keeps only the API it calls, and no longer commits a mobile
  OpenAPI document (`openapi:mobile` and `mobile-openapi.ts` are gone); the
  mobile repository takes its spec from `/openapi`.
- **The API client is generated from `/openapi`**, which the `auth` macro
  keeps accurate for this purpose. `@universe/contracts` and the Eden types
  are TypeScript and do not reach Kotlin. The constants the app needs
  (menu slugs, roster codes) are mirrored or served by the API, decided in
  the plan.
- **Old builds stay in use.** Everything is under `/v1` so a build that is
  weeks old keeps working. A sideloaded app does not update itself, so it
  asks the API each time it opens (owner, 2026-10-17) and gets three
  answers back, all from the releases an admin uploads on the web (owner,
  2026-12-05), so a release needs neither a code change nor server access:
  - **minimum build**: below it, the app is blocked with "Versi ini sudah
    tidak didukung" and a download button;
  - **latest build**: above the minimum but older than this, a dismissable
    "Versi baru tersedia" with "Install" and "Ingatkan nanti";
  - **the APK** to download, which the app fetches and installs itself.
- **First release ships as build files, without store accounts** (owner,
  2026-10-17):
  - **Android**: a signed APK, downloaded from the installation's domain.
    No Play Console account is needed. FCM needs a Firebase project, which
    takes an ordinary Google account. **The signing key must be kept**: an
    APK signed with a new key cannot update the installed one, and every
    user would have to uninstall first.
  - **iOS**: there is no way to hand out an iOS build without the Apple
    Developer Program. A free Apple ID only installs from Xcode onto a
    connected device, the install expires after 7 days, and a free team
    cannot use push at all. So iOS starts on a few test devices from the
    Mac, without push. Rolling iOS out to users, and push on iOS, waits for
    the paid account (USD 99 a year; then TestFlight or ad hoc).

### App releases (Setting → Versi Android) — shipped

The owner's decisions (2026-12-05): releases are managed on the web, not in
server configuration; the APK is uploaded there too; the build number is read
from the APK, never typed; a release can be withdrawn; the app downloads and
installs the update itself. iOS is skipped for now. It lives as a tab in the
Setting menu, not a menu of its own, under the `setting` permission (view
lists, manage changes).

- **Upload.** An `.apk` of at most 100 MB (Cloudflare's request limit), with
  optional notes (shown on the phone) and a "Wajib update" box. The API reads
  `package`, `versionCode` and `versionName` from the APK's binary
  `AndroidManifest.xml` and keeps its size and SHA-256. Refused with 422: a
  file that is not an APK (`invalid_apk`), a build not newer than **every**
  release ever made, withdrawn and deleted ones included
  (`version_not_newer`), and a different package from the previous release
  (`package_mismatch`). A typed build that differs from the file would have
  every phone offered the same update forever, which is why it is read.
- **What the phones are told.** Latest = the newest active release. Minimum
  = the newest active release marked mandatory; none marked means none
  required. The tab shows both, computed the same way.
- **Withdraw / restore.** Withdrawing stops a release being offered or
  served, and the offer falls back to the previous active one; withdrawing the
  mandatory one lowers the minimum with it. Phones that already installed it
  keep it: a sideloaded app cannot be downgraded. Notes and "mandatory" can be
  edited at any time; the version and file cannot.
- **Delete file.** Only a withdrawn release, to free the disk. The row stays
  in the history, so its build number cannot be used again. A release without
  its file cannot be restored.
- **Not checked by the server: the signature.** An APK signed with another
  key (a debug build, a lost keystore) uploads fine and then fails to install
  over the app. The app checks this before calling the installer.
- **Google Play Protect asks first.** Before a sideloaded APK installs,
  Android shows "App scan recommended". The operator has to choose _More
  details → Install without scanning_. Nothing in UNIVERSE can skip this, so
  operators need to be told before the first update (found in the app's
  end-to-end test, 2026-12-06).

### Network: reaching the API from a phone

- **Cloudflare Tunnel to a domain** (owner, 2026-10-17). The on-premise
  server opens an outbound connection, so no port is opened on the site and
  the server's address is not published. Cloudflare terminates TLS, which
  also gives the web's Scan ID camera the secure origin it lacks today
  (`docs/deploy.md`). The alternatives are worse here: a forwarded public
  port publishes the server, and a VPN would mean a VPN app on every
  operator's phone.
- **The same egress carries push.** A server that can reach Cloudflare can
  reach FCM and APNs.
- **The client address must survive the tunnel.** Behind cloudflared, Caddy
  sees every request coming from cloudflared, and `X-Forwarded-For`'s last
  entry (`libs/client-ip.ts`) would be that one address. The Operations
  Center lockout would then lock everyone out at once, and the integration
  allow-list would admit everyone. So Caddy has two listeners, each writing
  `X-Forwarded-For` itself: the site one writes the peer, and the tunnel
  one, reachable only from cloudflared inside the compose network, writes
  `CF-Connecting-IP` and refuses a request without it (`deploy/Caddyfile`).
- **Everything is public: web, API, Operations Center** (owner, 2026-10-17).
  The reason is monitoring from outside the office, on leave included,
  without joining the site network. Integration API and display pairing are
  reachable too. Both already stand on their own: a token, plus an optional
  address allow-list, for the first; a single-use link for the second.
  No Cloudflare Access in front, because the app cannot get through it.
- **The domain is the only origin, on site as well.** The web bundle is built
  against `PUBLIC_ORIGIN`, and `COOKIE_SECURE` covers person and TV cookies
  alike. Once the origin is `https://` and the flag is on, `http://<LAN IP>`
  can no longer sign in, and a TV can no longer pair. If the domain only
  resolved through Cloudflare, walls and the web on site would depend on the
  site's internet uplink, and an outage at 05:20 would leave the walls dark
  through the muster. So:
  - **Split DNS:** on the site network the domain resolves to the server's LAN
    address. Off site it resolves to Cloudflare.
  - **Caddy serves HTTPS itself** for that name, with a Let's Encrypt
    certificate obtained over the DNS challenge. That needs no inbound port.
  - On site, traffic never leaves the LAN. Off site, it comes through the
    tunnel. The origin is the same in both cases, so cookies work in both.
- **Before the tunnel is switched on**, these must hold, because until now
  the application was only reachable from inside the site (stage 1,
  2026-10-17; `apps/api/docs/design.md` D11):
  - **Login is throttled.** Before this, only the Operations Center's login
    had a lockout. The person login now allows 10 failures per address and
    10 per account from outside the site, each per 15 minutes, answered
    429 `too_many_attempts` with `Retry-After`. A successful login costs
    nothing, so phones behind one carrier address all get in. An account
    worn out from outside still logs in on site. Cloudflare rate limiting
    sits in front. **Accepted:** whoever knows an operator's NIK can keep
    that operator's phone login refused from outside, 15 minutes at a time.
    On site it always works.
  - **First login only from the site network.** Login provisions any
    employed NIK presented with the shared `DEFAULT_USER_PASSWORD` (D10), and
    NIKs are printed on every ID card. From the internet that would open
    every account not yet claimed, all ~2000 of the register. From outside
    `SITE_NETWORKS` (default: private ranges and loopback), provisioning and
    any account with `mustChangePassword` are refused with 403
    `first_login_on_site`, said only after the right password. That
    includes an account an administrator has just reset: its owner logs in
    on site.
  - **The client address is the real one** (above). Lockouts and the
    allow-list are keyed on it.
  - **The Operations Center password and the superadmin password are
    strong**, not the ones set for a closed LAN.
- **When the site's internet is down**, people off site cannot reach
  anything. Walls, booths, the scheduler and everyone on the site network
  carry on unaffected.

### Open questions

- None open. The route that answers the version check, the login throttle's
  limits, and the split-DNS setup are settled in the plan.

## Unit register (Database Unit) — shipped

The unit register follows the list, filter and form standards (ADR-0012,
ADR-0013, ADR-0015), as the catalogues and the employee register do (rollout
spec B, #119). Glossary: **Unit register**.

### The register is paged, filtered and ordered by the server

- **Paged, state in the URL.** The API answers one page (`{ rows, total, page,
pageSize }`); there is no unbounded mode. Search, filters, page and page size
  (5/10/25, default 10) live in the URL, the first page arrives with the HTML,
  and a bare path is the default view. A malformed parameter falls back to its
  default and a page past the end clamps to the last page.
- **Order.** Inactive units last, then the unit whose registry record changed
  most recently. Only registry writes count: create, edit (the active toggle
  included) and an import that creates or updates a unit. Breakdown, standby,
  work area, transport and fleet support never reorder the register.
- **Search and filters.** Search matches the unit code and the serial. Filters
  are pills in the shared grammar: Kelas, Jenis, Model, Merk, Kode SIMPER,
  Departemen (`empty` finds Global units), Status and FTW, plus Merk Mesin and
  Deskripsi under Lainnya. Export follows the search and filters.
- **Bulk delete** keeps its selection across pages, names every selected unit
  in the confirmation, and leaves only the blocked units selected after a
  partial delete.
- **Fleet Setting** reads a dedicated selection list (`GET /v1/units/options`:
  active units, slim, unpaged), so paging truncates none of its pickers.

### The add and edit unit pages (ADR-0015)

Both pages are async server components that prefetch the unit and the six
catalogue selection lists. One wait, not two: the data arrives with the page,
with no second fetch in the browser, and the route skeleton covers that one
wait.

- **Fields, in on-screen order:** Kode, Kelas, Jenis, Model, Merk, Kode SIMPER,
  Departemen, Serial, Merk Mesin, Deskripsi, then FTW and Aktif. Kode, Kelas,
  Jenis, Model and Merk are required; Kode SIMPER and Departemen are optional,
  and an empty Departemen means Global (a company-wide asset).
- **Pickers start empty.** Every catalogue picker is the searchable select over
  its selection list; there is no first-option default, so a unit is never saved
  with a class nobody chose. An inactive entry the unit already holds shows as
  its label but is not offered.
- **Errors on the field.** A missing required field is marked when Save is
  pressed, the first wrong field in on-screen order is focused and scrolled into
  view, and a field's error clears when that field changes. A 409 duplicate
  code shows on Kode; a 422 shows on each field it names (for example a
  catalogue entry that no longer exists). Only what belongs to no field (403,
  5xx, a network failure, an issue on a field the form does not render) is a
  toast, and everything typed is kept.
- **The save never gets stuck.** Save is disabled and reads "Menyimpan…" only
  while the request runs, and is usable again after a network failure.
- **Return to the register as it was.** The register's **Tambah Unit**, row
  edit and **Import** pass the current URL as `returnTo`. A save navigates with
  replace to it (so Back does not reopen the form) and Cancel goes to it too;
  only a same-origin path that is exactly `/database-unit`, with at most a
  query string, is accepted, anything else falls back to the bare register.
- **Unsaved changes survive a refresh only by asking.** While the form is dirty
  a `beforeunload` listener makes the browser confirm a refresh or a closed tab;
  a clean form never prompts and the listener is removed before the post-save
  navigation. Cancel on a dirty form asks first.
- **Simpan & tambah lagi (add only):** a second button beside **Simpan unit**,
  absent on edit. On success it invalidates the unit queries, shows the same
  success toast and resets the form in place for the next unit of the batch. It
  **keeps** Kelas, Jenis, Model, Merk, Kode SIMPER, Departemen and Merk Mesin;
  it **clears** Kode, Serial and Deskripsi, sets FTW off and Aktif on, clears
  every error, keeps `returnTo` (so a final normal save still returns to the
  register address the admin came from) and focuses Kode. A refused save does
  not reset: the form stays as it was with the error on its field. The reset
  is `nextUnitForm` in `apps/web/lib/units-form-rules.ts`.
- **Rules module:** `apps/web/lib/units-form-rules.ts` holds the field order,
  the required validation, the mapping of API errors to fields (409 onto Kode),
  the first-invalid-field order, the next-unit reset and the safe return
  address, with its tests beside it.

### The import page returns to the register

Import is a page of its own. The register's Import button passes its current
URL as `returnTo`; the page returns there after a completed import and on
Cancel, through the same safe-return function.

## Admin and the master catalogues

Owner decision, 2026-12-11. The add/edit employee form reads six catalogues
(selection lists, `GET /v1/master/:kind/options`), so the Admin role (scope `dept`) holds:

- `view` on `perusahaan`, `departemen`, `mess`, `simper` and `kode-simper`.
- `manage` on `jabatan` (Position), **within the caller's own department**.

On every write of `jabatan` (create, edit, delete, bulk delete, catalogue
import and its preview) a `dept`-scoped caller may only name positions of the
department their NIK belongs to; anything else is a 403, never a silent swap,
and a bulk delete or import naming one foreign department is refused whole. A
position cannot be moved between departments by anyone (already the rule).
Callers with scope `all` are unchanged, and reads of every catalogue stay
unscoped: catalogue names are not sensitive. A `dept` account whose NIK has no
employee record cannot write positions at all. Existing installations gain the
grants through `db:bootstrap` (the new-slug mechanism, `ON CONFLICT DO NOTHING`,
so a grant an administrator already edited is kept). The `jabatan` screen
offers a scoped caller only their own department and only their own rows to
edit or delete.

### The catalogue add and edit dialogs (ADR-0015)

Catalogue entries are added and edited in a dialog, which follows the form
standard through the shared form rules (`lib/form-rules.ts`; a catalogue's
fields and their order in `lib/master-form-rules.ts`). The dialog lives in its
own file (`master-dialog.tsx`); the screen only opens it.

- **Errors on the field.** A blank name, and a missing parent on an add, are
  marked on their fields when Save is pressed; the first wrong field in
  on-screen order (the parent leads on Departemen and Jabatan) is focused. A
  field's error clears when that field changes.
- **The API's refusals on the field.** A duplicate name (422 `master_exists`)
  shows on the name field and a company code already taken (422
  `master_code_exists`) on Kode; any other 400 or 422 shows on each field it
  names. Only what belongs to no field (403, 5xx, a network failure) is a
  toast, and everything typed is kept.
- **The save never gets stuck.** Save is disabled and reads "Menyimpan…" only
  while the request runs, and is usable again after a failure.
- **Searchable parent pickers.** Departemen's Perusahaan and Jabatan's
  Departemen use the searchable select over the selection list. An inactive
  parent an entry already holds shows as its label but is not offered. The
  parent is disabled on edit. A `dept`-scoped Admin is offered only their own
  department on Jabatan, as before.
- **No "Save and add another"**: catalogues are filled in bulk through import.

## Catalogues — list standards

The ten catalogues (Perusahaan, Departemen, Jabatan, Jenis Unit, Kelas Unit,
Merk Unit, Model Unit, SIMPER, Kode SIMPER, Mess) follow the employee
register's list standards (ADR-0012, ADR-0013). This section grows as the
catalogue screens migrate.

### Paged by the server, state in the URL

Each screen opens with its first page already in the HTML. One wait, not two:
the data arrives with the page, with no second fetch in the browser, and the
route skeleton covers that one wait.
The URL holds the search (`q`), the filters, `page` and `pageSize` (5, 10 or
25; 10 by default); values at their defaults are not written, so the default
view is the bare path. A malformed or unknown parameter reads as its default.
A change of search or filter returns to page 1, and a page past the last clamps
to the last page, so deleting the last entries of the last page does not strand
the admin on an empty page. Back and a refresh return to the same view.

The list read (`GET /v1/master/:kind`) takes `page`, `perPage` (10 by default,
100 at most), `search`, `filter[...]`, `sort` (`recent`, `name`, `createdAt`)
and `sortDirection`, and answers `{ data, meta: { page, limit, totalCount } }`
in the envelope. It has no unbounded mode; the old `active` flag is gone
(pickers use the selection lists). A page past the end answers no `data` and the
true `totalCount`. A filter the catalogue does not have, or a value that cannot
be read, is a 400; an unknown sort is a 422.
One entry by its id (`GET /v1/master/:kind/:id`) answers what its list row
carries, active or not; an id the catalogue does not hold is a 404
`master_not_found`. It opens with the list's own grant and, like every read
here, is not limited by the caller's department.
Create (`POST /v1/master/:kind`) answers 201, and edit and delete
(`PATCH`/`DELETE /v1/master/:kind/:id`) 200, each with no `data`; bulk delete
(`POST /v1/master/:kind/bulk-delete`) answers `{ deleted, blocked }` in the
envelope. Their refusals carry a word `code`, and none is a 409:

- an id the catalogue does not hold: 404 `master_not_found`;
- a name the catalogue already holds, ignoring case and within the owner on
  Departemen and Jabatan: 422 `master_exists` on `name`; a company code already
  held: 422 `master_code_exists` on `code`. A write that only the database's
  unique index catches is refused the same way;
- an entry still in use: 422 `master_in_use` on `id`, whose message names what
  holds it (units, employees, departments, positions, roster documents, operator
  points);
- a company without a code: 400 `master_code_required` on `code`; a department
  or position without an owner: 400 `master_parent_required`, and one whose
  owner does not exist 400 `master_parent_not_found`, on the owner's field;
- a blank name or a blank code, on create and on edit: 422 `validation_failed`;
- a `dept` caller writing a position of another department: 403
  `position_other_department`; one whose NIK matches no employee: 403
  `own_department_unknown`. An id that does not exist is still the 404.

The export (`GET /v1/master/:kind/export`) takes the list's `search`,
`filter[...]` and sort without its paging, and answers an .xlsx of every entry
they select, in the list's order, with the same 400 and 422 as the list. It
and the blank template (`GET /v1/master/:kind/import/template`) answer the file
itself, not the envelope. The import preview
(`POST /v1/master/:kind/import/preview`) answers the file's new, changed,
unchanged and wrong rows, near-duplicate names among the warnings, in the
envelope and writes nothing. The import (`POST /v1/master/:kind/import`)
answers `{ created, updated, mastersCreated }` in the envelope, writes the whole
file or nothing, and skips a row that changes nothing, so an untouched export
re-imports with zero changes. A file that is not a readable workbook, has no
sheet, or has unknown or missing columns is a 400 on `file` (`unreadable_file`,
`empty_file`, `unknown_columns`, `missing_columns`); an import of a file with a
wrong row is a 422 `import_has_errors` on `file`. A `dept` caller's preview or
import naming a position of another department is refused whole with the 403
above.

The selection list (`GET /v1/master/:kind/options`) answers the active entries
in the envelope, by name. The `simper` one also carries each entry's
`description`, so the employee form's picker can label it `NAME — description`.
Department and position rows carry the parent's names (the company's name; the
department's name and its company's code), so the screen needs no second
catalogue to label them.

**Search** is a case-insensitive substring. Perusahaan matches name and code;
Kelas Unit, SIMPER and Kode SIMPER match their code; every other catalogue
matches its name.

**Filters** are the shared pill builder (ADR-0013); each field is declared per
catalogue in contracts and read by the browser, the prefetch and the API
through one parser. Fields combine with AND, each at most once; columns that
earn a filter come first in column order, then Lainnya. Choice options come
from the selection lists. **Export** downloads only the entries the search and
filters match, in the list's order.

On the API a filter is `filter[<field>]=<operator>.<value>`, for example
`filter[status]=in.active`.

| Catalogue                       | Search reaches | Filter fields, in menu order                                      |
| ------------------------------- | -------------- | ----------------------------------------------------------------- |
| Perusahaan                      | name, code     | Deskripsi, Status                                                 |
| Departemen                      | name           | Perusahaan, Deskripsi, Status                                     |
| Jabatan                         | name           | Departemen, Deskripsi, Alokasi Fleet, Status; Lainnya: Perusahaan |
| Jenis Unit                      | name           | Jenis Alat, Status                                                |
| Kelas Unit, SIMPER, Kode SIMPER | code           | Deskripsi, Status                                                 |
| Merk Unit, Model Unit, Mess     | name           | Status                                                            |

Status is any of / none of Aktif and Nonaktif (`status=in.active`). Deskripsi
is text: contains / does not contain / equals. Perusahaan, Departemen and Jenis
Alat are any of / none of (`company`, `department`, `unitKind`). Alokasi Fleet
is Ya / Tidak (`fleet=in.yes`). Jabatan's Perusahaan is reached through the
position's department and sits under Lainnya because the table shows no
company column; Jabatan's Departemen choices narrow to the Perusahaan filtered
on.

### Bulk selection

Ticks accumulate across pages; the confirmation counts and names every selected
entry, including those ticked on other pages. The header checkbox covers the
writable entries of the current page only. A fully successful bulk delete
clears the selection; after a partial one only the entries the API refused stay
selected.

### Order

The entry an admin changed most recently comes first and inactive entries come
last. The full order is: inactive last, then most recently updated, most
recently created, name, id (the id keeps pages from overlapping).

Every catalogue carries an updated timestamp. Any write that changes an entry
sets it: create, edit, activation toggle, and an import that updates an
existing entry (an import row that changes nothing leaves it alone). Existing
entries were backfilled from their created timestamp, so before anyone edits
them the order is by creation. No index backs the order: the largest catalogue
holds about 500 rows.

### Import returns to the list

A catalogue's Import button opens the import page with the list's current
address (search, filters, page, page size) as `returnTo`. After a completed
import, and on cancel, the page returns there with a history replace, through
the shared safe-return function bound to that catalogue's own list path: only
that path with at most a query string is accepted; another path, an absolute
URL or a missing `returnTo` fall back to the bare list.

## #170 Monitoring FTW: the remaining filters

Part of spec #166. The filter pills of Monitoring FTW beside Shift and Tanggal,
each "any of" or "none of", applied by the server and followed by the export
(the file holds exactly the filtered rows). Filters on different fields combine
with AND, each field is used once, and a malformed or unknown value is ignored.

- **Departemen** and **Jabatan** choose from the catalogues and match the
  register's ids. A reading of someone the register never knew is held by no
  department or position, so "none of" keeps it.
- **Mess** chooses from the catalogue, plus "kosong" and "tidak kosong". Empty
  follows what the column shows: a reading of someone outside the register
  that carries savera's mess text is not empty.
- **Status karyawan**: Aktif, Standby, Standby induksi, Nonaktif. Standby
  excludes those held for induction, as the badge does.
- **Roster**: D, N, "Kode lain" (any other code) and "kosong" (no roster day).
- **Status**: Tidak Boleh Bekerja, Istirahat, Dapat Bekerja, Belum upload,
  the same groups as the badge's colour.
- **Jam kirim**: Telat and Tepat waktu, separate from Status, so "red and
  late" can be asked. An unfiled FTW has no send time and is neither, so
  "none of Telat" keeps it.
- **Choices need only `fit-to-work` view.** The Departemen, Jabatan and Mess
  selection lists open with that grant; no catalogue grant is widened (the
  other catalogues still answer 403). Status karyawan, Roster, Status and Jam
  kirim are closed lists and need no read.
- The empty state's "Tampilkan semua shift (n)" counts with the other filters
  kept, and the "no results" message offers to reset when any filter is
  applied.

## #172 The history page folds into the list

Part of spec #166. `/fit-to-work/history` keeps only a redirect
(`lib/ftw-history-redirect.ts`, a pure function with tests): `?nik=X` goes to
`/fit-to-work?q=X&date=last.30&shift=all`; a bare path, or an empty `nik`, goes
to the same without `q`. A row's Lihat semua opens that URL for its operator
without carrying the other filters. The history component, its breadcrumb and
its strings are gone, and nothing links to the old page except bookmarks,
which the redirect covers.

## #175 Roster Data list

Part of spec #174. Roster Data (`/roster-data`) lists the roster documents the
way the other migrated lists do (ADR-0012, ADR-0013).

- **Paged by the server.** `GET /v1/roster` answers `{ rows, total, page,
pageSize }` (5/10/25, default 10) with no unbounded mode; a page past the end
  is empty with the true total and the screen clamps to the last page. The
  first page arrives with the HTML, and the URL holds the filters, page and
  page size.
- **No search box.** Every file is named `unggul_att YYYY-MM`, so a search only
  repeated Departemen.
- **Departemen** (any of / none of, from the department catalogue), **Periode**
  (any of / none of, over the months that have a document in the caller's scope,
  archived months included, newest first, from `GET /v1/roster/periods`) and
  **Status** (Aktif / Arsip). A department-scoped account sees only its
  department's documents on the page and in the total, and is not offered
  Departemen.
- **Status is a field with a default.** Absent means `in.aktif`; its pill is
  always shown, its x returns it to Aktif, and `status=all` is the explicit
  "Semua".
- **Order:** month newest first, then department A-Z, then id. There is no sort
  parameter.
- **Choices need only `roster-data` view.** The Departemen selection list opens
  with that grant; no other catalogue is widened. Periode's choices come from
  the periods read, under the same grant.
- Sync stays in the page title; each row's download still fetches the whole
  document. The link to a document's grid carries the list's current URL as
  `returnTo`.

## #176 Roster Detail grid

Part of spec #174. Roster Detail (`/roster-data/detail?p=<document id>`) is no
longer ADR-0012's exception: its grid is paged, searched and narrowed through
the URL like the other lists.

- **URL.** `p` (the document), `q`, `date`, `page` and `pageSize` live in the
  URL; defaults are not written, so the bare grid is `?p=<id>`. A change of
  search, Tanggal or page size returns to page 1, and a page past the last
  clamps. Malformed values fall back to their defaults. An old
  `?p=<id>` link opens the same document; the retired `from` and `to`
  parameters are ignored and the grid shows the whole month.
- **First paint.** The route is an async server component: the document and
  the requested grid page arrive with the HTML.
- **Paging.** Page sizes are 5, 10 and 25, default 10 (they were 10/25/50,
  default 25). The people page and its total are computed in the database
  (`LIMIT`/`OFFSET` and a count), not by loading everyone and slicing. The
  grid is ordered by name, then NIK.
- **Search** matches name and NIK.
- **Tanggal** replaces the two from/to selects: one pill, `date=on.<day>` or
  `date=between.<day>,<day>`, no presets and no default. Its calendar offers
  only the document's month. The API clamps a day or a bound outside the month
  to its edge; a span that lies wholly outside the month is an empty grid, not
  an error. The columns are the picked days, and only people rostered inside
  the span have rows. A `between` written the wrong way round is read as the
  same span the right way round (the shared date grammar orders it).
- **Tally.** The figures above the grid count the whole filtered set (search
  and Tanggal), so they do not move when the page turns.
- **Scope** is unchanged: a `self` caller sees its own line and a
  department-scoped one its department, on the page, the total and the tally.
- **Kembali** returns to the `returnTo` Roster Data passed (the list as it was
  left, through the shared safe-return, so only a `/roster-data` address is
  accepted), else to bare `/roster-data`. Download stays in the page title and
  fetches the whole month whatever is filtered.
- **API.** `GET /v1/roster/:id/days` takes `date` instead of `from`/`to`,
  defaults `pageSize` to 10 (at most 100), and keeps its answer shape (`days`,
  `rows`, `total`, `page`, `pageSize`, `summary`). Checked against the
  production copy's plan: the largest document (about 32,000 days) pages in
  tens of milliseconds on the existing `(document, employee, date)` index, so
  no index was added.
- **Extension points.** Ticket #179 adds Jabatan, Kode roster and Dikoreksi:
  each is one entry in `ROSTER_DETAIL_FILTER_SPEC` (contracts), one in
  `gridFilters`/the grid's where clause (API) and one in
  `rosterDetailFilterFields` (web).

## #177 Koreksi Roster list

Part of spec #174. Koreksi Roster (`/roster-correction`) is paged by the server
and keeps its view in the URL, as the other migrated lists do (ADR-0012,
ADR-0013). `GET /v1/roster-corrections` answers `{ rows, total, page, pageSize }`
(5, 10 or 25 rows, default 10); the 500-row cap and the unbounded read are
gone, so every correction is reachable by paging. The first page arrives with
the HTML. The page and the count run in the database.

- **Search** matches the person's name and NIK.
- **Tanggal** is the corrected day: one day or a range from a calendar, or the
  relative preset Hari ini (`date=today`), which the API resolves against the
  site's clock so a saved link keeps meaning today. It has no default: the old
  "from seven days ago" hid the corrections made for days ahead (719 of the
  994 in the production copy, up to eight days ahead). The calendar reaches
  future days.
- **Status** is Aktif or Dibatalkan (`active`, `withdrawn`) and has a default,
  `in.active`: the pill is always shown, its x returns it to Aktif, and
  choosing both writes `status=all`, the explicit Semua. A withdrawal from a
  row works as before; the withdrawn correction leaves the default list and is
  found under Dibatalkan.
- **Default order:** corrected day newest first, then the time the correction
  was made, newest first, then id. The API also accepts `sort=date.<dir>` and
  `sort=createdAt.<dir>` (first click newest first, ties in the default order,
  then id); the column headers that use it come with the column-sort ticket.
- **Departemen** (the person's department), **Kode baru**, **Kode lama** and
  **Dibuat oleh** are in the filter declaration and the API, "any of" or "none
  of"; Kode lama also "empty" (a day the source never carried). Their menu
  entries are on the screen with this ticket: more fields are one entry in
  `ROSTER_CORRECTION_FILTER_SPEC`, one case in the API's `correction-list.ts`
  and one field in `roster-correction-filters.ts`.
- **Scope.** A department-scoped account sees only its department's
  corrections, on the page and in the total, and is never offered a Departemen
  pill. `GET /v1/roster-corrections/creators` lists the accounts that made a
  correction of someone in the caller's scope (Dibuat oleh's choices), and
  `GET /v1/master/departemen/options` also opens with `roster-correction` view
  for Departemen's choices.
- **Tambah koreksi** carries the list's current URL as `returnTo`.
- **Query plan.** On the production copy every variant of the list (search,
  Status, Tanggal, either sort) answers in about a millisecond or two from
  `roster_corrections_date_idx` and the employee key; no index was added.

## #178 Koreksi Roster baru form

Part of spec #174. `/roster-correction/new` follows ADR-0015's page rules
while keeping its batch flow (one date, several people, review, save all or
nothing). The rules live in `lib/roster-correction-form-rules.ts` (pure, with
tests) on top of the shared form-rules module.

- **Return.** The page reads `returnTo` in the server render and passes it
  through the shared safe-return function: only the correction list's own path
  with a query is accepted, anything else is the bare `/roster-correction`.
  Kembali and a successful save both go there (history replace), so the list
  is as the admin left it. Kembali never asks.
- **Refresh guard.** While the batch has entries, or the person or reason
  field holds something, a `beforeunload` guard asks before a refresh or a
  closed tab. It is removed before the post-save navigation. In-app
  navigation is not intercepted.
- **Tambah's refusals** (no person, a person already in the batch, a reason
  under three characters) are marked on their own fields, the first wrong one
  in on-screen order (person, then reason) is focused, and there is no toast.
  A field's mark goes away when that field changes.
- **Save.** A refused entry in a saved batch stays marked on its row and
  nothing is written, as before. A clash with another admin's correction (409)
  and a request that never arrived are toasts. The save button is busy only
  while the request runs; after a network failure it is enabled again and the
  batch is kept.
- **The date** defaults to the site's today, decided in the server render
  (the server's local clock, as the FTW list's `today`), not by the browser's
  clock.
- `POST /v1/roster-corrections` and its tests are unchanged.

## #179 Roster Detail filters

Part of spec #174. Roster Detail's pills grow from Tanggal to four, all in the
URL beside `p` and combined with AND, each field at most once.

- **Jabatan** (`position=in.<id>,…` or `notin.…`): any of / none of the
  positions of the document's department. The choices are the Jabatan
  catalogue's selection list narrowed to that department; the `roster-data`
  view grant alone reads it (`GET /v1/master/jabatan/options`, only that
  catalogue, without widening a catalogue grant).
- **Kode roster** (`code=in.N` / `notin.N`): "any of" means the person was
  rostered one of the codes at least once in the Tanggal span (the whole month
  when there is none); "none of" means never rostered any of them in it. With
  Tanggal on the 15th and Kode N it answers who is on nights on the 15th. The
  person keeps every day of theirs in the span in the row. A value that is not
  a roster code is ignored.
- **Dikoreksi** (`corrected=in.yes` / `in.no`): a live roster correction of the
  person in the span (the month without one); a withdrawn correction does not
  count. It is offered only on the active document. On an archived document the
  API ignores the parameter and the pill is not offered (a stale link shows no
  pill and the unfiltered grid); the screen drops it from the state it queries
  with, so the key is the bare grid's (`forDocument`).
- **Tally.** The figures above the grid are computed over the same filtered
  people as the rows, so every filter moves them, and none moves with the page.
- **Declaration.** `ROSTER_DETAIL_FILTER_SPEC` (contracts, with
  `ROSTER_DETAIL_CORRECTED`); the API's `gridFilters` reads it through the
  shared where helpers; `rosterDetailFilterFields` builds the pills. Malformed
  values read as absent.
- **API.** `GET /v1/roster/:id/days` takes `position`, `code` and `corrected`.
  The filters are `EXISTS` / `NOT EXISTS` subqueries over the existing
  `(document, employee, date)` and `roster_corrections` indexes; no schema
  change.

## #180 Koreksi Roster filters

Part of spec #174. The four remaining Koreksi Roster pills (Departemen, Kode
baru, Kode lama, Dibuat oleh) were built with the list in #177; this ticket
audited them against its criteria and added the browser checks.

- **Departemen**: any of / none of the person's department, from the
  department catalogue. A department-scoped account is not offered the pill
  (and the list is already limited to its department).
- **Kode baru**: any of / none of over the roster codes.
- **Kode lama**: any of / none of / empty (`fromCode=empty`, a day the source
  never carried) and not empty. "None of" keeps the empty days: a day the
  source never carried is not any of those codes (tested in
  `corrections.test.ts`, "Kode lama").
- **Dibuat oleh**: any of / none of over accounts, listed by name from
  `GET /v1/roster-corrections/creators` (`roster-correction` view, ordered by
  name, scoped like the list: an account that only made corrections outside
  the caller's department is not offered). Two accounts can share a name; they
  are two choices.
- **Grants.** A holder of only `roster-correction` view reads
  `GET /v1/master/departemen/options` (and no other catalogue's options).
- **Declaration.** `ROSTER_CORRECTION_FILTER_SPEC` in `packages/contracts`,
  tested in `apps/web/lib/roster-correction-filter-spec.test.ts`; the HTTP
  tests of each filter and operator, the scoped list and the creators read are
  in `apps/api/src/modules/roster/test/corrections.test.ts`.
- **Checked in headless Brave** (light and dark), on the production copy:
  each pill with any of and none of, Kode lama empty (no empty days in that
  data, so zero rows), a combination, a reload, and a department-scoped
  account whose menu offers Tanggal, Kode baru, Kode lama and Dibuat oleh but
  no Departemen.

## #181 Koreksi Roster column sort

Part of spec #174. Tanggal and Dibuat sort the whole correction list on the
server (ADR-0012, amendment of 2026-12-14); the sort lives in the URL as
`sort=<column>.<asc|desc>` with the columns `date` and `createdAt`. The
declaration is `ROSTER_CORRECTION_SORT_SPEC` in `packages/contracts`; the API
and the URL state read it through `parseSort`.

- **Clicks.** The first click on either column is newest first (`date.desc`,
  `createdAt.desc`), a second reverses it, a third returns to the default order
  (corrected day, then time made, both newest first), which is never written to
  the URL. A click on the other column starts it at its own first direction.
- **Paging.** A sort change returns to page 1, whatever page the reader was on.
- **Ties** break on the other default key and finally the id, so equal rows
  never swap places between refreshes.
- **Malformed.** An unknown column or direction, or a value without a dot,
  falls back to the default order, never an error.
- The two headers are buttons that show the active direction with `aria-sort`
  and an arrow; the other columns do not sort. The header is the shared
  `SortHead` (`components/ui/sort-head.tsx`), also used by Monitoring FTW.
- No API shape changed, so the OpenAPI baseline is unchanged.

## #184 Attendance: server paging, search, Tanggal, Roster and Status

Part of spec #183. Attendance (`/attendance`) is paged by the server and keeps
its view in the URL, as the other migrated lists do (ADR-0012, ADR-0013). It
used to download every row of the range (up to 62 days, about 100,000 rows) and
filter, sort and page them in the browser.

### List standards

- **Paging.** `GET /v1/attendance` answers `{ rows, total, page, pageSize,
present, lastSyncedAt, deskShift, totalAllShifts? }`: 5, 10 or 25 rows (default 10), no
  unbounded mode, a page past the end empty with the true total. The URL holds
  the search, filters, sort, page and page size; the first page arrives with the
  HTML; no automatic refresh (the refetch on returning to the tab stays).
- **One row per shift** (unchanged in meaning). Every IN tap in the range, and
  every person rostered `D` or `N` in the roster in force with no IN tap for
  that shift (a No-show). The arrival tap is read from the shift's own column
  (the morning one for `D`, the afternoon one for `N`), never "whichever is
  set": a night shift's 06:20 wrong-button tap is not its arrival, and a day
  shift with only an afternoon tap is a No-show. With no `D`/`N` to ask (no
  roster, or a day-off code) there is no shift and so no own column; the morning
  tap stands, else the afternoon's. An OUT-only reading is not a row.
- **Search** matches the name and the NIK.
- **Tanggal** is always applied (default `today`), with the presets Hari ini,
  Kemarin, 7 hari and 30 hari, one day or a range of at most 62 days; the
  presets stay relative in a saved link and are resolved by the API against the
  site's clock. Its x returns to Hari ini. A reversed or longer range is
  `422 invalid_range`.
- **Roster** (`D`, `N`) is always applied. Its default is the shift the desk is
  asking about, the API's `deskShift` (D before noon, N from noon, site time),
  shown as "D · sekarang" from the `deskShift` the response carries; its x returns to that default. **Semua** (`roster=all`)
  is the explicit "every shift" and includes the taps with no roster or a day-off
  code. The default stays what it was when the page opened: a list left open
  across noon does not change under the reader.
- **Status** (any of / none of): Tidak tap (`no-show`), Roster tidak cocok
  (`off-roster`), Terlambat (`late`), Tepat waktu (`on-time`), Tidak diketahui
  (`unknown`: a tap that nobody can judge, because there is no `D`/`N` roster
  to judge it against, which is not an off-roster tap).
- **Departemen, Jabatan, Perusahaan** (register ids) and **Mesin** (a fingerprint
  machine, matched on the address of the row's arrival tap; a No-show has none,
  so it never matches "any of" and "none of" keeps it). Perusahaan is offered
  even on a site with one company. The choices come from the catalogues'
  selection lists and the machine registry, both readable with `attendance`
  view (no catalogue or registry grant was widened).
- **Order.** Day newest first, then No-show, Late tap, Off-roster tap, Unknown,
  On time, then name, then NIK. Tanggal and Jam masuk sort (latest first on the
  first click, reversed on the second, the default on the third); rows with no
  tap sit last under Jam masuk whichever way it points; name, NIK and day break
  every tie.
- **Footer.** "Menampilkan a–b dari n shift, p sudah tap masuk": `p` is the rows
  with a tap over the whole filtered set, not the page.
- **Empty state.** When Roster alone empties the list, the response carries
  `totalAllShifts` (the same request with Roster lifted) and the screen says how
  many rows every shift holds, with a button that writes `roster=all`. Any other
  empty list is the ordinary "no results".
- **Export** sits at the right end of the search row and writes every row that
  matches the search, filters and sort, in the list's order, with the same
  columns as before; the keterangan is the glossary's words (Tidak tap, Roster
  tidak cocok, Terlambat, Tepat waktu, Tidak diketahui). The file name keeps its
  dates (`absensi-<from>[-sd-<to>].xlsx`). Sync and "Data per" stay in the page
  title; a holder of `attendance` view only reads and exports but cannot Sync.
- **Scope.** A department-scoped account is limited on the page, the total,
  `present`, the empty state's count and the export, and is never offered a
  Departemen pill.
- **One status classification** (`attendanceStatusOf` and the rank, in
  `packages/contracts`): the query's `case`, the export and the badge read it.
  The "is it a mismatch" rule used to be written twice.
- **Labels** in both languages: Tidak tap / No-show, Roster tidak cocok /
  Off-roster tap, Terlambat / Late tap, Tepat waktu / On time, Tidak diketahui /
  Unknown. A Status column carries them; an off-roster tap stays tinted with its
  code amber, a No-show stays red.
- **A deadline that is not configured** reads as "cannot judge": a tap on `D` or
  `N` with no `finger-in` stage for that shift is Tidak diketahui, neither late
  nor on time (the board refuses such a gate for the same reason).
- Not changed: the phone's `GET /v1/me/attendance`, the attendance wall, how a
  tap is judged late, and the readings rebuild behind Sync.

**Review fix 2026-12-14 (PR #190).**

- **The site's clock names the shift, not the browser's.** The pill's "D ·
  sekarang" and the empty state's title used to read the browser's hours, so a
  laptop in another time zone named the wrong shift. `GET /v1/attendance` now
  answers `deskShift` (`D` or `N`, always present), the shift its own `in.now`
  resolved to, and the screen renders that (before the first answer the pill
  reads "Sekarang" alone). The empty state's title names the shifts the filter
  leaves in the list, by its operator: with `roster=notin.D` it says roster `N`,
  never the excluded one. Both the API and the browser read the filter through
  one rule in `packages/contracts` (`resolveRosterNarrowing`).
- **An absurd `page` is an empty page.** `page` is read as at most 1,000,000
  (`MAX_PAGE`), so `?page=1e17` answers an empty page with the true total and
  `present` instead of failing with a 500 on the OFFSET.

## #187 Attendance: Departemen, Jabatan, Perusahaan and Mesin

Part of spec #183. The four register pills of Attendance, on top of #184's
list. Most of the wiring landed with #184 (the declaration, the pills, the
choices, the grants); this ticket holds them to their acceptance criteria with
tests on the HTTP seam and a pass in the browser, in both themes.

- **Departemen, Jabatan, Perusahaan** (register ids, "any of" or "none of")
  choose from the catalogues' selection lists, not from what a day happened to
  hold. "None of" keeps a tap whose NIK the register does not know. Perusahaan
  is offered whenever the reader wants it, even on a site with one company.
  Departemen is never offered to a department-scoped account: the pill is not in
  its menu, and a hand-edited `department` in its link is not shown as a pill
  and can only ever narrow the list further (a department that is not its own
  gives an empty list, never another department's rows).
- **Mesin** (any of / none of) is a fingerprint machine of the registry, matched
  on the address of the row's arrival tap, the shift's own column. A No-show has
  no tap and so no machine: it never matches "any of" and "none of" keeps it,
  with the taps from an address the registry does not hold.
- **Grants.** A holder of `attendance` view alone is offered the choices of all
  four pills: the catalogues' selection lists and the machines' are served under
  `attendance` view. No catalogue or registry grant is widened: the catalogues'
  lists stay behind their own grants.
- **Export.** `GET /v1/attendance/export` applies the four filters like the
  rest, with the same scope.
- Not changed: the grammar, the routes and the OpenAPI baseline.

## #185 Tiket: paged by the server, scoped, with Tanggal, Status and their state in the URL

Part of spec #183. Tiket (`/tiket`) is paged by the server (ADR-0012), filtered
by field pills in the one grammar (ADR-0013), and keeps its view in the URL, as
Monitoring FTW does. It answers one question: did this person's slip come out
of the printer, and if not, print it again.

- **Paging.** `GET /v1/tickets` answers `{ rows, total, page, pageSize,
printed, failed, dry, printing }`: 5, 10 or 25 rows to a page in the screen
  (the API takes up to 100), ten by default, no unbounded mode, a page past the
  end empty with the true total. The 500-row cap is gone: every slip of a day
  (about 1,150 on the production copy) can be reached.
- **The three counts** cover the whole filtered set, not the page and not a
  cut of it. The footer reads "Menampilkan 1-10 dari 1178 tiket · 842 tercetak
  · 168 gagal · 168 kering". The `departments` list is gone (Departemen reads
  the catalogue); each row gains `date`, shown under its time, for a range.
- **Search** matches name and NIK, the characters `%` and `_` meaning
  themselves.
- **Tanggal** is always applied and defaults to Hari ini, resolved by the API
  from the site's clock, not the browser's (the old screen sent the browser's
  UTC date, which is yesterday before 07:00 on site). The presets are Hari ini,
  Kemarin, 7 hari and 30 hari, plus one day or a range of at most 62 days;
  relative values stay relative in a saved link. Its pill is always shown and
  its x returns it to Hari ini. A reversed or over-long `between` range is 422
  `invalid_range`; the browser never sends one.
- **Pills**, each "any of" or "none of", combined with AND, each field once, a
  malformed value ignored: **Departemen** (the catalogue, through the slip's
  NIK), **Tipe** (Tetap, Spare, and "kosong" for slips printed before the line
  existed; "none of Spare" keeps them), **Shift** (Siang, Malam; no default),
  **Status** (Tercetak, Gagal, Cetak kering) and **Printer** (every
  printer, switched off or not; "none of" keeps a slip with no printer). The declaration is
  `TICKET_FILTER_SPEC` in `packages/contracts`.
- **Order.** Day newest first, then failed, dry, printed, then the tap time
  newest first, then the slip's id as the stable key. **Jam absen** sorts
  (`sort=at.desc` on the first click, `at.asc` on the second, the default order
  on the third, never written), by tap time across days, ties on id.
- **Scope: who sees what changes.** A department-scoped account now sees only
  its department's slips, on the page, in the total and in the counts, by the
  same fail-closed rule as Attendance and Monitoring FTW (`nikInScope` over the
  slip's NIK): a slip whose NIK the register does not hold is visible only to an
  `all` account, and a self-scoped account sees its own slips. Until now Tiket
  answered every department to every account that held the menu. A scoped
  account is never offered a Departemen pill, and a Departemen written into the
  URL by hand cannot widen what it sees. This needed a security review of the
  new scope.
- **Choices.** Departemen reads the catalogue's selection list, which `tiket`
  view now opens (that one catalogue, nothing else: Jabatan, Mess and the rest
  still answer 403 to a Tiket-only account). Printer reads
  `GET /v1/tickets/printers/options` (every printer: the filter matches the
  printer a slip was sent to, and an old slip may sit on one since switched
  off), under the same `tiket` view; the reprint dialog still reads the
  active-only `GET /v1/tickets/printers`.
- **Unchanged.** Lihat still opens the slip inline; Cetak ulang (needs
  `tiket` manage, refused 403 without it) still defaults to the printer the slip
  first went to; the notice that printing is switched off stays above the table.
  There is no refetch interval (the list no longer reshuffles while it is read,
  and spec #183 rules an automatic refresh out for both new lists, as for
  Monitoring FTW); the app-wide refetch on returning to the tab stays.
- **Indexes.** No index was added. On the production copy (2026-12-01, 39,754
  slips) a day is read through the existing `tickets_date_shift_idx` in under
  1 ms (page) and 0.2 ms (counts); the widest range Tanggal allows (62 days,
  nearly the whole table) counts in about 10 ms, 20 ms with a search, and the
  department-scoped page in 2 ms. The `fields->>'at'` sort over 62 days sorts
  38,929 rows in about 13 ms.
- **Review fix 2026-12-14 (PR #190).** An absurd `page` (`?page=1e17`) is read
  as at most 1,000,000 and answers an empty page with the true total and the
  counts, not a 500. The paging `total` is the filtered set's `count(*)`, not
  the sum of the three statuses, so a row of a status the screen does not name
  could never be lost from it (today the column holds only those three, and a
  database enum keeps it so). The Printer pill's choices came from the
  active-only reprint list, so a slip printed on a since-switched-off printer
  could be neither selected nor named: they now come from
  `GET /v1/tickets/printers/options` (every printer, `id` and `name`, `tiket`
  view). The list keeps no refetch interval: spec #183 excludes an automatic
  refresh.
- **Tests.** The HTTP tests (`apps/api/src/modules/ticket/test/index.test.ts`,
  explicit dates, 520 slips on one day) cover the paging past 500 with the true
  total, the three counts over the filtered set, search, every pill and
  operator, a range newest first, the default order, Jam both ways, the stable
  tie-break, 401, 403, a department-scoped account on page, total and counts,
  a self-scoped account, and reprint refused without manage. The Departemen
  choice read is in `apps/api/src/modules/master/test/index.options.test.ts`; the URL
  state, the filter fields, the declaration and the prefetch key are tested in
  `apps/web/lib/ticket-*.test.ts`.
- **Checked in headless Brave** (light and dark): Tanggal's x, a range, Status
  and the counts, the Jam sort, search, Back and a refresh, a malformed URL, a
  page past the end, the slip preview, the reprint dialog (its refusal with
  printing off), and a department-scoped account whose menu offers Tipe, Shift,
  Status and Printer but no Departemen.

## #186 Tiket: searchable printer list in the reprint dialog

Part of #183 (Tiket user story 56).

- The reprint dialog's printer field is the shared `AsyncSelect` with its
  options given in place: it filters in the browser and sends no request. Typing
  narrows the list by the printer's name, its machine or its IP.
- The first option is still the printer the slip first went to, with that
  printer's name; leaving it untouched reprints there (no `printerId` is sent).
  Picking another sends that printer's id, as before.
- A printer shows as `Machine · Name` (the name alone when the machine carries
  the same name) with its IP beside it.
- Escape inside the open list closes the list only, not the dialog behind it.
- No API shape changed, so the OpenAPI baseline is unchanged.

## #188 Attendance column sort

Part of spec #183. Tanggal and Jam masuk sort the whole Attendance list on the
server (ADR-0012, column-sort amendment), through `sort=<column>.<asc|desc>` in
the URL and on `GET /v1/attendance` and `GET /v1/attendance/export`. The
declaration is `ATTENDANCE_SORT_SPEC` in `packages/contracts` (`date`, `in`),
declared with the paging in #184; this ticket checked it end to end.

- **Clicks.** The first click on either column is latest first (`date.desc`,
  `in.desc`), a second reverses it, a third returns to the default order (day,
  then Tidak tap, Terlambat, Roster tidak cocok, Tidak diketahui, Tepat waktu,
  then name), which is never written to the URL. A click on the other column
  starts it at its own first direction.
- **No tap last.** Under Jam masuk the rows with no tap (a No-show) sit at the
  end whichever way the column points.
- **Ties** break on name, then NIK (then the day), in both directions, so equal
  rows never swap places between refreshes: two people with one name and one
  tap time come out in NIK order under `in.asc`, `in.desc`, `date.asc` and
  `date.desc` alike.
- **Paging.** A sort change returns to page 1. The sort survives Hapus semua
  and the empty state's reset. A malformed sort is the default order.
- **Export** follows the sort: the workbook's rows are in the order of the
  unpaged list.
- The two headers are the shared `SortHead` buttons with `aria-sort` and an
  arrow; the other columns do not sort. Checked in headless Brave in both
  themes: the three clicks, the sort change from page 2 landing on page 1, a
  refresh and a visit elsewhere and back keeping the sort (the list replaces
  history, so Back leaves the page rather than stepping through sorts).
- No API shape changed, so the OpenAPI baseline is unchanged.

## #189 Tiket: Departemen, Tipe, Shift and Printer pills and the Jam sort

Part of spec #183 (Tiket user stories 46, 47, 48, 50, 52 and 53). The
declaration, the query and the screen for these pills and the sort were built
with the list in #185 (the filter declaration, `ticket/list.ts` and the menu
cannot be half-delivered), so this ticket is where each one is held to its
acceptance criteria and checked in a browser. It changes no route, no response
shape and no behaviour of the list; it adds one test.

- **Departemen** (any of / none of): the department catalogue's choices, matched
  through the slip's NIK, so the choices do not depend on the day. It is never
  offered to a department-scoped account, and a `department` written into the
  URL by hand shows no pill and cannot widen what that account sees.
- **Tipe** (Tetap, Spare): any of, none of, and "kosong" (`role=empty`), which
  finds slips printed before the line existed. "None of Spare" keeps them, as
  they are not spares; "not empty" is the slips that carry a kind.
- **Shift** (Siang, Malam): any of and none of, with no default.
- **Printer** (any of / none of): the printer the slip was sent to, its choices
  from `GET /v1/tickets/printers/options` (every printer, switched off or not;
  review fix 2026-12-14). "None of" keeps a slip with no printer.
- **Jam** sorts by the tap time (`sort=at.desc` on the first click, `at.asc` on
  the second, the default order on the third, never written), across days, with
  the slip's id breaking ties, so equal rows keep their place between requests
  and across page boundaries.
- **The counts follow the filters.** Tercetak, gagal and kering in the footer
  count the whole filtered set under every pill above, not the page.
- **Who can read the choices.** An account holding only `tiket` view reads both
  the Departemen choices (the one catalogue the grant opens) and the printers
  (`GET /v1/tickets/printers/options` for the filter, `GET
/v1/tickets/printers` for the reprint dialog, both refused 403 without the
  grant).
- **Tests.** The HTTP tests (`apps/api/src/modules/ticket/test/index.test.ts`)
  hold each pill with each operator (Tipe empty included), the counts under a
  filter, the Jam sort both ways, the tie-break, a page boundary, and, added
  here, the printer choices for a `tiket`-view-only account and their refusal
  without the grant. The declaration, URL state, pill fields and prefetch key
  are tested in `apps/web/lib/ticket-*.test.ts`.
- **Checked in headless Brave** (light and dark, 400 fixture slips on two days
  in the worktree's own database): each pill added from "Tambah filter", its
  operator switched, the URL and footer counts following, the pill rows showing
  only the chosen department, kind, shift or printer; Jam through its three
  clicks; a refresh keeping the view; a department-scoped account whose menu
  offers Tipe, Shift, Status and Printer but no Departemen.
- The OpenAPI baseline is unchanged: no route moved.

## #196 Fleet selection list for the pickers

Part of spec #191, ahead of the paged fleet list: a picker needs every choice it
may offer, so it stops reading the list screen's rows (a selection list in the
ADR-0012 sense). Nothing on screen changes.

- **`GET /v1/fleets/options`** answers every formation, active or not, unpaged
  and slim: `id`, `leaderUnitId`, `leaderCode`, `workArea`, `active` and
  `unitIds` (the members, without the leader), ordered by leader code.
- **Grants** are the fleet list's: view on `fleet-setting` or `display-fleet`.
- **Its readers** are the Display wall list (naming a wall's formations), the
  wall form and its prefetch (offering them), and the Fleet Setting form
  (leaving out the units another formation holds).

## #197 Setting Fleet list: paging, search and Status

Part of spec #191. Setting Fleet follows the list and filter standards
(ADR-0012, ADR-0013): the server pages it and the URL holds its view. The
support and no-fleet viewers are unchanged; the support dialog is under #201
and the add and edit form under #199 and #200, below.

- **Default view.** Page 1, 10 formations (5, 10 or 25 offered), no search, no
  filter: a bare `/fleet-setting`. The first page arrives with the HTML. Back, a
  refresh or a shared link returns to the same view; a page past the last clamps
  to the last.
- **Order.** Active formations first, then by leader code. Not sortable.
- **Search** matches the leader code, every member unit's code, the work area
  and every ride's code (the leader's and the members'), so "which formation is
  DT4027 in" is one search.
- **Status** (Aktif, Nonaktif; any of or none of) reads the formation's own
  active flag.
- **The fixed entries** (Support, Tanpa fleet, Fleet Spare) sit above the
  formations on every page, outside the total, and are hidden while a search or
  a filter is applied. A list with no formation still shows them.
- **Footer.** Which formations of how many, over the whole filtered set.
- **Bulk delete** keeps its selection across pages, searches and filters (not
  across a reload), the header checkbox ticks only the page shown, and the
  confirmation lists the leader code of every selected formation.
- **`GET /v1/fleets`** takes `q`, `status`, `page` and `pageSize` and answers
  `{ rows, total, page, pageSize }`, each row a formation as before. There is no
  unbounded mode: a picker reads `GET /v1/fleets/options` (#196). Grants are
  unchanged (view on `fleet-setting` or `display-fleet`).

## #198 Setting Fleet Angkutan pill

Part of spec #191, on top of _#197 Setting Fleet list_.

- **Angkutan** filters the formations by their rides. Its choices are the
  active BUS and MANHAUL TRUCK units, buses first. A formation is judged across
  every unit in it, the leader included:
  - **salah satu dari**: at least one unit rides one of the chosen vehicles.
  - **bukan salah satu dari**: no unit rides any of them.
  - **kosong**: no unit has a ride.
  - **tidak kosong**: at least one unit has a ride.
- It combines with the search and Status, and hides the fixed entries like any
  other filter.
- **`GET /v1/fleets`** takes `transport` in the list filter grammar (ADR-0013):
  `in.<unit ids>`, `notin.<unit ids>`, `empty` or `notempty`. A value it cannot
  read is ignored.

## #201 Tambah ke Support on the form standard

Part of spec #191. The dialog behind the Support entry's add button follows the
create/edit form standard (ADR-0015). What it writes, the route and the Support
and Tanpa fleet viewers are unchanged.

- **Refused on the field.** Pressing the save button with no unit chosen marks
  the unit picker; a blank work location is marked on that unit's own row. The
  first wrong field in on-screen order is focused and scrolled into view, and a
  field's error clears when that field changes.
- **The API's refusals** that name a row's location or ride land on that row.
  The route's own refusals (a unit already in a formation, a ride that is not a
  BUS or MANHAUL TRUCK, a unit no longer in master) name no field, so they are a
  toast with the API's message.
- **The save never gets stuck.** The button is disabled and reads "Menyimpan…"
  only while the request runs. After a refusal or a network failure the dialog
  stays open with every chosen unit, location and ride kept.

## #199 Setting Fleet: the fleet form on its own pages

Part of spec #191. **Behaviour change:** adding and editing a formation is no
longer a dialog on the list. Tambah Fleet opens `/fleet-setting/new` and a
row's edit opens `/fleet-setting/:id/edit`, both following ADR-0015. The dialog
is gone.

- **By id.** The edit address holds the formation's id, so it stays valid when
  the leader changes. A disbanded or unknown id is the not-found page.
- **Manage only.** A view-only account is offered no way in, and both addresses
  are the not-found page for it.
- **Leader.** A searchable picker showing each unit's code and model · brand,
  empty on a new formation. Any unit may lead.
- **Held units are left out** of both the leader picker and the member list: a
  unit another formation holds, as leader or as member. The formation being
  edited keeps offering its own.
- **Members and rides** work as before: a searchable checklist with its count
  against the maximum, and each unit's ride from the BUS and MANHAUL TRUCK
  select, with "samakan semua" copying the leader's to every unit.
- **Simpan** marks a missing leader, a missing work area and too few members on
  their fields and focuses the first; a twenty-first member is refused on the
  Unit field as it is ticked. A leader or member another admin took meanwhile
  is marked on its picker. Any other refusal of the API is marked on the field
  it names (#200, below), and is otherwise a toast in its own words. A failed
  save keeps everything typed and the button usable.
- **Unsaved changes** are confirmed before a refresh, a closed tab or Batal.
  There is no "Simpan & tambah lagi".
- **Return.** Save and Batal go back to the list as it was (search, Status,
  page, page size), as do Cancel and a completed import on the import page. Only
  the list's own path with at most a query string is followed; anything else is
  the bare list.
- **`GET /v1/fleets/:id`** answers one formation in the list's row shape. View
  on `fleet-setting` only (`display-fleet` is refused); 404 `fleet_not_found`
  for a disbanded one.

## #200 Setting Fleet: composition refusals on their fields

Part of spec #191, on top of _#199 Setting Fleet: the fleet form on its own
pages_. A refused create or edit now lands on the field it is about, in the
API's own words.

| Refusal                                                                            | `code`                                                    | Shown on         |
| ---------------------------------------------------------------------------------- | --------------------------------------------------------- | ---------------- |
| The leader ticked as its own member                                                | `leader_is_member`                                        | Leader           |
| The leader hauls for another formation                                             | `leader_in_fleet`                                         | Leader           |
| The leader already leads another formation                                         | `fleet_exists` (409)                                      | Leader           |
| Members haul for another formation, named                                          | `members_in_fleet`                                        | Unit             |
| A member leads another formation, named                                            | `members_lead_fleet`                                      | Unit             |
| Too few or too many members                                                        | `validation_failed`                                       | Unit             |
| A bound checked after repeated ids are dropped, unreachable while the minimum is 1 | `members_out_of_bounds`                                   | Unit             |
| A ride that is not a BUS or MANHAUL TRUCK                                          | `ride_not_vehicle`                                        | That unit's ride |
| A ride keyed by a unit outside the formation                                       | `ride_outside_fleet`                                      | A toast          |
| A leader, member or ride gone from master                                          | `leader_not_found`, `members_not_found`, `ride_not_found` | A toast          |

- **`transports` is keyed by the formation's own units.** A key that is neither
  the leader nor a member is refused, a `null` value included, so a save never
  sets or clears another unit's ride. The form never sends one.
- **`POST /v1/fleets`** and **`PATCH /v1/fleets/:id`**: the composition
  refusals are 422 with a code of their own and `field`, the body field at fault
  (`leaderUnitId`, `unitIds` or `transports`); a `transports` refusal also
  carries `unitId`, the unit whose ride it is. They used to be
  `validation_failed` with no field. The messages are unchanged. The bounds are
  the body schema's refusal, whose `errors` name `unitIds`.
- **Anything else** is a toast. Everything typed is kept either way.
- **The fleet import** runs the same composition check and keeps reading its
  message: its preview is unchanged.

## #221 The date filter's calendar: the arrows and the month grid

Every date filter's calendar (Karyawan, Attendance, Monitoring FTW, Tiket,
Laporan, Data Roster, Koreksi Roster) behaves the same; this is the shared
`Calendar`, not a per-screen rule.

- **The arrows** ‹ and › move both months by one and leave the calendar open.
  They used to close it: the click re-rendered the arrow it hit, and the
  popover read the detached target as a click outside. An outside click and
  Escape still close it, and closing still discards the draft.
- **The month title** of either month opens a **month grid** in place of the
  two months: the twelve months of one year under a year stepper (‹ year ›).
  Picking a month shows it where the clicked title was and returns to the days;
  the month the title showed is marked. So any month of any year is one or two
  clicks from the open calendar.
- **Bounds:** a field's `min`/`max` still decide what can be picked. A month
  with no day inside them cannot be picked, and the stepper does not step to a
  year with none. The day arrows are not bounded: they show months whose days
  are all disabled, as before; the month grid then opens on the bound's month,
  never on a year with nothing to pick.
- **Keyboard:** the title is a button. Opening the grid puts the focus on the
  month shown; the arrows walk the three-column grid (Home/End to the year's
  ends, off its edge into the next or previous year, never into a year out of
  bounds), Tab reaches the stepper, Enter or Space picks, and the focus goes
  back to a day of the picked month: the same day of the month, kept inside
  the month and the bounds. Escape in the month grid goes back to the days
  with the focus on the title; Escape anywhere else closes the calendar. After
  the arrows move the months, Tab still enters the grid on a shown day that
  can be picked.

## #241 Dashboard figures say whom they are about

Parent spec #240; this ticket is its first slice (the Tidak tap card, the two
FTW cards' denominators, and Hadir and SIMPER leaving). "The dashboard —
shipped" above is corrected where it stated the old rule and points here for
the reasons.

- **The primary reader** is the mining shift supervisor or the operations
  admin, whose job is a qualified, fit operator on every unit. Other
  departments now use UNIVERSE too, but for them it is a tap at a booth and a
  slip; the Dashboard was never redrawn for them.
- **Alarm versus information.** A figure raises an alarm only when somebody
  can and should act on it that shift. Alarms: _Tidak lolos FTW_, _Belum
  upload FTW_, _Tidak tap_, _Unit tidak terisi_. Information: _ACTUAL shift
  ini_, _Unit terisi_, _Unit breakdown_ and the four charts.
- **Every card names its population.** _Tidak tap_ reads "N dari M operator";
  the two FTW cards read "dari M wajib FTW" (`en`: "FTW-obliged"). Populations
  come from domain terms, not department names: an Operator (GLOSSARY: an
  active employee whose position is allocated units) or an FTW-obliged person.
  Department stays the _scope_, who may see what.
- **Reversal: attendance is now narrowed to Operators.** The old rule held that
  everybody rostered is expected at the gate. On 2026-12-01 (day shift) the card
  read **377 not tapped, and 1 of them was an Operator** (Operators: 287
  rostered, 286 tapped; everybody: 1025 rostered, 648 tapped). The rest were
  non-operators in departments whose tap rates are low every day (Rental 1 of
  86, Cost Control 0 of 12, Maintenance 97 of 189), and some of them clock in
  on machines UNIVERSE does not read, so the figure did not even mean absent. A
  red number nobody can act on every morning is how a dashboard stops being
  trusted. Non-operator attendance leaves the Dashboard; the Attendance menu
  remains the place to look people up. Do not widen the card again without a
  new grill: UNIVERSE cannot claim a non-operator is absent.
- **Tidak tap replaces "Belum absen"**, which used a term the glossary avoids
  (a missing tap is not an absence; see **No-show**).
- **One Operator rule.** `operatorWhere` (`modules/readiness/operator.ts`) is
  held beside the FTW-obliged rule, which is built on it, and is read by both
  the Tidak tap aggregate and the dashboard analytics. For an all-scope caller
  `operatorTaps.scheduled - operatorTaps.tapped` equals the sum of the Rasio
  Operator chart's `noFinger` for the same shift; a test holds that.
- **Hadir and the SIMPER card are removed**, with their payload sections and
  strings. Hadir only restated Tidak tap with the sign reversed, and SIMPER
  expiry is not a shift matter; the `simper` section and its query left the
  API as well, since a figure no screen reads has still crossed the wire.
- **Payload (contract change, OpenAPI baseline refreshed):** `attendance` is
  replaced by `operatorTaps: { scheduled, tapped } | null` — Operators rostered
  for the desk shift in the caller's scope, and how many have an IN tap in that
  shift's own column — gated on the `attendance` grant. `ftw` keeps its shape.
  `simper` is gone. The Dashboard is web-only: no phone contract impact.

## #242 Dashboard: self sees its own day; a scope without Operators gets no people cards

Parent spec #240; second slice. Each reader is sent only the sections that can
be about them.

- **A `self` account is sent `date`, `shift` and `me`, and nothing else.** The
  people cards counted the reader as 0 or 1 of themselves, which is their own
  day in a more confusing form. The machine-shaped sections (units, board,
  ingest, charts) go too, even when the role grants their menus: they are the
  site's picture, and a `self` account is not given the site. The personal
  strip ("you are on D, you tapped at 04:45, you are on DT4023") is the whole
  page. The check is on the caller's effective scope, not on the grants.
- **A scope that holds no Operator gets no people cards.** `operatorTaps` and
  `ftw` are null when no active Operator is inside the caller's scope (a Rental
  manager, say), because "0 of 0" reads as "all clear" and a Rental manager used
  to see an FTW section over an empty population. This asks whether the scope
  _holds_ Operators, not whether any is rostered today: a department whose
  Operators are all off tonight still reads zero. Null keeps meaning "no card
  here"; zero still means "counted, and none".
- **Sections the grants open stay.** The same caller keeps `units`, `ingest`,
  `allocation` and `analytics` by grant alone, and keeps `me`: these describe
  the site, not a department, and are scoped by grant (see the module header).
- **Skeleton.** The first-load skeleton predicts the strip only for a `self`
  principal. It cannot tell a no-Operator department from grants alone, so
  such an account may briefly see people placeholders before the payload
  removes them; this was accepted rather than adding a request to predict it.
- **Contract:** no schema shape changed in this ticket, so the OpenAPI baseline
  is untouched; the schema comment on `DashboardSchema` states the three
  reasons a section is null. The Dashboard is web-only: no phone contract
  impact.

## #243 The personal strip for a non-operator

Parent spec #240. The strip is the signed-in person's own day, above the cards.
It used to read the same for everybody, which showed an FTW and a unit to
people who can never have either, and flagged their missing filing in red.

- **An Operator's strip is unchanged:** roster, FTW, tap and unit, a missing
  tap or filing still a warning.
- **A non-operator sees roster code and tap only.** An FTW is owed only by
  somebody FTW-obliged, and a unit is only ever seated on an Operator, so for
  anybody else those two facts are not "missing", they never apply.
- **A missing tap is neutral:** the strip says "belum ada tap yang diterima"
  (`en`: "No tap received yet") in the neutral tone, never a warning. Some
  people clock in on machines UNIVERSE does not read, so
  the strip must not tell them they are absent (GLOSSARY: **No-show**). An
  Operator's missing tap keeps its warning: for them it is something to do
  before the shift.
- **Contract (OpenAPI baseline refreshed):** `me` carries `operator: boolean`,
  by `operatorWhere`, the same rule the Tidak tap card and the charts read. It
  follows the person, not the account's scope. The Dashboard is web-only: no
  phone contract impact.
