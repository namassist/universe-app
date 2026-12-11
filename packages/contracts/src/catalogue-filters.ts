import type { MasterKind } from "./access";
import type { FilterSpec } from "./filters";

/** The values of the catalogues' Status filter. */
export const CATALOGUE_STATUSES = ["active", "inactive"] as const;
export type CatalogueStatus = (typeof CATALOGUE_STATUSES)[number];

export function isCatalogueStatus(value: string): value is CatalogueStatus {
  return (CATALOGUE_STATUSES as readonly string[]).includes(value);
}

/** The values of Jabatan's Alokasi Fleet filter. */
export const FLEET_FLAGS = ["yes", "no"] as const;
export type FleetFlag = (typeof FLEET_FLAGS)[number];

export function isFleetFlag(value: string): value is FleetFlag {
  return (FLEET_FLAGS as readonly string[]).includes(value);
}

/**
 * The filter fields of `GET /v1/master/:kind`, by query parameter (ADR-0013).
 * The API, the server prefetch and each catalogue's URL state read the request
 * through these declarations. Every catalogue has Status; the rest are per
 * kind. The key order is the order the table's columns come in, Lainnya last.
 */
const STATUS = { status: { type: "choice" } } as const satisfies FilterSpec;
const DESCRIPTION = {
  description: { type: "text" },
} as const satisfies FilterSpec;

/** Every field any catalogue declares, for the API's one query shape. */
export const CATALOGUE_FILTER_SPEC = {
  company: { type: "choice" },
  department: { type: "choice" },
  unitKind: { type: "choice" },
  ...DESCRIPTION,
  fleet: { type: "choice" },
  ...STATUS,
} as const satisfies FilterSpec;

export type CatalogueFilterField = keyof typeof CATALOGUE_FILTER_SPEC;

/** The filter spec of each catalogue, in the column order of its screen. */
export const CATALOGUE_FILTER_SPECS: Record<MasterKind, FilterSpec> = {
  perusahaan: { ...DESCRIPTION, ...STATUS },
  departemen: { company: { type: "choice" }, ...DESCRIPTION, ...STATUS },
  jabatan: {
    department: { type: "choice" },
    ...DESCRIPTION,
    fleet: { type: "choice" },
    ...STATUS,
    // Not a column of Jabatan's table: reached through the department.
    company: { type: "choice" },
  },
  "jenis-unit": { unitKind: { type: "choice" }, ...STATUS },
  "kelas-unit": { ...DESCRIPTION, ...STATUS },
  "merk-unit": STATUS,
  "model-unit": STATUS,
  simper: { ...DESCRIPTION, ...STATUS },
  "kode-simper": { ...DESCRIPTION, ...STATUS },
  mess: STATUS,
};

/** The page sizes the catalogue screens offer; the default is the first-listed 10. */
export const CATALOGUE_PAGE_SIZES = [5, 10, 25] as const;
export const CATALOGUE_DEFAULT_PAGE_SIZE = 10;
