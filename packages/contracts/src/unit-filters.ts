import type { FilterSpec } from "./filters";

/**
 * The filter fields of `GET /v1/units`, by query parameter (ADR-0013). The API,
 * the server prefetch and the register's URL state all read the request
 * through this one declaration. The key order is the order the table's columns
 * come in, Lainnya (engine brand, description) last.
 */
export const UNIT_FILTER_SPEC = {
  /** Class, type, model, brand and SIMPER code are catalogue ids. */
  class: { type: "choice" },
  type: { type: "choice" },
  model: { type: "choice" },
  brand: { type: "choice" },
  /** Nullable: `empty` finds a unit that calls for no SIMPER code. */
  simperCode: { type: "choice", nullable: true },
  /** Nullable: `empty` finds the Global units, which no department owns. */
  department: { type: "choice", nullable: true },
  status: { type: "choice" },
  ftw: { type: "choice" },
  engineBrand: { type: "text" },
  description: { type: "text" },
} as const satisfies FilterSpec;

export type UnitFilterField = keyof typeof UNIT_FILTER_SPEC;

/** The values of the register Status filter (active or not; not Unit Status). */
export const UNIT_ACTIVITY_VALUES = ["active", "inactive"] as const;
export type UnitActivity = (typeof UNIT_ACTIVITY_VALUES)[number];

export function isUnitActivity(value: string): value is UnitActivity {
  return (UNIT_ACTIVITY_VALUES as readonly string[]).includes(value);
}

/** The values of the register's FTW filter. */
export const UNIT_FTW_VALUES = ["yes", "no"] as const;
export type UnitFtw = (typeof UNIT_FTW_VALUES)[number];

export function isUnitFtw(value: string): value is UnitFtw {
  return (UNIT_FTW_VALUES as readonly string[]).includes(value);
}

/** The page sizes the unit register offers; the default is 10. */
export const UNIT_PAGE_SIZES = [5, 10, 25] as const;
export const UNIT_DEFAULT_PAGE_SIZE = 10;
