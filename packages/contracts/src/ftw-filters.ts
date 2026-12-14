import type { FilterSpec } from "./filters";
import type { SortSpec } from "./sort";

/**
 * The FTW verdict grouped for colour and filtering (spec #166). The badge
 * always shows savera's own words; only the grouping is ours. Defined here once
 * and read by the API's query, its export and the browser's badge.
 */
export const FTW_CATEGORIES = ["tidak", "istirahat", "fit", "belum"] as const;
export type FtwCategory = (typeof FTW_CATEGORIES)[number];

/** A category that starts with these is Dapat… / Tidak…; any other wording rests. */
export const FTW_FIT_PREFIX = "Dapat";
export const FTW_TIDAK_PREFIX = "Tidak";

/** Dapat… is `fit`, Tidak… is `tidak`, any other wording is `istirahat`, none is `belum`. */
export function ftwCategoryOf(category: string | null): FtwCategory {
  if (!category) return "belum";
  if (category.startsWith(FTW_FIT_PREFIX)) return "fit";
  if (category.startsWith(FTW_TIDAK_PREFIX)) return "tidak";
  return "istirahat";
}

/** Reading order: red, yellow, green, then those who have not filed. */
export const FTW_CATEGORY_RANK: Record<FtwCategory, number> = {
  tidak: 0,
  istirahat: 1,
  fit: 2,
  belum: 3,
};

/** The two halves of the upload day: 1 before noon, 2 from noon. */
export const FTW_HALVES = ["1", "2"] as const;
export type FtwHalf = (typeof FTW_HALVES)[number];
export const isFtwHalf = (value: string): value is FtwHalf =>
  (FTW_HALVES as readonly string[]).includes(value);

/** Where the upload day divides. */
export const FTW_HALF_SPLIT = "12:00:00";

/** The longest range Tanggal accepts, both ends counted. */
export const FTW_MAX_RANGE_DAYS = 62;

/** One day of a row's 7-day strip. */
export type FtwStripDay = "ok" | "bad" | "na";
export const FTW_STRIP_DAYS = 7;

/**
 * The filter fields of `GET /v1/fit-to-work`, by query parameter. Tanggal is
 * always applied (default today, at most 62 days); Shift defaults to the
 * current upload half, which the API resolves, and `all` is the explicit
 * "every half". The remaining filters join this spec in the filters ticket.
 */
export const FTW_FILTER_SPEC = {
  shift: { type: "choice", default: "in.now" },
  date: {
    type: "date",
    presets: ["today", "yesterday", "last.7", "last.30"],
    default: "today",
    maxRangeDays: FTW_MAX_RANGE_DAYS,
  },
} as const satisfies FilterSpec;

export type FtwFilterField = keyof typeof FTW_FILTER_SPEC;

/**
 * The sortable columns of `GET /v1/fit-to-work` (ADR-0012, column sort), by
 * `sort` value, each with its first-click direction: shortest sleep first,
 * latest day and latest upload first. The default is the colour order and is
 * never written.
 */
export const FTW_SORT_SPEC = {
  sleep: { first: "asc" },
  date: { first: "desc" },
  sentAt: { first: "desc" },
} as const satisfies SortSpec;

export type FtwSortColumn = keyof typeof FTW_SORT_SPEC;
