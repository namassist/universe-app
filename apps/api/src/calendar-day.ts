/**
 * Whether a string is a day the calendar has, written `YYYY-MM-DD`.
 *
 * TypeBox's `format: "date"`, as Elysia registers it, is lax: it takes
 * `02/03/2026`, and `2026-02-30`, which `Date` rolls over to 2 March. Such a
 * string passed a range check and reached Postgres, which refused it with a
 * 500. Pure, so `calendar-day.test.ts` covers it.
 */

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

export function isCalendarDay(value: string): boolean {
  if (!ISO_DAY.test(value)) return false;
  const day = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(day.getTime()) && day.toISOString().startsWith(value);
}
