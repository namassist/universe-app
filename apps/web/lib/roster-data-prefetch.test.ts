import { describe, expect, test } from "bun:test";

import { masterOptionsKey } from "@/lib/queries/master";
import { rosterDocumentsQueryOptions } from "@/lib/queries/roster";
import { ROSTER_DATA_CATALOGUES } from "@/lib/roster-data-prefetch";
import {
  rosterDataListState,
  rosterDataQuery,
} from "@/lib/roster-data-url-state";

/* The route prefetches under the key the screen reads (ADR-0012). */
const keyOf = (query: string | Record<string, string>) =>
  rosterDocumentsQueryOptions(
    rosterDataQuery(
      rosterDataListState.parse(
        typeof query === "string" ? new URLSearchParams(query) : query
      )
    )
  ).queryKey;

describe("Roster Data's query keys", () => {
  test("the server's and the browser's reading of a URL meet at one key", () => {
    expect(keyOf({ period: "in.2026-12", status: "all", page: "2" })).toEqual(
      keyOf("period=in.2026-12&status=all&page=2")
    );
  });

  test("a default spelled out is the bare list's key", () => {
    expect(keyOf("status=in.aktif&page=1&pageSize=10")).toEqual(keyOf(""));
    expect(keyOf("status=bogus&page=0&q=x")).toEqual(keyOf(""));
  });

  test("another view is another key", () => {
    expect(keyOf("status=all")).not.toEqual(keyOf(""));
    expect(keyOf("department=in.a")).not.toEqual(keyOf(""));
    expect([...keyOf("status=in.arsip")]).toEqual([
      "roster-documents",
      "list",
      { status: "in.arsip", page: 1, pageSize: 10 },
    ]);
  });
});

describe("Roster Data's catalogue choices", () => {
  test("the prefetch reads the Departemen selection list the screen reads", () => {
    expect(ROSTER_DATA_CATALOGUES.map(masterOptionsKey)).toEqual([
      ["master", "departemen", "options"],
    ]);
  });
});
