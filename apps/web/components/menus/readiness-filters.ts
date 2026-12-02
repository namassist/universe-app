/**
 * Attendance's and Fit to Work's Table Toolbar filters: which fields each
 * list offers, how each field reads a row, and what the export is sent.
 *
 * Both lists ask the API for a date range and filter the rest here, in the
 * browser. The date is required: removing its chip goes back to today. The
 * roster (attendance) and the upload half (FTW) open on the shift in
 * progress, but are not required — removing them means every shift. The
 * company is offered only on a site with more than one.
 *
 * The export repeats the filters on the server
 * (`apps/api/src/readiness-export-filter.ts`). Company and department are the
 * names the rows carry, and a name can hold a comma, so the export takes them
 * in a JSON body, not a query.
 *
 * Rows are typed by the columns read, not by the query rows, so a test can
 * build them by hand. Pure, so `readiness-filters.test.ts` covers it.
 */

import type { Dict } from "@/lib/i18n/id";
import {
  columnSearch,
  filterRows,
  type Filter,
  type FilterField,
  type FilterOption,
  type RowAccess,
} from "@/lib/table-filter";
import {
  filtersToQuery,
  type ApiQuery,
  type QuerySpecs,
} from "@/lib/table-filter-query";

import { ftwCatOf, ftwRowShift, type FtwCatKey } from "./fit-to-work-shared";

/* ------------------------------------------------------------- shared */

const byName = (a: string, b: string) => a.localeCompare(b);

/** Each value once, sorted, as options labelled by themselves. */
const nameOptions = (
  names: Iterable<string | null | undefined>
): FilterOption[] =>
  [...new Set([...names].filter((n): n is string => !!n))]
    .sort(byName)
    .map((n) => ({ value: n, label: n }));

const searchField = (t: Dict, placeholder: string): FilterField => ({
  key: "q",
  label: t.ttSearchField,
  type: "text",
  ops: ["contains", "ncontains"],
  placeholder,
});

/** Today by default and on removal; never past today. */
const dateField = (
  t: Dict,
  today: string,
  maxSpanDays: number
): FilterField => ({
  key: "date",
  label: t.lblDate,
  type: "date",
  required: true,
  max: today,
  maxSpanDays,
  default: { key: "date", op: "range", value: { from: today, to: today } },
});

/** A choice with one option is furniture: hidden until there are two. */
const companyField = (t: Dict, options: FilterOption[]): FilterField => ({
  key: "company",
  label: t.thCompany,
  type: "multi",
  nullable: true,
  hidden: options.length < 2,
  options,
});

/** What both exports are sent for the fields they share. */
const SHARED_QUERY: QuerySpecs = {
  date: { kind: "range", from: "from", to: "to" },
  q: { kind: "search" },
  company: { kind: "list", param: "company", emptyParam: "companyEmpty" },
  department: {
    kind: "list",
    param: "department",
    emptyParam: "departmentEmpty",
  },
};

/* ---------------------------------------------------------- attendance */

/**
 * The API caps a range at 62 days, counting both ends; the list asks for
 * exactly the range shown.
 */
export const ATTENDANCE_MAX_SPAN_DAYS = 62;

export type AttendanceStatus = "no-tap" | "mismatch" | "late" | "on-time";

type AttendanceLike = {
  nik: string;
  name: string | null;
  date: string;
  company: string | null;
  department: string | null;
  rosterCode: string | null;
  firstInAt: string | null;
  late: boolean | null;
};

/**
 * Tapped in on a day the roster does not schedule. A null `rosterCode` is
 * not one: most taps from NIKs with no roster would light up otherwise, to
 * report a gap in our records rather than anything about them.
 */
export const isAttendanceMismatch = (
  r: Pick<AttendanceLike, "firstInAt" | "rosterCode">
): boolean =>
  !!r.firstInAt &&
  r.rosterCode !== null &&
  r.rosterCode !== "D" &&
  r.rosterCode !== "N";

/**
 * The statuses a row reads as. A tap with no roster, or no gate to judge it
 * by, holds none: we can neither fault nor clear it.
 */
export function attendanceStatusTags(
  r: Pick<AttendanceLike, "firstInAt" | "rosterCode" | "late">
): AttendanceStatus[] {
  if (!r.firstInAt) return ["no-tap"];
  const tags: AttendanceStatus[] = [];
  if (isAttendanceMismatch(r)) tags.push("mismatch");
  if (r.late === true) tags.push("late");
  if (r.late === false) tags.push("on-time");
  return tags;
}

/**
 * Only D and N: the other codes say why somebody is *not* on shift, and a
 * screen about who turned up has no question they answer.
 */
export const attendanceFields = (
  t: Dict,
  ctx: {
    today: string;
    /** The department catalogue's names. */
    departments: readonly string[];
    rows: readonly Pick<AttendanceLike, "company" | "department">[];
  }
): FilterField[] => [
  searchField(t, t.searchEmp),
  dateField(t, ctx.today, ATTENDANCE_MAX_SPAN_DAYS),
  {
    key: "department",
    label: t.thDept,
    type: "multi",
    nullable: true,
    /* The catalogue's, and any the rows hold that it no longer lists. */
    options: nameOptions([
      ...ctx.departments,
      ...ctx.rows.map((r) => r.department),
    ]),
  },
  {
    key: "roster",
    label: t.thRoster,
    type: "multi",
    nullable: true,
    options: [
      { value: "D", label: `D — ${t.rcD}` },
      { value: "N", label: `N — ${t.rcN}` },
    ],
  },
  {
    key: "status",
    label: t.thStatus,
    type: "multi",
    options: [
      { value: "no-tap", label: t.attNoTap },
      { value: "mismatch", label: t.attMismatch },
      { value: "late", label: t.attLate },
      { value: "on-time", label: t.attOnTime },
    ],
  },
  companyField(t, nameOptions(ctx.rows.map((r) => r.company))),
];

export const attendanceAccess: RowAccess<AttendanceLike> = {
  q: columnSearch((r) => [r.name, r.nik]),
  date: (r) => r.date,
  department: (r) => r.department,
  roster: (r) => r.rosterCode,
  status: attendanceStatusTags,
  company: (r) => r.company,
};

/** The screen opens on the shift in progress (`useUrlFilters`, `initial`). */
export const attendanceOpening = (shift: "D" | "N"): Filter[] => [
  { key: "roster", op: "any", value: [shift] },
];

const ATTENDANCE_QUERY: QuerySpecs = {
  ...SHARED_QUERY,
  roster: { kind: "list", param: "roster", emptyParam: "rosterEmpty" },
  status: { kind: "list", param: "status" },
};

/** The body `POST /v1/attendance/export` is sent. */
export const attendanceExportBody = (filters: readonly Filter[]): ApiQuery =>
  filtersToQuery(filters, ATTENDANCE_QUERY) ?? {};

/* ------------------------------------------------------------- FTW */

/**
 * The API refuses a range past 62 days, counting both ends, and the list is
 * fetched six days wider than shown for the history strip: 56 + 6 = 62.
 */
export const FTW_MAX_SPAN_DAYS = 56;

type FtwStatus = FtwCatKey | "late";

type FtwLike = {
  nik: string;
  name: string;
  date: string;
  company: string | null;
  department: string | null;
  sentAt: string | null;
  rosterShift: "day" | "night" | null;
  late: boolean;
  sleepCategory: string | null;
};

const ftwStatusTags = (r: FtwLike): FtwStatus[] =>
  r.late ? [ftwCatOf(r.sleepCategory), "late"] : [ftwCatOf(r.sleepCategory)];

export const ftwAccess: RowAccess<FtwLike> = {
  q: columnSearch((r) => [r.name, r.nik]),
  /* Also what drops the week fetched before the range for the strip. */
  date: (r) => r.date,
  status: ftwStatusTags,
  company: (r) => r.company,
  department: (r) => r.department,
  shift: (r) => {
    const half = ftwRowShift(r);
    return half === null ? null : String(half);
  },
};

/**
 * Company and department are savera's own text, so the options are the
 * rows': offering one the data never holds would be a filter that can only
 * return nothing. The departments narrow to the chosen company, the way a
 * department belongs to one, and a new company clears the department.
 */
export const ftwFields = (
  t: Dict,
  ctx: {
    today: string;
    rows: readonly FtwLike[];
    /** The company filter the department options narrow to, if any. */
    company?: Filter;
  }
): FilterField[] => {
  const underCompany = ctx.company
    ? filterRows(ctx.rows, [ctx.company], { company: ftwAccess.company! })
    : ctx.rows;
  return [
    searchField(t, t.searchOp),
    dateField(t, ctx.today, FTW_MAX_SPAN_DAYS),
    {
      key: "status",
      label: t.thStatus,
      type: "multi",
      options: [
        { value: "fit", label: t.bFit },
        { value: "istirahat", label: t.ftwStatKurang },
        { value: "tidak", label: t.ftwNoWork },
        { value: "belum", label: t.ftwStatBelum },
        /* Not a sleep verdict: the administrative state a supervisor comes
           to this screen to act on. */
        { value: "late", label: t.ftwStatLate },
      ],
    },
    companyField(t, nameOptions(ctx.rows.map((r) => r.company))),
    {
      key: "department",
      label: t.thDept,
      type: "multi",
      nullable: true,
      dependsOn: ["company"],
      options: nameOptions(underCompany.map((r) => r.department)),
    },
    {
      key: "shift",
      label: t.thShift,
      type: "multi",
      /* Fixed halves of the day, derived from the upload time: the two
         options always exist and always mean the same thing. */
      options: [
        { value: "1", label: t.ftwShift1 },
        { value: "2", label: t.ftwShift2 },
      ],
    },
  ];
};

/** The screen opens on the half of the day it is opened in. */
export const ftwOpening = (half: 1 | 2): Filter[] => [
  { key: "shift", op: "any", value: [String(half)] },
];

/**
 * Every filter but the shift, so an empty table can tell "nothing matches"
 * from "this half of the day has no uploads yet".
 */
export const withoutShift = (filters: readonly Filter[]): Filter[] =>
  filters.filter((f) => f.key !== "shift");

const FTW_QUERY: QuerySpecs = {
  ...SHARED_QUERY,
  shift: { kind: "list", param: "shift" },
  status: { kind: "list", param: "category" },
};

/** The body `POST /v1/fit-to-work/export` is sent. */
export const ftwExportBody = (filters: readonly Filter[]): ApiQuery =>
  filtersToQuery(filters, FTW_QUERY) ?? {};
