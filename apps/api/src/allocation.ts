/**
 * The allocation engine: one shift's board, resolved from the standing plan
 * and what readiness turned out to be.
 *
 * PLAN says who *should* take each unit. This says who may, on one date, for
 * one shift — and where the plan came up short, who filled the gap. It runs
 * from `spare-validate`, which now fires twice a day, once per shift, and the
 * stage row says which.
 *
 * The order of business:
 *
 *   1. every unit allocation is about — active, not broken down, in a
 *      formation or flagged support (`fleet-scope.ts`). Driven by `units`, so
 *      a unit nobody is planned on is still a vacancy; standby units take
 *      part (owner, 2026-09-15)
 *   2. of its standing operators rostered to *this* shift, the one who is
 *      ready and eligible keeps the unit (ties: a slip already naming the
 *      unit, then the earlier tap, then NIK)
 *   3. everything else is a vacancy, and a vacancy is the thing the board
 *      exists to make visible
 *   4. spares — allocatable operators rostered to this shift with no seat —
 *      whose tap passed fill vacancies in Prioritas Alokasi order, subject to
 *      the same SIMPER and department rules PLAN enforces. Each vacancy takes
 *      an unattached spare before a standing one, then the highest SIMPER
 *      class in the unit's type (`spare-class.ts`), then the earlier tap
 *
 * Reads only local tables. The readiness snapshots were pulled hours earlier
 * by the ingest stages; nothing here opens a socket to an external source.
 */

import { and, asc, eq, inArray, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type { ShiftKind } from "@universe/contracts";

import { db, schema } from "./db/index";
import { rosterDayInForce } from "./modules/roster/service";
import { takesPartInAllocation } from "./fleet-scope";
import { judge, shiftIn, type Readiness } from "./modules/readiness/model";
import {
  pairingRefusal,
  type AllocPerson,
  type AllocUnit,
} from "./routes/fleet-allocation";
import { localDate } from "./modules/muster/service";
import { normalizeNik } from "./modules/external-sources/service";
import { classIn, simperClasses } from "./spare-class";

export type BoardSlot = {
  unitId: string;
  unitCode: string;
  employeeId: string | null;
  source: "plan" | "spare" | null;
  tappedAt: string | null;
  /** Why the planned operator lost the unit, for the screen that shows it. */
  readiness: Readiness | null;
  /**
   * Which of the board's own groups this unit sat in.
   *
   * The leader's code, or `SUPPORT_GROUP` for a unit that belongs to no
   * formation. A key rather than a fleet id, because the id is the thing that
   * does not survive: `storeBoard` resolves it against the rows it has just
   * written.
   */
  groupKey: string | null;
  /** Where this unit worked, and what carried its crew — copied, like the rest. */
  workArea: string | null;
  transportCode: string | null;
};

/**
 * The key the one support group is filed under, in a namespace of leader unit
 * codes. Not a unit code — no unit may be called this — so it cannot collide.
 */
export const SUPPORT_GROUP = "\u0000support";

/**
 * One formation as it stood when the board was built.
 *
 * Copied onto the board rather than referenced, because Fleet Setting is
 * rewritten between shifts and a board is a record of a shift that has already
 * happened. See `fleet_actual_fleets` for the full reasoning.
 */
export type BoardFleet = {
  kind: "fleet" | "support";
  /** Null on the support group, which was copied from no formation. */
  sourceFleetId: string | null;
  /** Null on the support group, which has no leader. */
  leaderCode: string | null;
  /** Null on the support group, whose units work in different places. */
  workArea: string | null;
};

export type Board = {
  date: string;
  shift: ShiftKind;
  fleets: BoardFleet[];
  slots: BoardSlot[];
};

/* ------------------------------------------------------------- the inputs */

export type Candidate = {
  person: AllocPerson;
  readiness: Readiness;
};

/**
 * Everyone the engine may consider, judged.
 *
 * One pass over employees, roster, and both snapshots — the readings join on
 * normalized NIK because that is the only key the sources share with us, and
 * the snapshot tables deliberately carry no foreign key to `employees`.
 */
export async function candidates(
  date: string,
  shift: ShiftKind,
  deadline: string,
  ftwDeadlineAt: string
): Promise<Map<string, Candidate>> {
  const people = await db
    .select({
      id: schema.employees.id,
      nik: schema.employees.nik,
      name: schema.employees.name,
      statusValue: schema.employees.status,
      departmentId: schema.employees.departmentId,
      simperExp: schema.employees.simperExp,
      positionName: schema.positions.name,
      fleetAllocation: schema.positions.fleetAllocation,
      code: schema.rosterDays.code,
    })
    .from(schema.employees)
    .innerJoin(
      schema.positions,
      eq(schema.positions.id, schema.employees.positionId)
    )
    .innerJoin(
      schema.rosterDays,
      and(
        eq(schema.rosterDays.employeeId, schema.employees.id),
        eq(schema.rosterDays.date, date)
      )
    )
    .where(
      and(
        eq(schema.employees.status, "aktif"),
        eq(schema.positions.fleetAllocation, true),
        eq(schema.rosterDays.code, shift === "day" ? "D" : "N"),
        rosterDayInForce
      )
    );

  if (!people.length) return new Map();

  const niks = people.map((p) => normalizeNik(p.nik));
  const [ftwRows, fingerRows] = await Promise.all([
    db
      .select()
      .from(schema.ftwReadings)
      .where(
        and(
          eq(schema.ftwReadings.date, date),
          inArray(schema.ftwReadings.nik, niks)
        )
      ),
    db
      .select()
      .from(schema.fingerReadings)
      .where(
        and(
          eq(schema.fingerReadings.date, date),
          inArray(schema.fingerReadings.nik, niks)
        )
      ),
  ]);
  const ftwByNik = new Map(ftwRows.map((r) => [r.nik, r]));
  const fingerByNik = new Map(fingerRows.map((r) => [r.nik, r]));

  const map = new Map<string, Candidate>();
  for (const person of people) {
    const nik = normalizeNik(person.nik);
    map.set(person.id, {
      person,
      // Judged as if FTW were required. A unit that does not require it asks
      // again with `requiresFtw: false` — the same person can be ready for one
      // unit and not another, and that is a property of the pairing.
      readiness: judge({
        ftw: ftwByNik.get(nik) ?? null,
        finger: shiftIn(fingerByNik.get(nik) ?? null, shift),
        requiresFtw: true,
        deadline,
        ftwDeadline: ftwDeadlineAt,
      }),
    });
  }
  return map;
}

/** employeeId → the SIMPER codes they hold, loaded once for the whole pass. */
async function skillsByEmployee(
  employeeIds: string[]
): Promise<Map<string, Set<string>>> {
  const map = new Map<string, Set<string>>();
  if (!employeeIds.length) return map;
  const rows = await db
    .select()
    .from(schema.employeeSkills)
    .where(inArray(schema.employeeSkills.employeeId, employeeIds));
  for (const row of rows) {
    const set = map.get(row.employeeId) ?? new Set<string>();
    set.add(row.simperCodeId);
    map.set(row.employeeId, set);
  }
  return map;
}

/**
 * `"nik|unit"` for every slip of this shift that named a unit.
 *
 * Failed prints count: the row is the claim, and the paper can be printed
 * again from the Tiket menu.
 */
export async function ticketedSeats(
  date: string,
  shift: ShiftKind
): Promise<Set<string>> {
  const rows = await db
    .select({
      nik: schema.tickets.nik,
      unit: sql<string | null>`${schema.tickets.fields}->'seat'->>'unit'`,
    })
    .from(schema.tickets)
    .where(and(eq(schema.tickets.date, date), eq(schema.tickets.shift, shift)));
  return new Set(rows.filter((r) => r.unit).map((r) => `${r.nik}|${r.unit}`));
}

/* -------------------------------------------------------------- the board */

/** The unit a formation is named by, and the vehicle a unit's crew rides. */
const fleetLeader = alias(schema.units, "fleet_leader");
const transport = alias(schema.units, "unit_transport");

/**
 * Build one shift's board. Pure of side effects — `storeBoard` writes it.
 *
 * Throws when the shift has no active `finger-in` stage: with no deadline
 * there is no pass rule, and inventing one is worse than refusing. An early
 * default fails every operator, a late one passes every operator, and neither
 * is visible on the screen that results.
 */
export async function buildBoard(
  date: string,
  shift: ShiftKind,
  deadline: string,
  ftwDeadlineAt: string
): Promise<Board> {
  /*
   * Driven by `units`, not by `fleet_plan_slots`.
   *
   * It used to be the other way round, and that hid the units that most needed
   * showing: a unit the plan has no standing pairing for is idle by default,
   * and building the board from PLAN meant it never appeared as a vacancy at
   * all. Nine of fifteen units were invisible on the site's first real board,
   * which reported one idle unit while ten had nobody on them.
   *
   * PLAN answers "who usually drives this", not "which units exist". Only
   * `units` can answer the second, so the join goes the other way and the
   * pairing is optional.
   */
  const planned = await db
    .select({
      unitId: schema.units.id,
      unitCode: schema.units.code,
      departmentId: schema.units.departmentId,
      departmentName: schema.departments.name,
      simperCodeId: schema.units.simperCodeId,
      simperCodeName: schema.simperCodes.name,
      /*
       * Where this machine sits in the yard's own order of importance, from
       * the Prioritas Alokasi screen. Null when nobody has ranked its
       * description — such a unit is crewed after every ranked one rather than
       * before, so a machine imported this morning cannot take a seat from one
       * somebody deliberately put first.
       */
      priority: schema.allocationPriorities.rank,
      requiresFtw: schema.units.ftw,
      /** Which ladder a spare's SIMPER class is read on for this unit. */
      typeId: schema.units.typeId,
      /** Null for a unit the plan says nothing about. */
      employeeId: schema.fleetPlanSlots.employeeId,
      /*
       * The formation, read once here and then copied onto the board.
       *
       * `isFleetConfigured` below already guarantees every unit in this list
       * is in one, so these are non-null in practice; the join is left outer
       * because the compiler cannot know that and a crash on a board is worse
       * than a null.
       */
      fleetId: schema.fleets.id,
      fleetLeaderCode: fleetLeader.code,
      /* On the unit, not on the fleet. A support unit has one too, and a
         formation's area is simply its leader's — the members are held to the
         same value on write. */
      workArea: schema.units.workArea,
      transportCode: transport.code,
    })
    .from(schema.units)
    .leftJoin(
      schema.fleetPlanSlots,
      eq(schema.fleetPlanSlots.unitId, schema.units.id)
    )
    .leftJoin(
      schema.departments,
      eq(schema.departments.id, schema.units.departmentId)
    )
    .leftJoin(
      schema.simperCodes,
      eq(schema.simperCodes.id, schema.units.simperCodeId)
    )
    /* Plain equality: `description` is `notNull` on both sides, so a unit with
       no description written joins on the empty string like any other value —
       and that empty description is a real line on the screen rather than a
       row that quietly loses its rank. */
    .leftJoin(
      schema.allocationPriorities,
      eq(schema.allocationPriorities.description, schema.units.description)
    )
    /* A unit belongs to a formation by either route — leading it or hauling
       for it — so the condition is an `or` rather than one foreign key. Both
       columns are unique, so neither route can double a row. */
    .leftJoin(schema.fleetUnits, eq(schema.fleetUnits.unitId, schema.units.id))
    .leftJoin(
      schema.fleets,
      or(
        eq(schema.fleets.leaderUnitId, schema.units.id),
        eq(schema.fleets.id, schema.fleetUnits.fleetId)
      )
    )
    .leftJoin(fleetLeader, eq(fleetLeader.id, schema.fleets.leaderUnitId))
    .leftJoin(transport, eq(transport.id, schema.units.transportUnitId))
    .where(
      and(
        eq(schema.units.active, true),
        /* A broken unit needs no operator, so it is no vacancy (owner). A
           standby unit still does: it keeps its formation and is allocated
           like any other (owner, 2026-09-15, reversing the earlier rule). */
        eq(schema.units.breakdown, false),
        /*
         * And somebody configured it in Fleet Setting (owner, 2026-08-31).
         *
         * "Driven by units" above still holds — the board is built from the
         * machines, not from PLAN, so a configured unit with no standing
         * pairing is still a vacancy. What narrowed is *which* machines the
         * board is about. Unscoped it covered the whole register: 447 slots
         * against 75 configured units, where every forklift, lowboy and
         * ambulance stood as a permanently idle red card nobody would fill —
         * 251 empty slots on the last board, and an idle card that is always
         * there is one nobody reads.
         *
         * Since 2026-09-04 that also admits **support units** — a dozer, a
         * water truck, a spare digger. They work without a formation and still
         * need an operator; what changed is that Fleet Setting now names them
         * a work area and a ride, so "in no formation" stopped being a
         * reliable stand-in for "not our business". The cost of the original
         * rule remains for everything else: a unit configured nowhere is not
         * allocated and not reported as idle either.
         */
        takesPartInAllocation(schema.units.id, schema.units.fleetSupport)
      )
    )
    .orderBy(asc(schema.units.code));

  const pool = await candidates(date, shift, deadline, ftwDeadlineAt);
  const skills = await skillsByEmployee([...pool.keys()]);
  const classes = await simperClasses(db, [...pool.keys()]);
  const ticketed = await ticketedSeats(date, shift);
  const today = localDate(new Date());

  // Deliberately not cast: `AllocUnit` is what `unitByCode` returns, and
  // letting the compiler check the shape is what keeps this in step with it.
  const unitOf = (row: (typeof planned)[number]): AllocUnit => ({
    id: row.unitId,
    code: row.unitCode,
    departmentId: row.departmentId,
    departmentName: row.departmentName,
    simperCodeId: row.simperCodeId,
    simperCodeName: row.simperCodeName,
  });

  const eligible = (unit: AllocUnit, candidate: Candidate) =>
    pairingRefusal(unit, candidate.person, {
      holdsCode: unit.simperCodeId
        ? (skills.get(candidate.person.id)?.has(unit.simperCodeId) ?? false)
        : false,
      today,
    }) === null;

  /** A candidate is ready for *this* unit — FTW only where the unit wants it. */
  const readyFor = (requiresFtw: boolean, candidate: Candidate): Readiness =>
    requiresFtw
      ? candidate.readiness
      : {
          ...candidate.readiness,
          ftw: "not-required",
          passed: candidate.readiness.finger === "pass",
        };

  /* --- 1. the units, and which of them the plan still covers --------------- */

  const byUnit = new Map<string, (typeof planned)[number][]>();
  for (const row of planned) {
    const list = byUnit.get(row.unitId) ?? [];
    list.push(row);
    byUnit.set(row.unitId, list);
  }

  /*
   * The groups this board is about, copied as they stand right now.
   *
   * Gathered from the same rows the slots are, so the board cannot end up
   * naming a formation none of its units is in. Keyed by leader code because
   * that is what a slot carries and what the yard calls the formation; the
   * fleet id rides along only as a breadcrumb back to Fleet Setting.
   *
   * Plus at most one support group, added only when a support unit is actually
   * on the board — an empty "Support" heading on a wall says nothing.
   */
  const fleets = new Map<string, BoardFleet>();
  for (const row of planned) {
    const key =
      row.fleetId && row.fleetLeaderCode ? row.fleetLeaderCode : SUPPORT_GROUP;
    if (fleets.has(key)) continue;
    fleets.set(
      key,
      key === SUPPORT_GROUP
        ? {
            kind: "support",
            sourceFleetId: null,
            leaderCode: null,
            workArea: null,
          }
        : {
            kind: "fleet",
            sourceFleetId: row.fleetId,
            leaderCode: row.fleetLeaderCode,
            workArea: row.workArea,
          }
    );
  }
  const groupOf = (row: (typeof planned)[number]) =>
    row.fleetId && row.fleetLeaderCode ? row.fleetLeaderCode : SUPPORT_GROUP;

  const slots: BoardSlot[] = [];
  const taken = new Set<string>();

  for (const [unitId, rows] of byUnit) {
    const first = rows[0]!;
    const unit = unitOf(first);
    /*
     * Which of the unit's standing operators drives it today.
     *
     * Normally a list of one: PLAN pairs a unit with a Day operator and a
     * Night one. Normally, not always — the pair is checked against the roster
     * on the day it is *made* (`routes/fleet-allocation`), and nothing rechecks
     * it afterwards, so a shift swap, or a roster uploaded after the pairing,
     * can put both partners on the same shift.
     *
     * Until 2026-09-05 the first row simply won, and "first" was whatever
     * order the join happened to return — in practice who was paired first,
     * possibly months ago, which is not a fact about today. The yard's answer
     * is the tap: of two operators who both turned up, the earlier one takes
     * the unit. Ready-and-eligible outranks the tap, so a partner who failed
     * FTW no longer takes the unit down with them while the other stands
     * there able to drive it.
     */
    const tap = (c: Candidate) =>
      // Nulls last: somebody who never tapped must not win a tie-break
      // against somebody who did.
      c.readiness.tappedAt ?? "\uffff";
    const fit = (c: Candidate) =>
      Number(readyFor(first.requiresFtw, c).passed && eligible(unit, c));
    /*
     * Already handed this unit on paper (owner, 2026-09-15).
     *
     * Before the board exists, a partner's first-finger slip names the unit
     * if he was ready when he tapped. A partner who tapped earlier but was
     * ready only later — his FTW arrived after — used to outrank him here on
     * the clock, and the man holding a slip for the unit found it given away.
     * The slip already in somebody's hand wins among the ready.
     */
    const held = (c: Candidate) =>
      Number(ticketed.has(`${c.person.nik}|${first.unitCode}`));
    const holder = rows
      .map((r) => (r.employeeId ? pool.get(r.employeeId) : undefined))
      .filter((c): c is Candidate => c !== undefined)
      .sort(
        (a, b) =>
          fit(b) - fit(a) ||
          held(b) - held(a) ||
          tap(a).localeCompare(tap(b)) ||
          a.person.nik.localeCompare(b.person.nik)
      )[0];
    const readiness = holder ? readyFor(first.requiresFtw, holder) : null;

    if (holder && readiness?.passed && eligible(unit, holder)) {
      taken.add(holder.person.id);
      slots.push({
        unitId,
        unitCode: first.unitCode,
        employeeId: holder.person.id,
        source: "plan",
        tappedAt: readiness.tappedAt,
        readiness,
        groupKey: groupOf(first),
        workArea: first.workArea,
        transportCode: first.transportCode,
      });
    } else {
      slots.push({
        unitId,
        unitCode: first.unitCode,
        employeeId: null,
        source: null,
        tappedAt: null,
        readiness,
        groupKey: groupOf(first),
        workArea: first.workArea,
        transportCode: first.transportCode,
      });
    }
  }

  /* --- 2. the spares: tier, SIMPER class, then tap ------------------------ */

  /*
   * Who is already on a unit — `taken`, which at this point holds exactly the
   * standing operators step 1 seated, and nobody else.
   *
   * It used to be every operator PLAN *named*, seated or not. That was the
   * same conflation as above and it cost more: when two partners shared a
   * shift, the one who lost the unit was struck out of the spare pool too,
   * so a man who had passed FTW and tapped in could not be sent to any other
   * vacancy. He was not on the board and nothing said why — only the audit
   * table showed him, as "tidak kebagian" (2026-09-05).
   */

  /**
   * Everyone in the pool who holds a standing unit *somewhere*.
   *
   * Not the same as `taken`, which is about this board: an operator whose unit
   * is broken down, on standby, in no formation — or taken by their own shift
   * partner — holds a unit in PLAN and no seat here, so they arrive in the
   * spare pool alongside people who hold nothing at all. This set is what
   * tells the two apart.
   */
  const standing = new Set<string>();
  if (pool.size) {
    const rows = await db
      .select({ employeeId: schema.fleetPlanSlots.employeeId })
      .from(schema.fleetPlanSlots)
      .where(inArray(schema.fleetPlanSlots.employeeId, [...pool.keys()]));
    for (const row of rows) standing.add(row.employeeId);
  }

  const spares = [...pool.values()]
    .filter((c) => !taken.has(c.person.id))
    .filter((c) => c.readiness.finger === "pass")
    .sort((a, b) => {
      /*
       * A spare who holds no unit anywhere goes first (owner, 2026-09-01).
       *
       * Everyone here is unattached *today*, but not for the same reason: some
       * hold nothing at all, others hold a machine that is broken down, on
       * standby, or in no formation. Seating the second group on somebody
       * else's unit is the expensive placement — when their own machine comes
       * back, taking it means pulling them off a seat and opening a fresh
       * vacancy mid-shift, which the application does not handle and a
       * supervisor has to sort out by hand.
       *
       * Ordering, never filtering: if no unattached spare can take a unit —
       * wrong SIMPER, wrong department, none left — a standing holder still
       * gets it. A seat left empty beside somebody able to fill it would cost
       * far more than the reshuffle this avoids.
       *
       * The price is that first-come-first-served no longer holds across the
       * whole pool: an unattached spare who tapped at 05:10 now outranks a
       * standing holder who tapped at 04:48. Accepted knowingly — the tap
       * still orders each group internally.
       */
      const rank =
        Number(standing.has(a.person.id)) - Number(standing.has(b.person.id));
      if (rank !== 0) return rank;
      return (
        (a.readiness.tappedAt ?? "").localeCompare(
          b.readiness.tappedAt ?? ""
        ) ||
        // Two taps in the same second must not place arbitrarily, or a board
        // regenerated differs from the one people already read.
        a.person.nik.localeCompare(b.person.nik)
      );
    });

  /*
   * Vacancies in the yard's order of importance, not the register's.
   *
   * The loop below hands each spare to the first vacancy they fit, so the
   * order of this list *is* the priority. It used to be `slots` itself —
   * unit-code order — which is an accident of naming rather than a decision,
   * and here a systematically wrong one: excavator codes run smallest-first,
   * so the biggest diggers were crewed last (owner, 2026-09-09).
   *
   * Unranked pairs sort after every ranked one, so introducing a model cannot
   * quietly outrank a machine somebody placed on purpose.
   *
   * Ties fall back to each slot's own position, which is the database's
   * `asc(code)` — not to comparing the codes again here. Postgres and
   * `localeCompare` do not order these strings alike (punctuation and spaces
   * weigh differently), so re-deriving the order silently reshuffled boards
   * that had no priorities set at all. Carrying the index cannot drift.
   *
   * A copy: `slots` is the board's own order — how the wall and the detail
   * screen read it — and reordering that to suit the fill would change what
   * everybody sees to solve a problem only this loop has. The slots are the
   * same objects, so seating one here seats it there.
   */
  const given = new Map(slots.map((slot, index) => [slot.unitId, index]));
  const vacancies = [...slots].sort((a, b) => {
    const pa = byUnit.get(a.unitId)![0]!.priority;
    const pb = byUnit.get(b.unitId)![0]!.priority;
    return (
      (pa ?? Number.MAX_SAFE_INTEGER) - (pb ?? Number.MAX_SAFE_INTEGER) ||
      given.get(a.unitId)! - given.get(b.unitId)!
    );
  });

  const sit = (slot: BoardSlot, spare: Candidate, requiresFtw: boolean) => {
    taken.add(spare.person.id);
    slot.employeeId = spare.person.id;
    slot.source = "spare";
    slot.tappedAt = spare.readiness.tappedAt;
    slot.readiness = readyFor(requiresFtw, spare);
  };

  /*
   * First, the spares already holding a slip for a vacancy keep it
   * (2026-09-15). A board regenerated after the second finger used to refill
   * from the tap order again, and could hand a unit to a second spare while
   * the first walked around with paper naming it. Still subject to being
   * ready and eligible — a slip does not waive the rules that seated him.
   */
  for (const slot of vacancies) {
    if (slot.employeeId) continue;
    const row = byUnit.get(slot.unitId)![0]!;
    const unit = unitOf(row);
    const holder = spares.find(
      (c) =>
        !taken.has(c.person.id) &&
        ticketed.has(`${c.person.nik}|${slot.unitCode}`) &&
        readyFor(row.requiresFtw, c).passed &&
        eligible(unit, c)
    );
    if (holder) sit(slot, holder, row.requiresFtw);
  }

  /*
   * Then each vacancy takes, of the spares who may drive it, the one holding
   * the highest SIMPER class in its unit type (owner, 2026-11-05).
   *
   * `spares` is already in tier → tap → NIK order and the sort is stable, so
   * sorting the fits by tier and class alone leaves the tap deciding only
   * between equals. The tier stays first: a standing holder of a 200T code
   * still waits behind an unattached spare, for the reason above. A late tap
   * holding the bigger licence now outranks an early one holding a smaller —
   * the 2026-11-04 board put the spare holding nothing above EXC 470 on
   * EX4011 ahead of two holding codes up to the 200T and 250T diggers.
   * Vacancies run biggest-first, so the best licences go to the biggest seats
   * and the rest follow down the ladder; on that board the reorder filled the
   * same number of seats. Not in general: the loop is still greedy, and a
   * wide licence taken by a big seat can leave a rarer unit further down with
   * nobody (docs/prd.md, _Spares are ranked by SIMPER class_).
   */
  const tier = (c: Candidate) => Number(standing.has(c.person.id));
  for (const slot of vacancies) {
    if (slot.employeeId) continue;
    const row = byUnit.get(slot.unitId)![0]!;
    const unit = unitOf(row);
    const classOf = (c: Candidate) => classIn(classes, c.person.id, row.typeId);
    const [spare] = spares
      .filter(
        (c) =>
          !taken.has(c.person.id) &&
          readyFor(row.requiresFtw, c).passed &&
          eligible(unit, c)
      )
      .sort((a, b) => tier(a) - tier(b) || classOf(a) - classOf(b));
    if (spare) sit(slot, spare, row.requiresFtw);
  }

  return { date, shift, fleets: [...fleets.values()], slots };
}

/**
 * Replace the stored board for its date and shift.
 *
 * Replace, not append: regenerating is re-answering the same morning, and two
 * documents for one shift would leave a reader to guess which is in force.
 * Manual edits are lost by a regeneration — the board is never frozen and
 * keeps no history (owner), so this is the shape that decision implies.
 */
export async function storeBoard(board: Board): Promise<string> {
  return db.transaction(async (tx) => {
    await tx
      .delete(schema.fleetActualDocuments)
      .where(
        and(
          eq(schema.fleetActualDocuments.date, board.date),
          eq(schema.fleetActualDocuments.shift, board.shift)
        )
      );
    /* The spare pool's ride, copied like the formations: a Fleet Setting
       import for the next shift must not change what this shift's slips
       and wall say (2026-09-15). */
    const spareRide = await tx
      .select({
        code: schema.units.code,
        area: schema.fleetSpareTransports.workArea,
      })
      .from(schema.fleetSpareTransports)
      .innerJoin(
        schema.units,
        eq(schema.units.id, schema.fleetSpareTransports.transportUnitId)
      )
      .orderBy(asc(schema.fleetSpareTransports.position));
    const [doc] = await tx
      .insert(schema.fleetActualDocuments)
      .values({
        date: board.date,
        shift: board.shift,
        spareArea: spareRide[0]?.area ?? null,
        spareBusCodes: spareRide.map((r) => r.code),
      })
      .returning({ id: schema.fleetActualDocuments.id });

    /* The formations first, because the slots point at them. Written per
       document rather than shared between documents: two boards on the same
       day are two records of two shifts, and a formation edited between them
       must show up as the difference it was. */
    const groupIds = new Map<string, string>();
    if (board.fleets.length) {
      const rows = await tx
        .insert(schema.fleetActualFleets)
        .values(
          board.fleets.map((f) => ({
            documentId: doc!.id,
            kind: f.kind,
            sourceFleetId: f.sourceFleetId,
            leaderCode: f.leaderCode,
            workArea: f.workArea,
          }))
        )
        .returning({
          id: schema.fleetActualFleets.id,
          kind: schema.fleetActualFleets.kind,
          leaderCode: schema.fleetActualFleets.leaderCode,
        });
      for (const row of rows)
        groupIds.set(row.leaderCode ?? SUPPORT_GROUP, row.id);
    }

    if (board.slots.length)
      await tx.insert(schema.fleetActualSlots).values(
        board.slots.map((s) => ({
          documentId: doc!.id,
          unitId: s.unitId,
          employeeId: s.employeeId,
          boardFleetId: s.groupKey ? (groupIds.get(s.groupKey) ?? null) : null,
          workArea: s.workArea,
          transportCode: s.transportCode,
          source: s.source,
          tappedAt: s.tappedAt,
        }))
      );
    return doc!.id;
  });
}
