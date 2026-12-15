import { describe, expect, test } from "bun:test";

import {
  parseFilters,
  serializeFilters,
  UNIT_STATUS_FILTER_SPEC,
  UNIT_STATUS_RANK,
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
