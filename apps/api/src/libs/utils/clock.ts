/**
 * The site's calendar date for `now`, as `YYYY-MM-DD`: the process runs on the
 * site's clock, so its local date is the site's. Every "today" the API reads
 * (the muster's morning, a date filter's `expired` or `last.7`) is this one,
 * never the host's UTC date.
 */
export function localDate(now: Date): string {
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}
