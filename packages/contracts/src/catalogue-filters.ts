import type { MasterKind } from "./access";
import type { FilterSpec } from "./filters";

/** The values of the catalogues' Status filter. */
export const CATALOGUE_STATUSES = ["active", "inactive"] as const;
export type CatalogueStatus = (typeof CATALOGUE_STATUSES)[number];

export function isCatalogueStatus(value: string): value is CatalogueStatus {
  return (CATALOGUE_STATUSES as readonly string[]).includes(value);
}

/**
 * The filter fields of `GET /v1/master/:kind`, by query parameter (ADR-0013).
 * The API, the server prefetch and each catalogue's URL state read the request
 * through this one declaration. Every catalogue has Status; the other fields
 * are declared here as they are adopted.
 */
export const CATALOGUE_FILTER_SPEC = {
  status: { type: "choice" },
} as const satisfies FilterSpec;

export type CatalogueFilterField = keyof typeof CATALOGUE_FILTER_SPEC;

/** The filter spec of each catalogue; fields beyond Status are declared per kind. */
export const CATALOGUE_FILTER_SPECS: Record<MasterKind, FilterSpec> = {
  perusahaan: CATALOGUE_FILTER_SPEC,
  departemen: CATALOGUE_FILTER_SPEC,
  jabatan: CATALOGUE_FILTER_SPEC,
  "jenis-unit": CATALOGUE_FILTER_SPEC,
  "kelas-unit": CATALOGUE_FILTER_SPEC,
  "merk-unit": CATALOGUE_FILTER_SPEC,
  "model-unit": CATALOGUE_FILTER_SPEC,
  simper: CATALOGUE_FILTER_SPEC,
  "kode-simper": CATALOGUE_FILTER_SPEC,
  mess: CATALOGUE_FILTER_SPEC,
};

/** The page sizes the catalogue screens offer; the default is the first-listed 10. */
export const CATALOGUE_PAGE_SIZES = [5, 10, 25] as const;
export const CATALOGUE_DEFAULT_PAGE_SIZE = 10;
