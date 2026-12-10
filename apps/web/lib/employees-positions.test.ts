import { describe, expect, test } from "bun:test";

import type { Filters } from "@universe/contracts";

import {
  positionOptions,
  reconcilePositions,
  type PositionOption,
} from "@/lib/employees-positions";

const positions: PositionOption[] = [
  { id: "p1", name: "Operator", departmentId: "d1" },
  { id: "p2", name: "Mekanik", departmentId: "d1" },
  { id: "p3", name: "Driver", departmentId: "d2" },
  { id: "p4", name: "Admin", departmentId: "d3" },
];
const ids = (list: PositionOption[]) => list.map((p) => p.id);
const dept = (operator: "in" | "notin", values: string[]): Filters => ({
  department: { type: "choice", operator, values },
});
const pos = (values: string[]) =>
  ({ position: { type: "choice", operator: "in", values } }) as Filters;

describe("positionOptions", () => {
  test("offers every position with no department filter", () => {
    expect(ids(positionOptions(positions, {}))).toEqual([
      "p1",
      "p2",
      "p3",
      "p4",
    ]);
  });

  test("narrows to the chosen departments under in", () => {
    expect(ids(positionOptions(positions, dept("in", ["d1", "d3"])))).toEqual([
      "p1",
      "p2",
      "p4",
    ]);
  });

  test("does not narrow under notin", () => {
    expect(positionOptions(positions, dept("notin", ["d1"]))).toHaveLength(4);
  });

  test("a department-scoped caller gets their department only", () => {
    expect(ids(positionOptions(positions, {}, "d2"))).toEqual(["p3"]);
    // Narrowing and scope both hold.
    expect(positionOptions(positions, dept("in", ["d1"]), "d2")).toEqual([]);
  });

  test("a scoped caller whose department is unknown is offered nothing", () => {
    expect(positionOptions(positions, {}, null)).toEqual([]);
  });
});

describe("reconcilePositions", () => {
  test("drops picked positions outside the chosen departments", () => {
    const next = reconcilePositions(
      { ...dept("in", ["d1"]), ...pos(["p1", "p3"]) },
      positions
    );
    expect(next.position).toEqual({
      type: "choice",
      operator: "in",
      values: ["p1"],
    });
  });

  test("removes the Jabatan filter when none remain", () => {
    const next = reconcilePositions(
      { ...dept("in", ["d1"]), ...pos(["p3", "p4"]) },
      positions
    );
    expect(next.position).toBeUndefined();
    expect(next.department).toBeDefined();
  });

  test("keeps everything under notin or without a department filter", () => {
    const under = { ...dept("notin", ["d1"]), ...pos(["p1", "p3"]) };
    expect(reconcilePositions(under, positions)).toBe(under);
    const bare = pos(["p1", "p3"]);
    expect(reconcilePositions(bare, positions)).toBe(bare);
  });

  test("changing in to notin keeps what was picked", () => {
    const state = { ...dept("notin", ["d2"]), ...pos(["p1"]) };
    expect(reconcilePositions(state, positions)).toBe(state);
  });

  test("leaves the filters alone while the catalogue is not loaded", () => {
    const state = { ...dept("in", ["d1"]), ...pos(["p3"]) };
    expect(reconcilePositions(state, [])).toBe(state);
  });
});
