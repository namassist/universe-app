/**
 * Peringkat Operator's filter declaration (ADR-0013), as the browser, the
 * prefetch and the API all read it.
 *
 *   cd apps/web && bun test lib/leaderboard-filter-spec.test.ts
 */

import { describe, expect, test } from "bun:test";

import {
  LEADERBOARD_FILTER_SPEC,
  parseFilters,
  serializeFilters,
} from "@universe/contracts";

const parse = (query: Record<string, string>) =>
  parseFilters(LEADERBOARD_FILTER_SPEC, (name) => query[name]);

describe("the Peringkat Operator filter declaration", () => {
  test("Departemen is the one field, and nothing is applied by default", () => {
    expect(Object.keys(LEADERBOARD_FILTER_SPEC)).toEqual(["department"]);
    expect(parse({})).toEqual({});
  });

  test("any of and none of take several ids", () => {
    expect(parse({ department: "in.a,b" }).department).toEqual({
      type: "choice",
      operator: "in",
      values: ["a", "b"],
    });
    expect(parse({ department: "notin.a,b" }).department).toEqual({
      type: "choice",
      operator: "notin",
      values: ["a", "b"],
    });
    expect(
      serializeFilters(
        LEADERBOARD_FILTER_SPEC,
        parse({ department: "notin.a,b" })
      )
    ).toEqual([["department", "notin.a,b"]]);
  });

  test("a bare id, as an old link carries it, is malformed", () => {
    expect(
      parse({ department: "99999999-2222-4333-8444-555555555555" })
    ).toEqual({});
  });

  test("a department is never empty on the ledger's leaderboard", () => {
    expect(parse({ department: "empty" })).toEqual({});
    expect(parse({ department: "all" })).toEqual({});
  });
});
