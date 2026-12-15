import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import { siteClock, siteDate } from "./site-clock";

// Both read the machine's timezone, so pin it to the site's for the run.
const was = process.env.TZ;
beforeAll(() => {
  process.env.TZ = "Asia/Makassar";
});
afterAll(() => {
  if (was === undefined) delete process.env.TZ;
  else process.env.TZ = was;
});

describe("siteClock", () => {
  test("reads an instant as the clock at site", () => {
    expect(siteClock("2026-12-15T12:03:00.000Z")).toBe("20:03");
  });

  test("a missing or unreadable instant is a dash", () => {
    expect(siteClock(null)).toBe("—");
    expect(siteClock("not a date")).toBe("—");
  });
});

describe("siteDate", () => {
  test("a change before 08:00 at site is on the site's day, not the UTC day before", () => {
    // 01:30 on the 16th at site is still the 15th in UTC.
    expect(siteDate("2026-12-15T17:30:00.000Z")).toBe("2026-12-16");
  });

  test("a change later in the day keeps the same date", () => {
    expect(siteDate("2026-12-15T04:00:00.000Z")).toBe("2026-12-15");
  });

  test("the year turns at site midnight", () => {
    expect(siteDate("2026-12-31T16:00:00.000Z")).toBe("2027-01-01");
  });

  test("a missing or unreadable instant is a dash", () => {
    expect(siteDate(undefined)).toBe("—");
    expect(siteDate("not a date")).toBe("—");
  });
});
