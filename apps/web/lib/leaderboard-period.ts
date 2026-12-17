/**
 * Peringkat Operator's periods: a week, a month or a custom range, as dates.
 * Pure, so they test without a browser (`leaderboard-period.test.ts`).
 */

import { LEADERBOARD_MAX_DAYS } from "@universe/contracts";

const DAY_MS = 86_400_000;

export type Period = { from: string; to: string };

export type PeriodKind = "week" | "month" | "custom";

/* Calendar arithmetic on "YYYY-MM-DD" in UTC, so no clock change moves a day. */
const utc = (date: string) => new Date(`${date}T00:00:00Z`);
const day = (at: Date) => at.toISOString().slice(0, 10);

/** "YYYY-MM-DD" of a date by this machine's clock — the site's, at the site. */
export function isoDay(date: Date): string {
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${m}-${d}`;
}

/** The Monday-to-Sunday week `date` falls in. */
export function weekPeriod(date: string): Period {
  const at = utc(date);
  const sinceMonday = (at.getUTCDay() + 6) % 7;
  const monday = new Date(at.getTime() - sinceMonday * DAY_MS);
  return {
    from: day(monday),
    to: day(new Date(monday.getTime() + 6 * DAY_MS)),
  };
}

/** "YYYY-MM", first day to last. */
export function monthPeriod(month: string): Period {
  const [year, mon] = month.split("-").map(Number) as [number, number];
  return { from: `${month}-01`, to: day(new Date(Date.UTC(year, mon, 0))) };
}

/** Why a custom range would be refused, as the API would refuse it; null when
    it reads. */
export function customPeriodError(
  from: string,
  to: string
): "reversed" | "too-long" | null {
  const days = (utc(to).getTime() - utc(from).getTime()) / DAY_MS + 1;
  if (days < 1) return "reversed";
  if (days > LEADERBOARD_MAX_DAYS) return "too-long";
  return null;
}

/* The API's own bounds: a four-digit year Postgres has a date for. */
const isDate = (value: string) =>
  /^[1-9]\d{3}-\d{2}-\d{2}$/.test(value) &&
  value < "9999" &&
  !Number.isNaN(utc(value).getTime()) &&
  day(utc(value)) === value;

/** The period two address values name; null where the API would refuse it. */
export function readPeriod(
  from: string | undefined,
  to: string | undefined
): Period | null {
  if (!from || !to || !isDate(from) || !isDate(to)) return null;
  return customPeriodError(from, to) ? null : { from, to };
}

/** Which of the period kinds a range is: a Monday-to-Sunday week, a whole
    calendar month, or a custom range. */
export function periodKindOf(period: Period): PeriodKind {
  const week = weekPeriod(period.from);
  if (week.from === period.from && week.to === period.to) return "week";
  const month = monthPeriod(period.from.slice(0, 7));
  if (month.from === period.from && month.to === period.to) return "month";
  return "custom";
}

/** The period a kind opens on: this week, this month, or — for a custom
    range — whatever was showing, to be widened or narrowed from there. */
export function openPeriod(
  kind: PeriodKind,
  showing: Period,
  today: string = isoDay(new Date())
): Period {
  if (kind === "week") return weekPeriod(today);
  if (kind === "month") return monthPeriod(today.slice(0, 7));
  return showing;
}

/** What was last chosen in the picker, and the address's period then. */
export type PickedPeriod = { kind: PeriodKind; period: Period; at: Period };

/**
 * What the picker shows. The address holds dates only, so the kind is inferred
 * from them — except for what was just picked over that same address: a custom
 * range that happens to be a whole month stays a custom range, and a refused
 * one, which is never written, stays with its reason.
 */
export function pickerView(written: Period, picked: PickedPeriod | null) {
  const held =
    picked && picked.at.from === written.from && picked.at.to === written.to
      ? picked
      : null;
  const period = held?.period ?? written;
  return {
    kind: held?.kind ?? periodKindOf(written),
    period,
    error: customPeriodError(period.from, period.to),
  };
}
