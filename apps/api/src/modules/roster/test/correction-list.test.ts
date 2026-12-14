/**
 * What a correction-list request means before it is a query: Hari ini on the
 * site's clock and Status's default. Pure; the HTTP seam is in
 * corrections.test.ts.
 */

import { describe, expect, test } from "bun:test";

import {
  correctionDays,
  correctionFilterOf,
  correctionStatuses,
} from "../correction-list";

/** A local time: the site's clock is the server's. */
const at = (iso: string) => new Date(iso);

describe("Tanggal", () => {
  test("Hari ini is the site's day at the moment of the request", () => {
    const late = correctionFilterOf(
      { date: "today" },
      at("2026-12-14T23:59:00")
    );
    expect(correctionDays(late.filters.date, late.today)).toEqual({
      from: "2026-12-14",
      to: "2026-12-14",
    });
    const next = correctionFilterOf(
      { date: "today" },
      at("2026-12-15T00:01:00")
    );
    expect(correctionDays(next.filters.date, next.today)).toEqual({
      from: "2026-12-15",
      to: "2026-12-15",
    });
  });

  test("a day and a range are read as given; no Tanggal does not narrow", () => {
    const now = at("2026-12-14T10:00:00");
    const read = (date?: string) => {
      const f = correctionFilterOf({ date }, now);
      return correctionDays(f.filters.date, f.today);
    };
    expect(read("on.2026-12-20")).toEqual({
      from: "2026-12-20",
      to: "2026-12-20",
    });
    expect(read("between.2026-12-10,2026-12-20")).toEqual({
      from: "2026-12-10",
      to: "2026-12-20",
    });
    expect(read(undefined)).toBeNull();
    expect(read("yesterday")).toBeNull();
    expect(read("garbage")).toBeNull();
  });
});

describe("Status", () => {
  const read = (status?: string) =>
    correctionStatuses(
      correctionFilterOf({ status }, new Date()).filters.status
    );

  test("is Aktif unless the reader chose otherwise", () => {
    expect(read(undefined)).toEqual(["active"]);
    expect(read("in.nonsense")).toEqual(["active"]);
    expect(read("in.withdrawn")).toEqual(["withdrawn"]);
    expect(read("notin.active")).toEqual(["withdrawn"]);
    expect(read("notin.withdrawn")).toEqual(["active"]);
  });

  test("Semua keeps both, as `all` or as both listed", () => {
    expect(read("all")).toBeNull();
    expect(read("in.active,withdrawn")).toBeNull();
    expect(read("notin.nonsense")).toEqual(["active"]);
  });
});
