import { describe, expect, test } from "bun:test";

import { clockOf, latestPlacements, placedAtOf } from "../board-card-facts";

const at = (iso: string) => new Date(iso);

describe("when a hand placement was made", () => {
  const rows = [
    { unitId: "u1", employeeId: "e1", placedAt: at("2026-11-30T05:41:00Z") },
    // Undone and redone: the later one is the placement that stands.
    { unitId: "u1", employeeId: "e1", placedAt: at("2026-11-30T05:52:00Z") },
    { unitId: "u1", employeeId: "e2", placedAt: at("2026-11-30T05:30:00Z") },
    // A cleared slot is a placement decision, but names nobody.
    { unitId: "u2", employeeId: null, placedAt: at("2026-11-30T05:35:00Z") },
  ];

  test("the latest placement of this person on this unit stands, in any order", () => {
    const latest = latestPlacements([...rows].reverse());
    expect(latest.get("u1|e1")).toBe("2026-11-30T05:52:00.000Z");
    expect(latest.get("u1|e2")).toBe("2026-11-30T05:30:00.000Z");
    expect(latest.size).toBe(2);
  });

  test("only a manual seat has one", () => {
    const latest = latestPlacements(rows);
    const slot = { unitId: "u1", employeeId: "e1" };
    expect(placedAtOf({ ...slot, source: "manual" }, latest)).toBe(
      "2026-11-30T05:52:00.000Z"
    );
    expect(placedAtOf({ ...slot, source: "plan" }, latest)).toBeNull();
    expect(placedAtOf({ ...slot, source: "spare" }, latest)).toBeNull();
    expect(placedAtOf({ ...slot, source: null }, latest)).toBeNull();
  });

  test("a manual seat with no recorded placement, or nobody in it, reads null", () => {
    const latest = latestPlacements(rows);
    expect(
      placedAtOf({ unitId: "u9", employeeId: "e1", source: "manual" }, latest)
    ).toBeNull();
    expect(
      placedAtOf({ unitId: "u1", employeeId: null, source: "manual" }, latest)
    ).toBeNull();
  });
});

describe("a reading's clock", () => {
  test("cuts HH:MM:SS to HH:MM, and leaves a missing time missing", () => {
    expect(clockOf("05:15:42")).toBe("05:15");
    expect(clockOf(null)).toBeNull();
  });
});
