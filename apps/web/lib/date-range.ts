/**
 * Calendar arithmetic for the Table Toolbar's date filter.
 *
 * Every date is an ISO day string (`YYYY-MM-DD`) and every month a `YYYY-MM`.
 * They are the URL's format and the API's format, compare correctly as plain
 * strings, and carry no time zone to drift: the arithmetic below runs in UTC
 * only to count days, never to read a wall clock.
 *
 * Pure, so `date-range.test.ts` covers it without a browser.
 */

/** A range; `null` is an end not chosen yet, or left open on purpose. */
export type DateRange = { from: string | null; to: string | null };

/**
 * How a date field is picked (owner, 2026-12-01): one type, three modes.
 * `range` is the two-month calendar, `day` the same calendar with one click
 * as the whole selection, `month` a grid of twelve months.
 */
export type DateMode = "range" | "day" | "month";

export type PresetKey = "today" | "last7" | "last30" | "thisWeek" | "thisMonth";

export type RangeIssue =
  "empty" | "open" | "reversed" | "tooLong" | "afterMax" | "beforeMin";

export type RangeLimits = {
  /** Longest range allowed, counting both ends (the API's own limit). */
  maxSpanDays?: number;
  /** Latest day allowed, usually today. */
  max?: string;
  /** Earliest day allowed. */
  min?: string;
  /** Whether one end may stay empty: "since 24 Nov", "up to 1 Dec". */
  openEnded?: boolean;
};

/** Words the formatter needs, so this module stays free of the dictionary. */
export type RangeLabels = {
  /** Twelve short month names, January first. */
  months: readonly string[];
  since: string;
  until: string;
  /** Shown when nothing is chosen yet. */
  pick: string;
};

const DAY_MS = 86_400_000;
const ISO_DAY = /^(\d{4})-(\d{2})-(\d{2})$/;
const ISO_MONTH = /^(\d{4})-(\d{2})$/;

const pad = (n: number) => String(n).padStart(2, "0");

/**
 * A UTC midnight for a calendar day. `Date.UTC` reads years 0–99 as 1900–1999,
 * so the year is set separately to keep "0050" the year 50 rather than 1950.
 */
const utcDay = (y: number, monthIndex: number, d: number): Date => {
  const at = new Date(Date.UTC(2000, monthIndex, d));
  at.setUTCFullYear(y, monthIndex, d);
  return at;
};

const toUtc = (iso: string): Date => {
  const [y, m, d] = iso.split("-").map(Number) as [number, number, number];
  return utcDay(y, m - 1, d);
};

const fromUtc = (at: Date): string =>
  `${String(at.getUTCFullYear()).padStart(4, "0")}-${pad(at.getUTCMonth() + 1)}-${pad(at.getUTCDate())}`;

/** A real calendar day in `YYYY-MM-DD`, nothing more and nothing less. */
export function isIsoDate(value: string): boolean {
  const match = ISO_DAY.exec(value);
  if (!match) return false;
  return fromUtc(toUtc(value)) === value;
}

/** A real month in `YYYY-MM`. */
export function isIsoMonth(value: string): boolean {
  const match = ISO_MONTH.exec(value);
  if (!match) return false;
  const month = Number(match[2]);
  return month >= 1 && month <= 12;
}

export function addDays(iso: string, days: number): string {
  return fromUtc(new Date(toUtc(iso).getTime() + days * DAY_MS));
}

export function addMonths(month: string, months: number): string {
  const [y, m] = month.split("-").map(Number) as [number, number];
  const at = utcDay(y, m - 1 + months, 1);
  return fromUtc(at).slice(0, 7);
}

/** Days in a range, counting both ends: one day is a span of 1. */
export function spanDays(from: string, to: string): number {
  return Math.round((toUtc(to).getTime() - toUtc(from).getTime()) / DAY_MS) + 1;
}

/** The month a day falls in. */
export const monthOf = (iso: string): string => iso.slice(0, 7);

/**
 * One month as calendar cells, Monday first. Days before the 1st are `null`
 * so the first row lines up under its weekday; the grid stops at the last day
 * rather than padding the final row.
 */
export function monthGrid(month: string): (string | null)[] {
  const first = `${month}-01`;
  const lead = (toUtc(first).getUTCDay() + 6) % 7;
  const last = monthRange(month).to as string;
  const days = Number(last.slice(8));
  return [
    ...Array.from({ length: lead }, () => null),
    ...Array.from({ length: days }, (_, i) => `${month}-${pad(i + 1)}`),
  ];
}

/** A whole month, first day to last. */
export function monthRange(month: string, max?: string): DateRange {
  const [y, m] = month.split("-").map(Number) as [number, number];
  const last = fromUtc(utcDay(y, m, 0));
  // The month in progress ends today when nothing after `max` may be chosen:
  // "December" on the 17th means the 1st to the 17th, not a range that runs
  // into days that are refused.
  return { from: `${month}-01`, to: max && last > max ? max : last };
}

/**
 * The range after a click on `day`.
 *
 * `range`: a finished range, or none, starts again at the click; a click
 * before the start moves the start; anything else ends the range there.
 * `day`: the click is the whole answer. (`month` picks through `monthRange`.)
 */
export function clickDay(
  current: DateRange,
  day: string,
  mode: DateMode
): DateRange {
  if (mode !== "range") return { from: day, to: day };
  const { from, to } = current;
  if (!from || to) return { from: day, to: null };
  if (day < from) return { from: day, to: null };
  return { from, to: day };
}

/** The presets offered above the calendar, all ending today. */
export function presetRange(key: PresetKey, today: string): DateRange {
  switch (key) {
    case "today":
      return { from: today, to: today };
    case "last7":
      return { from: addDays(today, -6), to: today };
    case "last30":
      return { from: addDays(today, -29), to: today };
    case "thisWeek": {
      const sinceMonday = (toUtc(today).getUTCDay() + 6) % 7;
      return { from: addDays(today, -sinceMonday), to: today };
    }
    case "thisMonth":
      return { from: `${monthOf(today)}-01`, to: today };
  }
}

/** Why a range cannot be applied yet, or `null` when it can. */
export function rangeIssue(
  range: DateRange,
  limits: RangeLimits
): RangeIssue | null {
  const { from, to } = range;
  if (!from && !to) return "empty";
  if (!from || !to) {
    if (!limits.openEnded) return "open";
  } else {
    if (to < from) return "reversed";
    if (limits.maxSpanDays && spanDays(from, to) > limits.maxSpanDays)
      return "tooLong";
  }
  const latest = to ?? from;
  const earliest = from ?? to;
  if (limits.max && latest && latest > limits.max) return "afterMax";
  if (limits.min && earliest && earliest < limits.min) return "beforeMin";
  return null;
}

/** Whether a day falls inside a range; an open end reaches forever. */
export function inRange(day: string, range: DateRange): boolean {
  if (range.from && day < range.from) return false;
  if (range.to && day > range.to) return false;
  return true;
}

/**
 * A range as the chip and the editor's footer print it.
 *
 * The year is left out while everything is in the current year, and named on
 * both ends once a range crosses one — "28 Des 2025 – 3 Jan 2026" — so a
 * reader never has to guess which December. A `day` always carries its year:
 * it stands alone, with no second date beside it to anchor it.
 */
export function formatRange(
  range: DateRange,
  mode: DateMode,
  today: string,
  labels: RangeLabels
): string {
  const year = today.slice(0, 4);
  const short = (iso: string, withYear: boolean) => {
    const day = Number(iso.slice(8));
    const month = labels.months[Number(iso.slice(5, 7)) - 1];
    return `${day} ${month}${withYear ? ` ${iso.slice(0, 4)}` : ""}`;
  };
  const { from, to } = range;

  if (mode === "month" && from) {
    const month = labels.months[Number(from.slice(5, 7)) - 1];
    return `${month} ${from.slice(0, 4)}`;
  }
  if (!from && !to) return labels.pick;
  if (from && !to)
    return `${labels.since} ${short(from, from.slice(0, 4) !== year)}`;
  if (!from && to)
    return `${labels.until} ${short(to, to.slice(0, 4) !== year)}`;

  const a = from as string;
  const b = to as string;
  if (a === b) return short(a, mode === "day" || a.slice(0, 4) !== year);
  const crosses = a.slice(0, 4) !== b.slice(0, 4);
  return `${short(a, crosses)} – ${short(b, crosses || b.slice(0, 4) !== year)}`;
}
