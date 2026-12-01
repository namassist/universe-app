/**
 * The site's calendar day, read from the machine's clock — which is on site
 * time (WITA, UTC+8). `toISOString()` reads the UTC day instead, and between
 * midnight and eight in the morning that is yesterday.
 */

import { afterEach, describe, expect, test } from "bun:test";

import { siteDay } from "./site-clock";

const before = process.env.TZ;
afterEach(() => {
  process.env.TZ = before ?? "Etc/UTC";
});

describe("siteDay", () => {
  test("is the site's day just after its midnight, not the UTC one", () => {
    process.env.TZ = "Asia/Makassar";
    /* 00:30 WITA on 2 December is still 1 December in UTC. */
    const at = new Date("2026-12-01T16:30:00Z");

    expect(at.toISOString().slice(0, 10)).toBe("2026-12-01");
    expect(siteDay(at)).toBe("2026-12-02");
  });

  test("pads the month and the day", () => {
    process.env.TZ = "Asia/Makassar";
    expect(siteDay(new Date("2026-03-04T02:00:00Z"))).toBe("2026-03-04");
  });
});
