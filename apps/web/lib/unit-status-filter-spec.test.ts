import { describe, expect, test } from "bun:test";

import {
  nextSort,
  parseFilters,
  parseSort,
  serializeFilters,
  UNIT_STATUS_FILTER_SPEC,
  UNIT_STATUS_RANK,
  UNIT_STATUS_SORT_SPEC,
  UNIT_STATUSES,
} from "@universe/contracts";

const parse = (query: Record<string, string>) =>
  parseFilters(UNIT_STATUS_FILTER_SPEC, (name) => query[name]);

describe("the Status Unit filter declaration", () => {
  test("Status is a choice: any of and none of", () => {
    expect(parse({ status: "in.breakdown,standby" }).status).toEqual({
      type: "choice",
      operator: "in",
      values: ["breakdown", "standby"],
    });
    expect(parse({ status: "notin.ready" }).status).toMatchObject({
      operator: "notin",
    });
  });

  test("a unit always reads as some status, so there is no empty", () => {
    expect(parse({ status: "empty" })).toEqual({});
    expect(parse({ status: "notempty" })).toEqual({});
  });

  test("Jenis, Kelas and Peran are choices a unit always has", () => {
    expect(
      parse({ type: "in.t1,t2", class: "notin.c1", role: "in.none" })
    ).toEqual({
      type: { type: "choice", operator: "in", values: ["t1", "t2"] },
      class: { type: "choice", operator: "notin", values: ["c1"] },
      role: { type: "choice", operator: "in", values: ["none"] },
    });
    for (const name of ["type", "class", "role"])
      expect(parse({ [name]: "empty" })).toEqual({});
  });

  test("Update terakhir is the only sortable column, newest first", () => {
    expect(parseSort(UNIT_STATUS_SORT_SPEC, "updated.asc")).toEqual({
      column: "updated",
      direction: "asc",
    });
    expect(parseSort(UNIT_STATUS_SORT_SPEC, "code.asc")).toBeNull();
    const first = nextSort(UNIT_STATUS_SORT_SPEC, null, "updated");
    expect(first).toEqual({ column: "updated", direction: "desc" });
    const second = nextSort(UNIT_STATUS_SORT_SPEC, first, "updated");
    expect(second).toEqual({ column: "updated", direction: "asc" });
    expect(nextSort(UNIT_STATUS_SORT_SPEC, second, "updated")).toBeNull();
  });

  test("nothing applies by default", () => {
    expect(parse({})).toEqual({});
    expect(serializeFilters(UNIT_STATUS_FILTER_SPEC, {})).toEqual([]);
  });
});

describe("the status rank", () => {
  test("worst first: breakdown, standby, ready", () => {
    expect(UNIT_STATUS_RANK).toEqual({ breakdown: 0, standby: 1, ready: 2 });
    expect([...UNIT_STATUSES]).toEqual(["breakdown", "standby", "ready"]);
  });
});
