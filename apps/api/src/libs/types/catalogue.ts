import type { UnitKind } from "@universe/contracts";

/**
 * One catalogue entry with the columns of its own table. The optional fields
 * are those only some catalogues have, and are absent, not empty, on the rest.
 */
export type CatalogueEntry = {
  id: string;
  name: string;
  active: boolean;
  /** ISO timestamp. */
  createdAt: string;
  description?: string;
  /** Companies only: the short code beside the name. */
  code?: string;
  /** Positions only: whether someone holding it is allocated a unit. */
  fleetAllocation?: boolean;
  /** Unit types only: how the phone draws the unit. */
  unitKind?: UnitKind;
  /** Departments only: the owning company. */
  companyId?: string;
  /** Positions only: the owning department. */
  departmentId?: string;
};

/**
 * One entry as its catalogue's list shows it, with the names of what owns it:
 * a department its company, a position its department and company.
 */
export type CatalogueList = CatalogueEntry & {
  companyName?: string;
  departmentName?: string;
  companyCode?: string;
};

/** One entry by its id: the list's row. */
export type CatalogueDetail = CatalogueList;

/** An active entry as a picker lists it, with the owner it narrows by. */
export type CatalogueOption = Pick<
  CatalogueEntry,
  "id" | "name" | "companyId" | "departmentId" | "description"
>;

/** An entry that can own others, by its names from the outermost owner in. */
export type CatalogueOwner = { id: string; path: string[] };

/**
 * What a new entry is written with. A field its catalogue does not have is
 * ignored; an absent one takes its column's default.
 */
export type CatalogueCreate = Pick<CatalogueEntry, "name"> &
  Partial<Omit<CatalogueEntry, "id" | "name" | "createdAt">>;

/** What an edit may change: everything but the owner. */
export type CatalogueUpdate = Partial<
  Omit<CatalogueCreate, "companyId" | "departmentId">
>;

/** How many rows of one register point at an entry. */
export type CatalogueReference = {
  referrer:
    | "units"
    | "employees"
    | "departments"
    | "positions"
    | "rosterDocuments"
    | "operatorPoints";
  count: number;
};

/**
 * What a bulk delete did: how many entries went, those already gone included,
 * and each one kept because something still holds it.
 */
export type CatalogueBulkDeleteResult = {
  deleted: number;
  blocked: { id: string; name: string; references: number }[];
};
