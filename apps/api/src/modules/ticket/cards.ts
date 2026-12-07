/**
 * ID cards, assembled for any number of people at once.
 *
 * The one place a card is put together: the scan of one card
 * (`GET /v1/id-card/:nik`) asks it for one person, the offline list
 * (`GET /v1/id-card/`) for everybody the reader may see (2026-12-02). One
 * assembly is what keeps the two shapes, and every rule behind them, from
 * drifting apart.
 *
 * The cost does not grow with the people asked for. A card is about the
 * person's own shift, and that is one of two — the running shift or the next
 * (`pickShift`) — so seats, taps and the board are read once per shift, not
 * once per person.
 */

import { and, eq, inArray, type SQL } from "drizzle-orm";
import type { Static } from "elysia";
import type { ShiftKind } from "@universe/contracts";

import {
  currentShift,
  type Deadlines,
  type ShiftNow,
} from "../../current-shift";
import { db, schema } from "../../db/index";
import {
  cardSeat,
  nextDates,
  simperCodes,
  UPCOMING_DAYS,
  upcomingRoster,
  type UpcomingDay,
} from "./card";
import { personShifts } from "../mobile/service";
import { notAllocatedReason } from "../../not-allocated";
import { rosterDayInForce } from "../roster/service";
import type { IdCardSchema } from "../../libs/schemas";
import { spareRideOf } from "../../spare-ride";
import { shiftGates } from "../../stage-time";
import { boardExists, firstTapsOf, seatsOf } from "./issue";
import { unitIdentitiesByCode } from "../fleet/service";

export type IdCard = Static<typeof IdCardSchema>;

/**
 * Where the phone fetches the face from, or null when none is on file.
 *
 * A ready path rather than a file name to assemble: the Kotlin client should
 * not know how this API lays out its routes. The file name rides along as
 * `?v=` so a replaced photo is a new URL and never comes back out of cache.
 */
const photoUrlOf = (nik: string, photoFile: string | null) =>
  photoFile
    ? `/v1/id-card/${encodeURIComponent(nik)}/photo?v=${encodeURIComponent(photoFile)}`
    : null;

/** The people `where` selects, with what their cards need, in NIK order. */
async function peopleWhere(where: SQL | undefined) {
  return db
    .select({
      id: schema.employees.id,
      nik: schema.employees.nik,
      name: schema.employees.name,
      photoFile: schema.employees.photoFileName,
      status: schema.employees.status,
      department: schema.departments.name,
      position: schema.positions.name,
      simperNo: schema.employees.simperNo,
      simperTypeName: schema.simperTypes.name,
      simperExp: schema.employees.simperExp,
      /* Whether allocation is about this person at all — what decides
         between SPARE and nothing when they hold no unit. */
      fleetAllocation: schema.positions.fleetAllocation,
    })
    .from(schema.employees)
    .leftJoin(
      schema.departments,
      eq(schema.departments.id, schema.employees.departmentId)
    )
    .leftJoin(
      schema.positions,
      eq(schema.positions.id, schema.employees.positionId)
    )
    .leftJoin(
      schema.simperTypes,
      eq(schema.simperTypes.id, schema.employees.simperTypeId)
    )
    .where(where)
    .orderBy(schema.employees.nik);
}

type Person = Awaited<ReturnType<typeof peopleWhere>>[number];

/**
 * Rows by key, in their order. A local array grows by `push`: spreading into a
 * new one per row copied the register's 2,759 names a few million times.
 */
function groupBy<T>(rows: T[], keyOf: (row: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const group = groups.get(keyOf(row));
    if (group) group.push(row);
    else groups.set(keyOf(row), [row]);
  }
  return groups;
}

/** The simper codes each person holds, in code order. */
async function skillsOf(ids: string[]): Promise<Map<string, string[]>> {
  const rows = await db
    .select({
      employeeId: schema.employeeSkills.employeeId,
      name: schema.simperCodes.name,
    })
    .from(schema.employeeSkills)
    .innerJoin(
      schema.simperCodes,
      eq(schema.simperCodes.id, schema.employeeSkills.simperCodeId)
    )
    .where(inArray(schema.employeeSkills.employeeId, ids))
    .orderBy(schema.simperCodes.name);
  const byEmployee = groupBy(rows, (r) => r.employeeId);
  return new Map(
    [...byEmployee].map(([id, skills]) => [id, simperCodes(skills)])
  );
}

/** Who the card names, whatever today holds. */
function identityOf(person: Person, simper: string[]) {
  return {
    nik: person.nik,
    name: person.name,
    photoFile: person.photoFile,
    photoUrl: photoUrlOf(person.nik, person.photoFile),
    department: person.department,
    position: person.position,
    status: person.status,
    simper,
    /* Read as the Profil screen reads it: an empty number is null, not "". */
    simperNo: person.simperNo || null,
    simperTypeName: person.simperTypeName,
    simperExp: person.simperExp,
  };
}

/** Today's half of a card when the timeline names no running shift. */
const NO_SHIFT: Omit<IdCard, keyof ReturnType<typeof identityOf>> = {
  shift: null,
  roster: null,
  upcomingRoster: [],
  unit: null,
  unitSource: null,
  unitReason: null,
  unitClassName: null,
  unitTypeName: null,
  unitKind: null,
  area: null,
  bus: null,
  checkInAt: null,
};

/** What one shift holds for the people whose cards are about it. */
async function shiftFacts(niks: string[], date: string, shift: ShiftKind) {
  const [seats, taps, boardBuilt, ride] = await Promise.all([
    /* Asked whatever the roster says: a hand placement on the board
       outranks it. `seatsOf`'s plan answer is roster-gated already. */
    seatsOf(niks, date, shift),
    firstTapsOf(niks, date, shift),
    /* Facts about the shift, not the person: what makes a SPARE final, and
       the pool's ride. */
    boardExists(date, shift),
    spareRideOf(date, shift),
  ]);
  return { seats, taps, boardBuilt, ride };
}

/** The roster's days after each person's own shift, by employee. */
async function daysAhead(
  targets: Map<string, ShiftNow>
): Promise<Map<string, UpcomingDay[]>> {
  const dates = [
    ...new Set(
      [...targets.values()].flatMap((t) => nextDates(t.date, UPCOMING_DAYS))
    ),
  ];
  const rows = await db
    .select({
      employeeId: schema.rosterDays.employeeId,
      date: schema.rosterDays.date,
      code: schema.rosterDays.code,
    })
    .from(schema.rosterDays)
    .where(
      and(
        inArray(schema.rosterDays.employeeId, [...targets.keys()]),
        inArray(schema.rosterDays.date, dates),
        rosterDayInForce
      )
    );
  const byEmployee = groupBy(rows, (r) => r.employeeId);
  return new Map(
    [...targets].map(([id, target]) => [
      id,
      upcomingRoster(target.date, byEmployee.get(id) ?? []),
    ])
  );
}

const shiftKey = (s: ShiftNow) => `${s.date}|${s.shift}`;

/**
 * The cards of everybody `where` selects, in NIK order.
 *
 * `where` is the caller's whole filter on `employees`, scope included: this
 * reads nobody it does not name.
 */
export async function idCardsWhere(
  where: SQL | undefined,
  now: Date,
  /** Injected so a test can ask with a timeline that names no shift. */
  gatesOf: () => Promise<Deadlines> = shiftGates
): Promise<IdCard[]> {
  const people = await peopleWhere(where);
  if (!people.length) return [];
  const ids = people.map((p) => p.id);

  const [skills, gates] = await Promise.all([skillsOf(ids), gatesOf()]);
  const identities = people.map((p) => identityOf(p, skills.get(p.id) ?? []));

  /* The shift the site is working now, the same boundary the walls turn
     on. With a half-configured timeline there is no answer, and the card
     says so by leaving today's half empty rather than guessing it. */
  const running = currentShift(now, gates);
  if (!running) return identities.map((card) => ({ ...card, ...NO_SHIFT }));

  /* The shift each card is about is the person's own, read exactly as their
     Home reads it (2026-11-30). */
  const shifts = await personShifts(ids, running);
  const targets = new Map(
    [...shifts].map(([id, s]) => [id, s.target] as const)
  );

  const niksByShift = new Map(
    [...groupBy(people, (p) => shiftKey(shifts.get(p.id)!.target))].map(
      ([key, group]) => [
        key,
        { at: shifts.get(group[0]!.id)!.target, niks: group.map((p) => p.nik) },
      ]
    )
  );

  const [facts, ahead] = await Promise.all([
    Promise.all(
      [...niksByShift].map(
        async ([key, { at, niks }]) =>
          [key, await shiftFacts(niks, at.date, at.shift)] as const
      )
    ).then((entries) => new Map(entries)),
    daysAhead(targets),
  ]);

  const seated = people.map((p) => {
    const { target, rostered } = shifts.get(p.id)!;
    const { seats, boardBuilt, ride } = facts.get(shiftKey(target))!;
    const placed = seats.get(p.nik) ?? null;
    return cardSeat({
      placed,
      rostered,
      notAllocated: notAllocatedReason(p),
      boardBuilt,
      ride,
    });
  });

  /* `SPARE` and "nothing" are not units, so they have no identity: the
     register holds no unit by that code, and the lookup leaves it out. */
  const unitIdentity = await unitIdentitiesByCode([
    ...new Set(seated.flatMap((s) => (s.unit ? [s.unit] : []))),
  ]);

  return people.map((p, i) => {
    const { target, roster } = shifts.get(p.id)!;
    const seat = seated[i]!;
    const identity = seat.unit ? unitIdentity.get(seat.unit) : undefined;
    const checkInAt = facts.get(shiftKey(target))!.taps.get(p.nik);
    return {
      ...identities[i]!,
      shift: target.shift,
      roster,
      upcomingRoster: ahead.get(p.id) ?? [],
      ...seat,
      unitClassName: identity?.className ?? null,
      unitTypeName: identity?.typeName ?? null,
      unitKind: identity?.unitKind ?? null,
      checkInAt: checkInAt ? checkInAt.slice(11, 19) : null,
    };
  });
}
