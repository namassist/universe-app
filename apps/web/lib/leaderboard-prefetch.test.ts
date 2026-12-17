import { describe, expect, test } from "bun:test";

import {
  leaderboardListState,
  leaderboardQuery,
} from "@/lib/leaderboard-url-state";
import { leaderboardQueryOptions } from "@/lib/queries/leaderboard";

/* The route prefetches under the key the screen reads (ADR-0012). */
const keyOf = (query: string | Record<string, string>) => [
  ...leaderboardQueryOptions(
    leaderboardQuery(
      leaderboardListState.parse(
        typeof query === "string" ? new URLSearchParams(query) : query,
        "2026-12-17"
      )
    )
  ).queryKey,
];

describe("the leaderboard's query key", () => {
  test("the server's and the browser's reading of a URL meet at one key", () => {
    expect(
      keyOf({ from: "2026-11-01", to: "2026-11-30", page: "2", q: "ali" })
    ).toEqual(keyOf("from=2026-11-01&to=2026-11-30&q=ali&page=2"));
  });

  test("the requested page is what is asked for", () => {
    expect(keyOf("from=2026-11-01&to=2026-11-30&page=3&pageSize=5")).toEqual([
      "leaderboard",
      "list",
      { from: "2026-11-01", to: "2026-11-30", page: 3, pageSize: 5 },
    ]);
  });
});
