/**
 * Fleet composition bounds, shared so the form and the API refuse at the same
 * numbers.
 *
 * A fleet is one leader (usually a digger) and the haulers it loads. The
 * bounds are operational rather than technical: a digger with nothing to load
 * is not a fleet, and the yard runs formations of up to twenty haulers —
 * twenty-one units with the leader (owner, 2026-12-06; it was thirteen).
 *
 * The leader is not counted here: it is `leaderUnitId`, apart from the list.
 */
export const FLEET_MIN_UNITS = 1;
export const FLEET_MAX_UNITS = 20;

/**
 * Unit types that may carry a fleet's crew to the pit.
 *
 * The field is called `bus` everywhere — the column, the import template, the
 * screen — because a bus is what it usually is. But the question the field
 * actually asks is "which unit brings this fleet's people to the location",
 * and a manhaul truck answers it just as well; a site short of buses runs them
 * daily. Restricting the choice to type `BUS` was reading the field's name
 * instead of its job.
 *
 * Kept as type names rather than a flag on the unit, because that is how the
 * master already distinguishes them and nothing else about these units differs.
 */
export const FLEET_TRANSPORT_TYPE_NAMES = ["BUS", "MANHAUL TRUCK"] as const;

/**
 * Whether a unit type may be a fleet's transport.
 *
 * Compared case- and padding-insensitively: the names come from an imported
 * master where "Manhaul Truck" is as likely to be typed as "MANHAUL TRUCK",
 * and a fleet refused over capitalisation is a support call, not a rule.
 */
export const isFleetTransportType = (typeName: string | null | undefined) =>
  FLEET_TRANSPORT_TYPE_NAMES.includes(
    (typeName ?? "")
      .trim()
      .toUpperCase() as (typeof FLEET_TRANSPORT_TYPE_NAMES)[number]
  );

/** For a refusal that names what the field will take. */
export const FLEET_TRANSPORT_TYPES_TEXT =
  FLEET_TRANSPORT_TYPE_NAMES.join(" atau ");

/**
 * A unit's operational status, derived from two stored flags — `breakdown`
 * wins over `standby`, and neither means `ready`. Ordered worst-first, which
 * is also the order the status screen sorts by: a broken unit is the row the
 * morning meeting is looking for.
 */
export const UNIT_STATUSES = ["breakdown", "standby", "ready"] as const;
export type UnitStatus = (typeof UNIT_STATUSES)[number];

/**
 * A status's place in that worst-first order, 0 the worst: what the API orders
 * the status list by.
 */
export const UNIT_STATUS_RANK = Object.fromEntries(
  UNIT_STATUSES.map((status, rank) => [status, rank])
) as Record<UnitStatus, number>;

/**
 * A unit's part in the formations (Peran), every unit exactly one: it leads or
 * hauls for a formation, or it is a support unit, or it is in no fleet.
 */
export const UNIT_ROLES = ["formation", "support", "none"] as const;
export type UnitRole = (typeof UNIT_ROLES)[number];

/** What happened to a standing PLAN pairing — an operator put on or taken off. */
export const PLAN_HISTORY_ACTIONS = ["assigned", "released"] as const;
export type PlanHistoryAction = (typeof PLAN_HISTORY_ACTIONS)[number];

/**
 * Where a PLAN change came from. `migration` marks the pairings that already
 * stood when the history began: their start is known, who made them is not.
 * `reset` is the live plan being brought back to the saved default.
 * `generate` is the PLAN's Generate button putting spares on today's empty
 * units.
 */
export const PLAN_HISTORY_SOURCES = [
  "board",
  "import",
  "migration",
  "reset",
  "generate",
] as const;
export type PlanHistorySource = (typeof PLAN_HISTORY_SOURCES)[number];

/* ------------------------------------------------------------ plan generate */

/** The operator a full unit gives up so a spare can take the seat. */
export type PlanGenerateReleased = {
  nik: string;
  name: string;
  /** Their roster code today — why they are not on this shift. */
  rosterCode: string | null;
  standby: boolean;
};

/** One spare put on one empty unit. */
export type PlanGenerateAssignment = {
  unit: string;
  simperCode: string | null;
  /** Prioritas Alokasi rank of the unit; null = unranked. */
  priority: number | null;
  nik: string;
  name: string;
  released: PlanGenerateReleased | null;
};

/** An empty unit no spare on the shift can take. */
export type PlanGenerateUnfilled = {
  unit: string;
  simperCode: string | null;
  priority: number | null;
};

/**
 * What Generate would do (owner, 2026-10-30): the shift it read off the clock
 * (before noon the day shift, after it the night), the spare each empty unit
 * gets, and the units left empty.
 */
export type PlanGeneratePreview = {
  date: string;
  shift: "day" | "night";
  assign: PlanGenerateAssignment[];
  unfilled: PlanGenerateUnfilled[];
  /** Spares on the shift that no empty unit took. */
  sparesLeft: number;
  /** Echoed by the commit, which refuses (409) if the answer has changed. */
  token: string;
};

export type PlanGenerateResult = {
  assigned: number;
  released: number;
  unfilled: number;
};

/* --------------------------------------------------- allocation priority */

/**
 * One orderable line of the allocation priority screen.
 *
 * The row is a **unit description** — `EXCAVATOR200T`, `REARDUMP60T` — which
 * is the register's own statement of how big a machine is. It replaced a
 * (class, SIMPER code) pair that existed only because the class was too
 * coarse: `SMALLDIGGER` covered both a 20-tonne excavator and a 47-tonne one,
 * so the licence had to stand in for a size the class would not give.
 *
 * Everything else here is context for setting a rank, never part of it. A
 * description covers one unit type but may cover several licences and makes,
 * and naming them is what lets somebody rank a line against real machines
 * instead of against a word.
 */
export type AllocationPriorityRow = {
  /** The key. Exactly as the register spells it. */
  description: string;
  /** The grouping heading. One per description — checked, not assumed. */
  typeName: string;
  /** How many active units this description covers, so a rank can be weighed. */
  units: number;
  /**
   * The licences these machines ask for.
   *
   * Shown because they are what decides who may drive them, and a description
   * can span several — four sit under `EXCAVATOR200T`. They no longer split
   * the row: all four are ~200-tonne excavators, and which of them a given
   * operator may take is settled by eligibility, not by this order.
   */
  simperCodeNames: string[];
  /** The makes, alphabetically. Shown, never ranked. */
  brandNames: string[];
  /** The machines themselves, in register order. */
  unitCodes: string[];
  /**
   * 1 is crewed first. Null means nobody has ordered this description yet — it
   * sorts last and says so, rather than inheriting a number it was never
   * given.
   */
  rank: number | null;
};

/** One entry of a reorder: the description, in its new position. */
export type AllocationPriorityInput = {
  description: string;
};
