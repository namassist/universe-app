/**
 * The attendance and FTW exports' filters: the Table Toolbar's, applied to
 * the rows the list already holds (`docs/table-filter-api.md` §2.9).
 *
 * Both screens load a date range and filter it in the browser, so these
 * predicates repeat the web's (`components/menus/readiness-filters.ts`) for
 * the file: an export that ignored them would hand somebody the whole range
 * when they had narrowed it to nine names.
 *
 * The values are the names the rows carry (savera's company and department
 * text), not ids. A name can hold a comma ("HAULING, LOADING"), and Elysia
 * splits a query array at every comma, so the exports take these filters in
 * a JSON body, where an array stays the array it was sent as.
 *
 * Operators, as the toolbar's: `{key}` any of, `{key}Not` none of (a row
 * with no value is kept), `{key}Empty` true for no value and false for any;
 * `q` contains and `qNot` does not contain, over each searched column on its
 * own. A blank means absent. Pure, so `readiness-export-filter.test.ts`
 * covers it.
 */

import { present } from "./list-filter";

/** One list field's three parameters. */
export type ListFilter = {
  any?: readonly string[];
  not?: readonly string[];
  empty?: boolean | "";
};

type RowValue = string | readonly string[] | null | undefined;

const valuesOf = (value: RowValue): readonly string[] =>
  value === null || value === undefined
    ? []
    : typeof value === "string"
      ? value === ""
        ? []
        : [value]
      : value.filter((v) => v !== "");

/** Whether a row's value (or values) passes one list field's filters. */
export function listMatches(value: RowValue, filter: ListFilter): boolean {
  const held = valuesOf(value);
  const any = present(filter.any);
  const not = present(filter.not);
  if (any.length && !held.some((v) => any.includes(v))) return false;
  if (not.length && held.some((v) => not.includes(v))) return false;
  if (filter.empty === true && held.length) return false;
  if (filter.empty === false && !held.length) return false;
  return true;
}

/**
 * The search: `q` held by one of `texts`, `qNot` by none of them, each column
 * on its own and case aside. An empty column holds nothing.
 */
export function searchMatches(
  texts: readonly (string | null | undefined)[],
  q?: string,
  qNot?: string
): boolean {
  const holds = (needle: string) =>
    texts.some((text) => !!text && text.toLowerCase().includes(needle));
  const want = q?.trim().toLowerCase();
  const refuse = qNot?.trim().toLowerCase();
  if (want && !holds(want)) return false;
  if (refuse && holds(refuse)) return false;
  return true;
}

/* ---------------------------------------------------------- attendance */

export const ATTENDANCE_STATUSES = [
  "no-tap",
  "mismatch",
  "late",
  "on-time",
] as const;
export type AttendanceStatus = (typeof ATTENDANCE_STATUSES)[number];

type AttendanceRowLike = {
  nik: string;
  name: string | null;
  company: string | null;
  department: string | null;
  rosterCode: string | null;
  firstInAt: string | null;
  late: boolean | null;
};

/**
 * The statuses a row reads as on screen. Not a column: derived, as the
 * screen derives them. A tap with no roster behind it, or no gate to judge
 * it by, holds none — we can neither fault nor clear it.
 */
export function attendanceStatusTags(
  row: Pick<AttendanceRowLike, "firstInAt" | "late" | "rosterCode">
): AttendanceStatus[] {
  if (!row.firstInAt) return ["no-tap"];
  const tags: AttendanceStatus[] = [];
  if (
    row.rosterCode !== null &&
    row.rosterCode !== "D" &&
    row.rosterCode !== "N"
  )
    tags.push("mismatch");
  if (row.late === true) tags.push("late");
  if (row.late === false) tags.push("on-time");
  return tags;
}

export type AttendanceExportFilter = {
  company?: string[];
  companyNot?: string[];
  companyEmpty?: boolean | "";
  department?: string[];
  departmentNot?: string[];
  departmentEmpty?: boolean | "";
  roster?: string[];
  rosterNot?: string[];
  rosterEmpty?: boolean | "";
  status?: string[];
  statusNot?: string[];
  q?: string;
  qNot?: string;
};

export function attendanceExportMatches(
  row: AttendanceRowLike,
  f: AttendanceExportFilter
): boolean {
  return (
    listMatches(row.company, {
      any: f.company,
      not: f.companyNot,
      empty: f.companyEmpty,
    }) &&
    listMatches(row.department, {
      any: f.department,
      not: f.departmentNot,
      empty: f.departmentEmpty,
    }) &&
    listMatches(row.rosterCode, {
      any: f.roster,
      not: f.rosterNot,
      empty: f.rosterEmpty,
    }) &&
    listMatches(attendanceStatusTags(row), {
      any: f.status,
      not: f.statusNot,
    }) &&
    searchMatches([row.name, row.nik], f.q, f.qNot)
  );
}

/* ------------------------------------------------------------- FTW */

export const FTW_CATEGORIES = [
  "fit",
  "istirahat",
  "tidak",
  "belum",
  "late",
] as const;
export type FtwCategory = (typeof FTW_CATEGORIES)[number];

/** savera's verdict as the screen groups it; no verdict is not filed yet. */
export function ftwCategoryKey(
  sleepCategory: string | null
): Exclude<FtwCategory, "late"> {
  if (!sleepCategory) return "belum";
  const cat = sleepCategory.toLowerCase();
  if (cat.startsWith("dapat")) return "fit";
  if (cat.startsWith("tidak")) return "tidak";
  return "istirahat";
}

/**
 * The half of the day a row belongs to — "1" before noon, "2" after.
 *
 * An upload is placed by when it was sent (savera's own `shift` column says
 * "Shift 1" on every row). Somebody who never sent one is placed by the shift
 * the roster owed it for, which is the only thing that says when he should
 * have (owner, 2026-09-17).
 */
export function ftwHalfOf(row: {
  sentAt: string | null;
  rosterShift: "day" | "night" | null;
}): "1" | "2" | "" {
  if (row.sentAt) return row.sentAt.slice(11, 19) < "12:00:00" ? "1" : "2";
  if (row.rosterShift) return row.rosterShift === "day" ? "1" : "2";
  return "";
}

type FtwRowLike = {
  nik: string;
  name: string;
  company: string | null;
  department: string | null;
  sentAt: string | null;
  rosterShift: "day" | "night" | null;
  late: boolean;
  sleepCategory: string | null;
};

export type FtwExportFilter = {
  company?: string[];
  companyNot?: string[];
  companyEmpty?: boolean | "";
  department?: string[];
  departmentNot?: string[];
  departmentEmpty?: boolean | "";
  shift?: string[];
  shiftNot?: string[];
  category?: string[];
  categoryNot?: string[];
  q?: string;
  qNot?: string;
};

/** The verdict, plus "late" — an administrative state, not a verdict. */
const ftwCategoryTags = (row: FtwRowLike): FtwCategory[] =>
  row.late
    ? [ftwCategoryKey(row.sleepCategory), "late"]
    : [ftwCategoryKey(row.sleepCategory)];

export function ftwExportMatches(row: FtwRowLike, f: FtwExportFilter): boolean {
  return (
    listMatches(row.company, {
      any: f.company,
      not: f.companyNot,
      empty: f.companyEmpty,
    }) &&
    listMatches(row.department, {
      any: f.department,
      not: f.departmentNot,
      empty: f.departmentEmpty,
    }) &&
    listMatches(ftwHalfOf(row), { any: f.shift, not: f.shiftNot }) &&
    listMatches(ftwCategoryTags(row), {
      any: f.category,
      not: f.categoryNot,
    }) &&
    searchMatches([row.name, row.nik], f.q, f.qNot)
  );
}
