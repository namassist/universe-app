/**
 * From a tap to a slip: resolve, decide, render, record, print.
 *
 * The decision and the layout live in `ticket-rules.ts` and `ticket-escpos.ts`,
 * both pure. This is the part that has to ask the database who somebody is and
 * what they hold, and it is written so the order cannot be got wrong:
 *
 *   1. resolve — who tapped, what seat they hold, how they were judged
 *   2. decide  — `ticketFor`, the owner's table
 *   3. claim   — insert the ticket row first, unique on its contents
 *   4. print   — only if the claim was new, and only if printing is on
 *
 * **The claim comes before the paper.** Two taps a second apart would otherwise
 * both find no ticket and both print one; letting the database refuse the
 * second is the only version of this that holds under a double tap.
 *
 * **Nothing here may throw into the tap path.** A tap is attendance whatever
 * happens to a printer; the worst outcome is a row marked failed and a reprint
 * waiting for somebody to press it.
 */

import { and, eq, inArray, ne, sql } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import type { ShiftKind } from "@universe/contracts";

import {
  arrivalWindows,
  ftwObliged,
  outIsArrival,
} from "./modules/readiness/service";
import { db, schema } from "./db/index";
import { env } from "./env";
import { takesPartInAllocation } from "./fleet-scope";
import { rosterDayInForce } from "./modules/roster/service";
import { spareRideOf } from "./spare-ride";
import {
  pairingRefusal,
  personByNik,
  unitByCode,
  type AllocPerson,
} from "./routes/fleet-allocation";
// Circular on paper (scheduler → live-listener → here), harmless for the
// same reason `allocation.ts` gives: only reached inside a function body.
import { localDate } from "./scheduler";
import {
  fingerInDeadline,
  ftwDeadline,
  judge,
  judgeFtw,
  type Readiness,
} from "./modules/readiness/model";
import { activeNotices } from "./modules/notice/service";
import { stageTimeOf } from "./stage-time";
import { ticketFor, type Seat, type TicketRole } from "./ticket-rules";
import {
  NOT_UPLOADED,
  renderTicket,
  ticketPreview,
  type TicketFields,
} from "./ticket-escpos";
import { printWithRetry, sendToPrinter } from "./ticket-printer";

/** Noon splits the day, the same way `shiftIn` splits a reading. */
const inShift = (clock: string, shift: ShiftKind) =>
  shift === "night" ? clock >= "12:00:00" : clock < "12:00:00";

/** A `where` fragment: the employee row is rostered to this shift, in force. */
const rosteredTo = (date: string, shift: ShiftKind) =>
  sql`exists (
    select 1 from ${schema.rosterDays}
    where ${schema.rosterDays.employeeId} = ${schema.employees.id}
      and ${schema.rosterDays.date} = ${date}
      and ${schema.rosterDays.code} = ${shift === "day" ? "D" : "N"}
      and ${rosterDayInForce}
  )`;

/**
 * Whether the board is certain to seat this spare nowhere (owner, 2026-09-15).
 *
 * Two things must both hold. His FTW, judged as if the unit asked for it, is a
 * final no: refused or resting (`fail`), uploaded after the deadline (`late`),
 * or still missing once the deadline has passed. And there is no unit left he
 * could take without FTW — none that takes part in allocation, does not ask for
 * FTW, and wants a SIMPER he holds. The board seats a spare with a failed FTW
 * on exactly such a unit, so while one exists the slip keeps waiting.
 *
 * An unreadable verdict or a missing one before the deadline is not final:
 * he may still upload, or savera may still be read.
 */
export async function cannotBeSeated(input: {
  nik: string;
  ftw: {
    ftwDecision: string | null;
    sleepCategory: string | null;
    sentAt: string | null;
  } | null;
  /** `"HH:MM:SS"` of this tap. */
  tapClock: string;
  ftwDeadline: string;
}): Promise<boolean> {
  const verdict = judgeFtw({
    ftw: input.ftw,
    requiresFtw: true,
    ftwDeadline: input.ftwDeadline,
  });
  const final =
    verdict === "fail" ||
    verdict === "late" ||
    (verdict === "missing" && input.tapClock >= input.ftwDeadline);
  if (!final) return false;

  const [open] = await db
    .select({ id: schema.units.id })
    .from(schema.units)
    .where(
      and(
        eq(schema.units.ftw, false),
        seatable(),
        /* A unit with no SIMPER asks for none, as `pairingRefusal` reads it. */
        sql`(${schema.units.simperCodeId} is null or exists (
          select 1 from ${schema.employeeSkills}
          join ${schema.employees} on ${schema.employees.id} = ${schema.employeeSkills.employeeId}
          where ${schema.employees.nik} = ${input.nik}
            and ${schema.employeeSkills.simperCodeId} = ${schema.units.simperCodeId}
        ))`
      )
    )
    .limit(1);
  return !open;
}

/** Whether the board would consider this person for this shift at all. */
export async function awaitsAllocation(
  nik: string,
  date: string,
  shift: ShiftKind
): Promise<boolean> {
  const [row] = await db
    .select({ id: schema.employees.id })
    .from(schema.employees)
    .innerJoin(
      schema.positions,
      eq(schema.positions.id, schema.employees.positionId)
    )
    .where(
      and(
        eq(schema.employees.nik, nik),
        eq(schema.employees.status, "aktif"),
        eq(schema.positions.fleetAllocation, true),
        rosteredTo(date, shift)
      )
    )
    .limit(1);
  return !!row;
}

/**
 * The seat the paper should name, and whether FTW is asked for it.
 *
 * The generated board first, the standing plan second. That order is the whole
 * of the rule: before `spare-validate` has run there is no board, so a standing
 * operator's first-finger slip can only come from the plan — printed as it
 * stands, because making unit status final at 04:00 is the admin's job
 * (owner, 2026-09-13).
 */
export async function seatOf(
  nik: string,
  date: string,
  shift: ShiftKind
): Promise<SeatAnswer | null> {
  return (await seatsOf([nik], date, shift)).get(nik) ?? null;
}

/** Where `seatOf` puts somebody: the seat, and whose word it is. */
export type SeatAnswer = {
  seat: Seat;
  requiresFtw: boolean;
  /**
   * The board has decided; the plan is only what it would decide. `manual`
   * is a board seat an admin placed by hand.
   */
  source: "board" | "manual" | "plan";
};

/**
 * `seatOf` for many people on one shift, in a fixed number of queries: a
 * scanned card's list asks it for the whole register (2026-12-02). `seatOf`
 * is this with one NIK, so the slip and the card cannot read a seat two ways.
 * Somebody without a seat is absent from the map.
 */
export async function seatsOf(
  niks: string[],
  date: string,
  shift: ShiftKind
): Promise<Map<string, SeatAnswer>> {
  const seats = new Map<string, SeatAnswer>();
  if (!niks.length) return seats;

  const fromBoard = await db
    .select({
      nik: schema.employees.nik,
      unit: schema.units.code,
      bus: schema.fleetActualSlots.transportCode,
      area: schema.fleetActualSlots.workArea,
      fleet: schema.fleetActualFleets.leaderCode,
      requiresFtw: schema.units.ftw,
      slotSource: schema.fleetActualSlots.source,
    })
    .from(schema.fleetActualSlots)
    .innerJoin(
      schema.fleetActualDocuments,
      eq(schema.fleetActualDocuments.id, schema.fleetActualSlots.documentId)
    )
    .innerJoin(
      schema.employees,
      eq(schema.employees.id, schema.fleetActualSlots.employeeId)
    )
    .innerJoin(
      schema.units,
      eq(schema.units.id, schema.fleetActualSlots.unitId)
    )
    .leftJoin(
      schema.fleetActualFleets,
      eq(schema.fleetActualFleets.id, schema.fleetActualSlots.boardFleetId)
    )
    .where(
      and(
        eq(schema.fleetActualDocuments.date, date),
        eq(schema.fleetActualDocuments.shift, shift),
        inArray(schema.employees.nik, niks),
        /* The board never seats a standby employee, but one generated before
           the status changed still holds the old seat. */
        eq(schema.employees.status, "aktif")
      )
    );

  /* The first row per person, as `.limit(1)` read it when this asked for one. */
  for (const row of fromBoard)
    if (!seats.has(row.nik))
      seats.set(row.nik, {
        seat: {
          unit: row.unit,
          bus: row.bus,
          fleet: row.fleet,
          area: row.area,
        },
        requiresFtw: row.requiresFtw,
        source: row.slotSource === "manual" ? "manual" : "board",
      });

  /*
   * Once the board exists, it is the only answer (2026-09-15).
   *
   * Somebody it did not seat has no seat, whatever the plan says. Falling
   * back to the plan printed his standing unit after the board had given it
   * to a spare — a tap heard too late for the board, or a hand edit moving
   * him off it — and two people walked out holding the same unit.
   */
  if (seats.size || (await boardExists(date, shift))) return seats;

  /* The plan: their standing unit, its transport and area, and the formation
     it belongs to, named by its leader unit the way the board names one. */
  const leader = db
    .select({
      unitId: schema.fleetUnits.unitId,
      leaderCode: sql<string>`leader.code`.as("leader_code"),
    })
    .from(schema.fleetUnits)
    .innerJoin(schema.fleets, eq(schema.fleets.id, schema.fleetUnits.fleetId))
    .innerJoin(
      sql`${schema.units} as leader`,
      sql`leader.id = ${schema.fleets.leaderUnitId}`
    )
    .as("leader");

  const fromPlan = await db
    .select({
      nik: schema.employees.nik,
      unit: schema.units.code,
      area: schema.units.workArea,
      bus: sql<string | null>`transport.code`,
      fleet: leader.leaderCode,
      requiresFtw: schema.units.ftw,
    })
    .from(schema.fleetPlanSlots)
    .innerJoin(
      schema.employees,
      eq(schema.employees.id, schema.fleetPlanSlots.employeeId)
    )
    .innerJoin(schema.units, eq(schema.units.id, schema.fleetPlanSlots.unitId))
    .leftJoin(
      sql`${schema.units} as transport`,
      sql`transport.id = ${schema.units.transportUnitId}`
    )
    .leftJoin(leader, eq(leader.unitId, schema.units.id))
    .where(
      and(
        inArray(schema.employees.nik, niks),
        eq(schema.employees.status, "aktif"),
        seatable(),
        /* Rostered to this shift, as the board requires (2026-09-15). An
           operator off today, or on the other shift, printed his standing unit
           while the board gave it to a spare. */
        rosteredTo(date, shift)
      )
    );

  for (const row of fromPlan)
    if (!seats.has(row.nik))
      seats.set(row.nik, {
        seat: {
          unit: row.unit,
          bus: row.bus ?? null,
          fleet: row.fleet ?? null,
          area: row.area ?? null,
        },
        requiresFtw: row.requiresFtw,
        source: "plan",
      });
  return seats;
}

/** Whether the shift's board has been built: what makes a seat final. */
export async function boardExists(
  date: string,
  shift: ShiftKind
): Promise<boolean> {
  const [board] = await db
    .select({ id: schema.fleetActualDocuments.id })
    .from(schema.fleetActualDocuments)
    .where(
      and(
        eq(schema.fleetActualDocuments.date, date),
        eq(schema.fleetActualDocuments.shift, shift)
      )
    )
    .limit(1);
  return !!board;
}

/**
 * Whether the plan's seat is the one the board will give him.
 *
 * Before the board exists the slip prints the standing unit, and it used to
 * print it on the plan's word alone. The board then asks two more things, and
 * the slip disagreed with the board whenever either said no (2026-09-15):
 *
 * - **Eligibility** — the unit's SIMPER held and in date, the department
 *   matching. `pairingRefusal` is the board's own sentence for it, so the two
 *   cannot drift.
 * - **A partner on the same shift.** Two standing operators on one unit, both
 *   rostered today, both got the unit on paper; the board gives it to one —
 *   ready and eligible first, then whoever already holds a slip for it, then
 *   the earlier tap, then NIK — and this is that same order.
 *
 * Called only when he has passed for the unit. The answer says *why* a seat
 * does not hold, because the two reasons are treated differently: losing the
 * unit to a partner makes him a spare whose slip waits for the second finger
 * (owner, 2026-10-11); failing the unit's own eligibility prints SPARE at
 * once, as it always has.
 */
export async function planSeatVerdict(input: {
  nik: string;
  unitCode: string;
  requiresFtw: boolean;
  readiness: Readiness;
  date: string;
  shift: ShiftKind;
  deadline: string;
  ftwDeadline: string;
}): Promise<PlanSeatVerdict> {
  const [unit, me] = await Promise.all([
    unitByCode(input.unitCode),
    personByNik(input.nik),
  ]);
  if (!unit || !me) return "ineligible";

  const today = localDate(new Date());
  const eligible = async (person: AllocPerson) => {
    const holdsCode = unit.simperCodeId
      ? (
          await db
            .select({ id: schema.employeeSkills.employeeId })
            .from(schema.employeeSkills)
            .where(
              and(
                eq(schema.employeeSkills.employeeId, person.id),
                eq(schema.employeeSkills.simperCodeId, unit.simperCodeId)
              )
            )
            .limit(1)
        ).length > 0
      : false;
    return pairingRefusal(unit, person, { holdsCode, today }) === null;
  };
  if (!(await eligible(me))) return "ineligible";

  const partners = await db
    .select({ nik: schema.employees.nik })
    .from(schema.fleetPlanSlots)
    .innerJoin(
      schema.employees,
      eq(schema.employees.id, schema.fleetPlanSlots.employeeId)
    )
    .innerJoin(
      schema.rosterDays,
      and(
        eq(schema.rosterDays.employeeId, schema.employees.id),
        eq(schema.rosterDays.date, input.date),
        eq(schema.rosterDays.code, input.shift === "day" ? "D" : "N"),
        rosterDayInForce
      )
    )
    .where(
      and(
        eq(schema.fleetPlanSlots.unitId, unit.id),
        ne(schema.employees.nik, input.nik),
        eq(schema.employees.status, "aktif")
      )
    );
  if (!partners.length) return "holds";

  /*
   * The slip already in somebody's hand decides first (owner, 2026-09-15).
   *
   * A partner who tapped earlier but was ready only later — his FTW arrived
   * after — used to take the unit on his second tap, and the man already
   * holding a slip for it was left with paper that named a unit given away.
   * Whoever was handed the unit first keeps it; the board orders the same
   * way (`allocation.ts`). A failed print counts: the row is the claim.
   */
  const slips = await db
    .select({ nik: schema.tickets.nik })
    .from(schema.tickets)
    .where(
      and(
        eq(schema.tickets.date, input.date),
        eq(schema.tickets.shift, input.shift),
        inArray(schema.tickets.nik, [input.nik, ...partners.map((p) => p.nik)]),
        sql`${schema.tickets.fields}->'seat'->>'unit' = ${unit.code}`
      )
    );
  if (slips.some((s) => s.nik === input.nik)) return "holds";
  if (slips.length) return "partner";

  /* Each partner judged the way this tap judged him: his own first tap, his
     own FTW, against this unit. */
  const rivals = await Promise.all(
    partners.map(async ({ nik }) => {
      const [person, tap, ftw] = await Promise.all([
        personByNik(nik),
        firstTapOf(nik, input.date, input.shift),
        db
          .select()
          .from(schema.ftwReadings)
          .where(
            and(
              eq(schema.ftwReadings.nik, nik),
              eq(schema.ftwReadings.date, input.date)
            )
          )
          .limit(1)
          .then((rows) => rows[0] ?? null),
      ]);
      const readiness = judge({
        ftw,
        finger: { firstInAt: tap },
        requiresFtw: input.requiresFtw,
        deadline: input.deadline,
        ftwDeadline: input.ftwDeadline,
      });
      return {
        nik,
        fit: readiness.passed && !!person && (await eligible(person)),
        tappedAt: readiness.tappedAt,
      };
    })
  );

  const [winner] = [
    { nik: input.nik, fit: true, tappedAt: input.readiness.tappedAt },
    ...rivals,
  ].sort(
    (a, b) =>
      Number(b.fit) - Number(a.fit) ||
      // Nulls last: somebody who never tapped cannot win on the clock.
      (a.tappedAt ?? "￿").localeCompare(b.tappedAt ?? "￿") ||
      a.nik.localeCompare(b.nik)
  );
  return winner!.nik === input.nik ? "holds" : "partner";
}

/** Whether his plan seat is his today, and if not, why not. */
export type PlanSeatVerdict = "holds" | "ineligible" | "partner";

/**
 * The units a plan seat may still name on paper: the ones the board is about.
 *
 * The plan remembers a standing operator's unit whatever became of it, so read
 * alone it printed DT4084 for Alif Zainuddin while DT4084 was broken down and
 * in no formation. Holding the plan to the board's own scope keeps the slip
 * and the board from disagreeing. Standby units are in scope (owner,
 * 2026-09-15).
 */
const seatable = () =>
  and(
    eq(schema.units.active, true),
    eq(schema.units.breakdown, false),
    takesPartInAllocation(schema.units.id, schema.units.fleetSupport)
  );

/**
 * Standing operators hold a unit in the plan that is still allocated.
 * Everybody else is a spare.
 *
 * An operator whose unit is broken down, inactive or in no formation is
 * therefore a spare here, as the board already treats him: his first finger
 * prints nothing and the second prints whatever the board found him (owner,
 * 2026-09-15).
 */
export async function roleOf(nik: string): Promise<TicketRole> {
  const [held] = await db
    .select({ id: schema.fleetPlanSlots.id })
    .from(schema.fleetPlanSlots)
    .innerJoin(
      schema.employees,
      eq(schema.employees.id, schema.fleetPlanSlots.employeeId)
    )
    .innerJoin(schema.units, eq(schema.units.id, schema.fleetPlanSlots.unitId))
    .where(and(eq(schema.employees.nik, nik), seatable()))
    .limit(1);
  return held ? "standing" : "spare";
}

/**
 * Within the calendar day `date`, written as a half-open range so the `at`
 * index answers it: `at::date = date` read every tap the people asked for
 * had ever made (database review, 2026-12-02). The same rows, as `at` is a
 * timestamp without a zone.
 */
const onDate = (at: AnyPgColumn, date: string) =>
  sql`${at} >= ${date}::date and ${at} < ${date}::date + 1`;

/**
 * The first tap of this shift, as the machine spelled it.
 *
 * Read from the taps themselves rather than from the derived reading, because
 * this runs while the muster is happening and the reading is rebuilt
 * afterwards.
 *
 * Both tap tables, not just the live one. They are two views of the same
 * booth: the live session hears a tap in about a second, the periodic pull
 * finds it within half a minute, and either may hold a tap the other missed —
 * a session that dropped for a minute, a machine nobody is listening to.
 *
 * Taking only the live events cost a spare his allocation. His first finger
 * went unheard, so his second finger at 17:28 became his "first", which is
 * three minutes past the 17:25 deadline: the ticket printed, as it must, but
 * with no unit on it. The arrival is a fact about the morning, not about which
 * of our two readers happened to catch it.
 */
export async function firstTapOf(
  nik: string,
  date: string,
  shift: ShiftKind
): Promise<string | null> {
  return (await firstTapsOf([nik], date, shift)).get(nik) ?? null;
}

/**
 * `firstTapOf` for many people on one shift, in a fixed number of queries
 * (2026-12-02): a scanned card's list asks it for the whole register.
 * `firstTapOf` is this with one NIK. Somebody with no arrival on the shift is
 * absent from the map.
 */
export async function firstTapsOf(
  niks: string[],
  date: string,
  shift: ShiftKind
): Promise<Map<string, string>> {
  const firsts = new Map<string, string>();
  if (!niks.length) return firsts;

  const [live, pulled] = await Promise.all([
    db
      .select({
        nik: schema.deviceLiveEvents.nik,
        at: schema.deviceLiveEvents.at,
        ip: schema.deviceLiveEvents.ip,
      })
      .from(schema.deviceLiveEvents)
      .where(
        and(
          inArray(schema.deviceLiveEvents.nik, niks),
          onDate(schema.deviceLiveEvents.at, date)
        )
      ),
    db
      .select({
        nik: schema.deviceTaps.nik,
        at: schema.deviceTaps.at,
        ip: schema.deviceTaps.ip,
        direction: schema.deviceTaps.direction,
      })
      .from(schema.deviceTaps)
      .where(
        and(
          inArray(schema.deviceTaps.nik, niks),
          onDate(schema.deviceTaps.at, date)
        )
      ),
  ]);

  /* The board's own reading of the same taps (`deriveDate`): an OUT the pull
     recorded is not an arrival, and a live tap the pull also holds takes the
     pull's direction — unless the OUT falls inside this muster's window and
     he is rostered to it (`modules/readiness/arrival-window.ts`, 2026-11-14). Then the machine
     was simply left on *Pulang*, and the slip and the board both call it his
     arrival. */
  /* Asked only for people the pull holds an OUT for: this is the live tap
     path, and without one the answer cannot change. */
  const withOut = [
    ...new Set(pulled.filter((t) => t.direction === "out").map((t) => t.nik)),
  ];
  const [windows, rostered] = withOut.length
    ? await Promise.all([arrivalWindows(), rosteredAmong(withOut, date, shift)])
    : [{}, new Set<string>()];

  const byNik = <T extends { nik: string }>(rows: T[]) => {
    const grouped = new Map<string, T[]>();
    for (const row of rows) {
      const mine = grouped.get(row.nik);
      if (mine) mine.push(row);
      else grouped.set(row.nik, [row]);
    }
    return grouped;
  };
  const liveOf = byNik(live);
  const pulledOf = byNik(pulled);

  for (const nik of new Set([...liveOf.keys(), ...pulledOf.keys()])) {
    const first = firstArrival(
      liveOf.get(nik) ?? [],
      pulledOf.get(nik) ?? [],
      (t) =>
        t.direction === "in" ||
        outIsArrival(t.at, rostered.has(nik) ? shift : null, windows),
      shift
    );
    if (first) firsts.set(nik, first);
  }
  return firsts;
}

/**
 * One person's earliest arrival on the shift from both tap tables. Sorted
 * here rather than in the query: the union is what has to be ordered, and
 * both halves are a handful of rows for one person on one day.
 */
function firstArrival(
  live: { at: string; ip: string }[],
  pulled: { at: string; ip: string; direction: "in" | "out" }[],
  arrives: (t: { at: string; direction: "in" | "out" }) => boolean,
  shift: ShiftKind
): string | null {
  const outs = new Set(
    pulled.filter((t) => !arrives(t)).map((t) => `${t.at}|${t.ip}`)
  );
  const mine = [
    ...pulled.filter(arrives),
    ...live.filter((t) => !outs.has(`${t.at}|${t.ip}`)),
  ]
    .map((r) => r.at)
    .filter((at) => inShift(at.slice(11, 19), shift))
    .sort();
  return mine[0] ?? null;
}

/** Which of these people are rostered to this shift on this date, in force. */
async function rosteredAmong(
  niks: string[],
  date: string,
  shift: ShiftKind
): Promise<Set<string>> {
  const rows = await db
    .select({ nik: schema.employees.nik })
    .from(schema.employees)
    .where(and(inArray(schema.employees.nik, niks), rosteredTo(date, shift)));
  return new Set(rows.map((r) => r.nik));
}

export type IssueResult =
  | {
      issued: false;
      reason: "unknown-person" | "no-deadline" | "held-back" | "duplicate";
    }
  | {
      issued: true;
      status: "printed" | "failed" | "dry";
      preview: string;
      attempts: number;
      error?: string;
    };

/** Injected so a test can issue a ticket without a printer on the network. */
export type IssueDeps = {
  print?: (
    target: { ip: string; port: number },
    bytes: Buffer
  ) => Promise<
    { sent: true; ms: number } | { sent: false; reason: string; ms: number }
  >;
  printingEnabled?: boolean;
  /** How long to keep trying. Production uses the minute the owner asked for. */
  retry?: { forMs: number; gapMs: number };
};

/**
 * Issue the ticket for one tap.
 *
 * Returns rather than throws, always: the caller is the live tap path.
 */
export async function issueTicket(
  tap: { ip: string; nik: string; at: string; date: string; shift: ShiftKind },
  deps: IssueDeps = {}
): Promise<IssueResult> {
  const [person] = await db
    .select({
      nik: schema.employees.nik,
      name: schema.employees.name,
      position: schema.positions.name,
      department: schema.departments.name,
      fleetAllocation: schema.positions.fleetAllocation,
      status: schema.employees.status,
    })
    .from(schema.employees)
    .leftJoin(
      schema.positions,
      eq(schema.positions.id, schema.employees.positionId)
    )
    .leftJoin(
      schema.departments,
      eq(schema.departments.id, schema.employees.departmentId)
    )
    .where(eq(schema.employees.nik, tap.nik))
    .limit(1);
  if (!person) return { issued: false, reason: "unknown-person" };

  const [deadline, uploadClose, secondFingerAt] = await Promise.all([
    fingerInDeadline(tap.shift),
    ftwDeadline(tap.shift),
    stageTimeOf("finger-second", tap.shift),
  ]);
  /* An unconfigured timeline refuses loudly rather than inventing a verdict —
     the same refusal the board makes, for the same reason. */
  if (!deadline || !uploadClose || !secondFingerAt)
    return { issued: false, reason: "no-deadline" };

  const [role, held, firstTap, ftwRow] = await Promise.all([
    roleOf(tap.nik),
    seatOf(tap.nik, tap.date, tap.shift),
    firstTapOf(tap.nik, tap.date, tap.shift),
    db
      .select()
      .from(schema.ftwReadings)
      .where(
        and(
          eq(schema.ftwReadings.nik, tap.nik),
          eq(schema.ftwReadings.date, tap.date)
        )
      )
      .limit(1)
      .then((rows) => rows[0] ?? null),
  ]);

  const firstAt = firstTap ?? tap.at;
  const readiness = judge({
    ftw: ftwRow
      ? {
          ftwDecision: ftwRow.ftwDecision,
          sleepCategory: ftwRow.sleepCategory,
          sentAt: ftwRow.sentAt,
        }
      : null,
    finger: { firstInAt: firstAt },
    requiresFtw: held?.requiresFtw ?? false,
    deadline,
    ftwDeadline: uploadClose,
  });

  const tapClock = tap.at.slice(11, 19);
  const waits = await awaitsAllocation(tap.nik, tap.date, tap.shift);

  /* A plan seat is checked against what the board will ask; a board seat is
     already the board's answer. Only worth asking when he passed —
     otherwise `ticketFor` drops the seat anyway. */
  const verdict: PlanSeatVerdict =
    held?.source === "plan" && readiness.passed
      ? await planSeatVerdict({
          nik: tap.nik,
          unitCode: held.seat.unit,
          requiresFtw: held.requiresFtw,
          readiness,
          date: tap.date,
          shift: tap.shift,
          deadline,
          ftwDeadline: uploadClose,
        })
      : "holds";
  /*
   * A holder whose unit goes to his partner has no seat today — the
   * glossary's spare (owner, 2026-10-11). He used to keep "standing" here and
   * was handed SPARE at the first finger; he took it as final and left, while
   * the board then put him on another unit he never came back to collect.
   * As a spare, his slip waits for the second finger like every other.
   */
  const ticketRole: TicketRole =
    role === "standing" && verdict === "partner" ? "spare" : role;

  /* Asked only of a spare the rule is about to hold: the query is for him. */
  const certainlyUnseated =
    ticketRole === "spare" &&
    waits &&
    readiness.finger !== "late" &&
    tapClock < secondFingerAt &&
    (await cannotBeSeated({
      nik: tap.nik,
      ftw: ftwRow,
      tapClock,
      ftwDeadline: uploadClose,
    }));

  const decision = ticketFor({
    role: ticketRole,
    readiness,
    seat: verdict === "holds" ? (held?.seat ?? null) : null,
    tappedAt: tap.at.slice(11, 19),
    firstTapAt: firstAt.slice(11, 19),
    secondFingerAt,
    /* Not rostered to this shift is somebody the board never considers too:
       nothing to wait for (2026-09-15). */
    awaitsAllocation: waits,
    cannotBeSeated: certainlyUnseated,
    boardDecided: held?.source === "manual" || held?.source === "board",
  });
  if (!decision.print) return { issued: false, reason: "held-back" };

  const [[machine], notices] = await Promise.all([
    db
      .select({
        printerId: schema.printers.id,
        printerName: schema.printers.name,
        printerIp: schema.printers.ip,
        printerPort: schema.printers.port,
        printerActive: schema.printers.active,
      })
      .from(schema.fingerprintMachines)
      .leftJoin(
        schema.printers,
        eq(schema.printers.id, schema.fingerprintMachines.printerId)
      )
      .where(eq(schema.fingerprintMachines.ip, tap.ip))
      .limit(1),
    /* The same rows the wall is showing this morning, capped for paper. */
    activeNotices(),
  ]);

  const fields: TicketFields = {
    nik: person.nik,
    name: person.name,
    position: person.position ?? "-",
    department: person.department ?? "-",
    role,
    /* The category savera's rule gives him — worked out from savera's
       rules at ingest (`modules/readiness/ftw-rules.ts`), not the verdict `judge` made of it:
       the slip states what the rule decided about him, and whether that was
       enough for a unit is said by the allocation lines above. */
    /* No filing reads "Belum Upload" only for somebody who owes one — the
       fit-to-work wall's own test. Everybody else reads a dash, as the wall
       leaves them off entirely (2026-09-15). */
    ftw: ftwRow
      ? (ftwRow.sleepCategory ?? NOT_UPLOADED)
      : (await ftwObliged([person.nik])).has(person.nik)
        ? null
        : "-",
    /* An operator the board could have used reads SPARE when he got no unit;
       anybody the board never considers keeps the dash (owner, 2026-09-15). */
    ...(person.status === "aktif" && person.fleetAllocation
      ? { withoutUnit: "spare" as const }
      : {}),
    /* A slip reading SPARE names the spare bus and where it waits. */
    ...(!decision.seat && person.status === "aktif" && person.fleetAllocation
      ? await spareRideOf(tap.date, tap.shift).then((ride) =>
          ride ? { spareRide: ride } : {}
        )
      : {}),
    hazards: notices.hazards,
    safety: notices.safety,
    seat: decision.seat,
    printerName: machine?.printerName ?? "-",
    at: `${tap.date} ${decision.at}`,
  };
  const preview = ticketPreview(fields);
  /* Hashed without two things that are not news to the person holding the
     first slip.

     The printer's name: which booth printed it did not change anything about
     him, and counting it let a tap at a second booth print the same slip
     again (trial, 2026-09-14).

     The arrival time: every machine stamps a tap with its own clock, and the
     clocks disagree. On 2026-09-21 Mesin 18 ran about ten seconds fast, so
     a later tap at Mesin 20 read as earlier, became the "first" tap, moved
     the arrival by five seconds, and printed a second slip saying nothing
     new. When a corrected arrival does matter — an earlier tap that turns
     late into on time — it changes the seat or the verdict, and those are
     hashed, so that slip still prints. The stored slip keeps the arrival it
     was printed with. */
  const contentHash = Bun.hash(
    ticketPreview({ ...fields, printerName: "", at: "" })
  ).toString(16);

  /* The claim. A second tap carrying the same slip loses here, which is the
     dedup rule: a repeat prints only when something on it changed. */
  const [claimed] = await db
    .insert(schema.tickets)
    .values({
      nik: person.nik,
      date: tap.date,
      shift: tap.shift,
      ip: tap.ip,
      printerId: machine?.printerId ?? null,
      status: "dry",
      contentHash,
      preview,
      fields,
    })
    .onConflictDoNothing()
    .returning({ id: schema.tickets.id });
  if (!claimed) return { issued: false, reason: "duplicate" };

  const printing = deps.printingEnabled ?? env.TICKET_PRINTING;
  const target =
    machine?.printerIp && machine.printerActive
      ? { ip: machine.printerIp, port: machine.printerPort ?? 9100 }
      : null;

  if (!printing || !target)
    return { issued: true, status: "dry", preview, attempts: 0 };

  const send = deps.print ?? ((t, bytes) => sendToPrinter(t.ip, t.port, bytes));
  const { outcome, attempts } = await printWithRetry(
    (bytes) => send(target, bytes),
    renderTicket(fields),
    deps.retry
  );

  await db
    .update(schema.tickets)
    .set({
      status: outcome.sent ? "printed" : "failed",
      attempts,
      printedAt: outcome.sent ? new Date() : null,
      lastError: outcome.sent ? null : outcome.reason,
    })
    .where(eq(schema.tickets.id, claimed.id));

  return outcome.sent
    ? { issued: true, status: "printed", preview, attempts }
    : {
        issued: true,
        status: "failed",
        preview,
        attempts,
        error: outcome.reason,
      };
}

/**
 * Print a stored ticket again.
 *
 * Renders the slip from the fields it was built with, not from the allocation
 * as it stands now: the paper somebody is handed after a jam should be the
 * paper they were owed, not a fresh answer to a question asked an hour ago.
 *
 * Refuses quietly rather than throwing — the caller is a button on a screen.
 */
export async function reprintTicket(
  id: string,
  /**
   * `printerId` sends the reprint to another printer (owner, 2026-10-10): on
   * the night most booth printers produced no paper, the slip could only go
   * back to the dead one. Absent means the printer it first went to.
   */
  deps: IssueDeps & { printerId?: string } = {}
): Promise<
  | {
      reprinted: false;
      reason:
        | "ticket_not_found"
        | "no_printer"
        | "printer_not_found"
        | "printing_off";
    }
  | {
      reprinted: true;
      status: "printed" | "failed";
      attempts: number;
      error?: string;
    }
> {
  const [ticket] = await db
    .select({
      id: schema.tickets.id,
      fields: schema.tickets.fields,
      printerId: schema.printers.id,
      printerIp: schema.printers.ip,
      printerPort: schema.printers.port,
      printerActive: schema.printers.active,
    })
    .from(schema.tickets)
    .leftJoin(schema.printers, eq(schema.printers.id, schema.tickets.printerId))
    .where(eq(schema.tickets.id, id))
    .limit(1);
  if (!ticket) return { reprinted: false, reason: "ticket_not_found" };

  if (!(deps.printingEnabled ?? env.TICKET_PRINTING))
    return { reprinted: false, reason: "printing_off" };

  /* A chosen printer must exist and be switched on — the same rule a first
     print follows; an inactive printer is never printed to. */
  let printer: { id: string; ip: string; port: number } | null = null;
  if (deps.printerId) {
    const [chosen] = await db
      .select({
        id: schema.printers.id,
        ip: schema.printers.ip,
        port: schema.printers.port,
      })
      .from(schema.printers)
      .where(
        and(
          eq(schema.printers.id, deps.printerId),
          eq(schema.printers.active, true)
        )
      )
      .limit(1);
    if (!chosen) return { reprinted: false, reason: "printer_not_found" };
    printer = chosen;
  } else {
    if (!ticket.printerId || !ticket.printerIp || !ticket.printerActive)
      return { reprinted: false, reason: "no_printer" };
    printer = {
      id: ticket.printerId,
      ip: ticket.printerIp,
      port: ticket.printerPort ?? 9100,
    };
  }

  const target = { ip: printer.ip, port: printer.port };
  const send = deps.print ?? ((t, bytes) => sendToPrinter(t.ip, t.port, bytes));
  const { outcome, attempts } = await printWithRetry(
    (bytes) => send(target, bytes),
    renderTicket(ticket.fields as TicketFields),
    deps.retry
  );

  await db
    .update(schema.tickets)
    .set({
      status: outcome.sent ? "printed" : "failed",
      attempts,
      printedAt: outcome.sent ? new Date() : null,
      lastError: outcome.sent ? null : outcome.reason,
      /* Where the paper was last sent — the screen's "Printer" then names the
         booth the person should walk to. */
      printerId: printer.id,
    })
    .where(eq(schema.tickets.id, ticket.id));

  return outcome.sent
    ? { reprinted: true, status: "printed", attempts }
    : { reprinted: true, status: "failed", attempts, error: outcome.reason };
}
