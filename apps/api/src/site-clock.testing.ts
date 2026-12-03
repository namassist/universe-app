/**
 * Runs a test at half past midnight on the site's clock.
 *
 * `bun test` runs in UTC, where the local day and the UTC day never differ, so
 * a route that takes "today" from `toISOString()` looks right in every test.
 * The site runs at Makassar (UTC+8, the deploy's `TZ`), where the first eight
 * hours of every morning are still yesterday in UTC. This puts the process
 * there for the length of `run`, at the moment the two days disagree.
 *
 * For tests only.
 */

import { setSystemTime } from "bun:test";

export const SITE_TZ = "Asia/Makassar";

export async function atSiteMidnight<T>(
  run: (now: Date) => Promise<T>
): Promise<T> {
  const before = process.env.TZ;
  process.env.TZ = SITE_TZ;
  try {
    const now = new Date();
    now.setHours(0, 30, 0, 0);
    setSystemTime(now);
    return await run(now);
  } finally {
    setSystemTime();
    /* Bun keeps the last zone set; deleting the variable does not undo it. */
    process.env.TZ = before ?? "Etc/UTC";
  }
}
