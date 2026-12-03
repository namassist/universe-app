import { describe, expect, test } from "bun:test";

import { positionOptions } from "./position-choices";

describe("positionOptions", () => {
  test("names a position's department only when another shares its name", () => {
    expect(
      positionOptions([
        { id: "p1", name: "Dozer Operator", department: "Mining" },
        { id: "p2", name: "HD Operator", department: "Hauling" },
        { id: "p3", name: "HD Operator", department: "Mining" },
      ])
    ).toEqual([
      { value: "p1", label: "Dozer Operator" },
      { value: "p2", label: "HD Operator · Hauling" },
      { value: "p3", label: "HD Operator · Mining" },
    ]);
  });
});
