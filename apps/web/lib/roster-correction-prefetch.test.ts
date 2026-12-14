import { describe, expect, test } from "bun:test";

import {
  rosterCorrectionCreatorsQueryOptions,
  rosterCorrectionsQueryOptions,
} from "@/lib/queries/roster-corrections";
import {
  rosterCorrectionListState as list,
  rosterCorrectionQuery,
} from "@/lib/roster-correction-url-state";

/* The route prefetches under the key the screen reads (ADR-0012). */
const keyOf = (query: string | Record<string, string>) =>
  rosterCorrectionsQueryOptions(
    rosterCorrectionQuery(
      list.parse(typeof query === "string" ? new URLSearchParams(query) : query)
    )
  ).queryKey;

describe("Koreksi Roster's query keys", () => {
  test("the server's and the browser's reading of a URL meet at one key", () => {
    expect(keyOf({ date: "today", status: "all", page: "2" })).toEqual(
      keyOf("date=today&status=all&page=2")
    );
  });

  test("a default spelled out is the bare list's key", () => {
    expect(keyOf("status=in.active&page=1&pageSize=10")).toEqual(keyOf(""));
    expect(keyOf("date=bogus&page=0&sort=bogus")).toEqual(keyOf(""));
  });

  test("another view is another key; Hari ini stays unresolved in it", () => {
    expect(keyOf("status=all")).not.toEqual(keyOf(""));
    expect(keyOf("q=a")).not.toEqual(keyOf(""));
    expect(keyOf("sort=date.asc")).not.toEqual(keyOf(""));
    expect([...keyOf("date=today")]).toEqual([
      "roster-corrections",
      "list",
      { date: "today", page: 1, pageSize: 10 },
    ]);
  });

  test("a withdrawal's invalidation by the root reaches the list and the creators", () => {
    const [root] = keyOf("");
    expect(rosterCorrectionCreatorsQueryOptions().queryKey[0]).toBe(root);
  });
});

describe("Koreksi Roster's choices", () => {
  test("the prefetch reads the selection list the screen reads", async () => {
    const { ROSTER_CORRECTION_CATALOGUES } =
      await import("@/lib/roster-correction-prefetch");
    const { masterOptionsKey } = await import("@/lib/queries/master");
    expect(ROSTER_CORRECTION_CATALOGUES.map(masterOptionsKey)).toEqual([
      ["master", "departemen", "options"],
    ]);
  });
});
