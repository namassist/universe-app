/**
 * The FTW list's relative values, resolved against the site's clock.
 *
 * `today`, `yesterday`, `last.N` and the current upload half mean different
 * things at different moments, and the browser's clock is not the site's. The
 * URL keeps them unresolved; the API resolves them here, as a pure function of
 * `now` read in the server's local time (the same clock `localDate` uses, so
 * the dashboard and this list agree about which day it is).
 */

import {
  FTW_HALF_SPLIT,
  FTW_MAX_RANGE_DAYS,
  inclusiveDays,
  isFtwHalf,
  isIsoDate,
  presetDays,
  type DateFilter,
  type Filter,
  type FtwHalf,
} from "@universe/contracts";

const pad = (n: number) => String(n).padStart(2, "0");

/** The site's calendar date at `now`. */
export function siteToday(now: Date): string {
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** An ISO date `days` before `iso` (negative: after). */
export function daysBefore(iso: string, days: number): string {
  const at = new Date(`${iso}T00:00:00Z`);
  at.setUTCDate(at.getUTCDate() - days);
  return at.toISOString().slice(0, 10);
}

/** The upload half the site is in at `now`: 1 before noon, 2 from noon. */
export function currentHalf(now: Date): FtwHalf {
  const at = `${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;
  return at < FTW_HALF_SPLIT ? "1" : "2";
}

/** The days Tanggal covers, inclusive. */
export type FtwRange = { from: string; to: string };

/** The date filter as days at `now`; a missing or foreign filter reads as today. */
export function resolveFtwRange(
  filter: Filter | undefined,
  now: Date
): FtwRange {
  const today = siteToday(now);
  if (filter?.type !== "date") return { from: today, to: today };
  const date: DateFilter = filter;
  switch (date.operator) {
    case "yesterday": {
      const day = daysBefore(today, 1);
      return { from: day, to: day };
    }
    case "last.7":
    case "last.30":
      return {
        from: daysBefore(today, presetDays(date.operator) - 1),
        to: today,
      };
    case "on":
      return { from: date.value, to: date.value };
    case "between": {
      const [from = today, to = today] = date.value.split(",");
      return { from, to };
    }
    default:
      return { from: today, to: today };
  }
}

/**
 * The halves Shift narrows to at `now`, or null when it does not narrow
 * (`all`, or both halves listed). `in.now` is the current half; `notin` is the
 * other half.
 */
export function resolveFtwHalves(
  filter: Filter | undefined,
  now: Date
): FtwHalf[] | null {
  if (!filter || filter.type === "all") return null;
  if (filter.type !== "choice") return null;
  if (filter.operator !== "in" && filter.operator !== "notin") return null;
  const listed = [
    ...new Set(
      filter.values
        .map((v) => (v === "now" ? currentHalf(now) : v))
        .filter(isFtwHalf)
    ),
  ];
  // Nothing usable listed (`in.9`): the default, not an unfiltered list.
  if (!listed.length) return [currentHalf(now)];
  const kept: FtwHalf[] =
    filter.operator === "in"
      ? listed
      : (["1", "2"] as const).filter((h) => !listed.includes(h));
  return kept.length === 2 ? null : kept;
}

/**
 * Why a raw Tanggal value is refused with `invalid_range`, or null. The
 * grammar reads a reversed or over-long range as malformed and falls back to
 * the default; the API tells the caller instead.
 */
export function rangeProblem(raw: string | undefined): boolean {
  if (!raw?.startsWith("between.")) return false;
  const [from, to, ...rest] = raw.slice("between.".length).split(",");
  if (rest.length || !from || !to || !isIsoDate(from) || !isIsoDate(to))
    return false;
  return from > to || inclusiveDays(from, to) > FTW_MAX_RANGE_DAYS;
}
