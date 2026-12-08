/**
 * Looking up the unit or the person a seat is about, and whether the two may be
 * paired. Used by the board and the plan here, and by the slip and the
 * operator's own view elsewhere, so they live apart from the controller.
 */

import { and, eq, inArray } from "drizzle-orm";
import { db, schema } from "../../db/index";

/**
 * A unit as eligibility needs it, by code.
 *
 * Active only by default — a ticket or a board is about machines in service.
 * The PLAN passes `includeInactive` (owner, 2026-09-23): a machine out for
 * repair is still one somebody will crew when it returns, and planning that is
 * the point of the plan.
 */
export async function unitByCode(code: string, includeInactive = false) {
  const [unit] = await db
    .select({
      id: schema.units.id,
      code: schema.units.code,
      simperCodeId: schema.units.simperCodeId,
      simperCodeName: schema.simperCodes.name,
      departmentId: schema.units.departmentId,
      departmentName: schema.departments.name,
    })
    .from(schema.units)
    .leftJoin(
      schema.simperCodes,
      eq(schema.simperCodes.id, schema.units.simperCodeId)
    )
    .leftJoin(
      schema.departments,
      eq(schema.departments.id, schema.units.departmentId)
    )
    .where(
      and(
        eq(schema.units.code, code),
        ...(includeInactive ? [] : [eq(schema.units.active, true)])
      )
    )
    .limit(1);
  return unit;
}

export type AllocUnit = NonNullable<Awaited<ReturnType<typeof unitByCode>>>;

/** An operator as eligibility needs them, by NIK. */
/** A person as the pairing rules read them: one shape for every reader. */
const peopleQuery = () =>
  db
    .select({
      id: schema.employees.id,
      nik: schema.employees.nik,
      name: schema.employees.name,
      statusValue: schema.employees.status,
      departmentId: schema.employees.departmentId,
      simperExp: schema.employees.simperExp,
      positionName: schema.positions.name,
      fleetAllocation: schema.positions.fleetAllocation,
    })
    .from(schema.employees)
    .innerJoin(
      schema.positions,
      eq(schema.positions.id, schema.employees.positionId)
    );

export async function personByNik(nik: string) {
  const [person] = await peopleQuery()
    .where(eq(schema.employees.nik, nik))
    .limit(1);
  return person;
}

/** `personByNik` for many, by employee id. */
export async function peopleByIds(ids: string[]) {
  if (!ids.length) return [];
  return peopleQuery().where(inArray(schema.employees.id, ids));
}

export type AllocPerson = NonNullable<Awaited<ReturnType<typeof personByNik>>>;

/**
 * The eligibility rules, worded once — and *only* once.
 *
 * Pure, over data the caller has already loaded, because there are now two
 * kinds of caller with opposite shapes. The single-slot route and the
 * spreadsheet import ask about one pairing and are happy to fetch as they go
 * (`refusePairing` below wraps this for them). The allocation engine asks
 * about vacancies × spares — thousands of pairings in one pass — and a query
 * per question would be an N+1 in the one code path that runs against the
 * clock, minutes before a bus leaves.
 *
 * The alternative was a second copy of the rules written for bulk. Two
 * implementations of one rule drift, and the drift shows up as an operator who
 * may be paired by hand but never by the engine, which reads as a bug in
 * neither place.
 *
 * Returns the refusal message, or null when the pairing is sound.
 *
 * The message names the *unit's* requirement and nothing about the person
 * (owner, 2026-09-02). Every caller already has them: the picker dialog puts
 * the name in the first column of the same row, the import report carries `nik`
 * and `emp` as their own fields beside the issue, and the single-slot route
 * answers a supervisor who chose that operator a second earlier. Repeating it
 * inside the sentence only widened a badge that has to sit in a table cell.
 *
 * Short for the same reason. The advice these used to end with — "tandai
 * posisinya di master Posisi", "perpanjang dulu" — is a thing to do about the
 * refusal rather than the refusal itself, and it was being read in a place with
 * no room for it.
 */
export function pairingRefusal(
  unit: AllocUnit,
  person: AllocPerson,
  facts: {
    /** Whether the person holds the unit's required SIMPER code. */
    holdsCode: boolean;
    /** Site-local today, for the SIMPER expiry comparison. */
    today: string;
    /**
     * Whether this is the standing PLAN rather than a seat on a board.
     *
     * The plan records an intention — who holds which machine when both are
     * in service — so it admits a `standby` operator (owner, 2026-09-23):
     * somebody on light duty keeps their unit on paper, and the engine, which
     * draws only from `aktif`, is what leaves the seat empty on the day. A
     * board, a ticket and a manual intervention are about today and keep the
     * stricter rule.
     */
    planning?: boolean;
  }
): string | null {
  /* `nonaktif` is refused everywhere: they have left. `standby` is refused on
     a board and allowed in the plan — see `facts.planning`. */
  if (
    person.statusValue === "nonaktif" ||
    (!facts.planning && person.statusValue !== "aktif")
  )
    return `Karyawan berstatus ${person.statusValue} — hanya karyawan aktif yang masuk alokasi`;
  if (!person.fleetAllocation)
    return `Posisi "${person.positionName}" tidak masuk alokasi fleet`;
  if (unit.departmentId && person.departmentId !== unit.departmentId)
    return `Beda departemen — unit ini milik "${unit.departmentName}"`;
  if (unit.simperCodeId) {
    if (!facts.holdsCode) return `Tidak punya SIMPER "${unit.simperCodeName}"`;
    if (person.simperExp !== null && person.simperExp < facts.today)
      return `SIMPER kedaluwarsa ${person.simperExp}`;
  }
  return null;
}
