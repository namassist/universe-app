import { describe, expect, test } from "bun:test";

import { ftwListState, ftwQuery } from "@/lib/ftw-url-state";
import { ftwQueryOptions } from "@/lib/queries/readiness";

/* The route prefetches under the key the screen reads (ADR-0012). */
const keyOf = (query: string | Record<string, string>) =>
  ftwQueryOptions(
    ftwQuery(
      ftwListState.parse(
        typeof query === "string" ? new URLSearchParams(query) : query
      )
    )
  ).queryKey;

describe("Monitoring FTW's query keys", () => {
  test("the server's and the browser's reading of a URL meet at one key", () => {
    expect(keyOf({ date: "last.7", shift: "all", page: "2" })).toEqual(
      keyOf("date=last.7&shift=all&page=2")
    );
  });

  test("a default spelled out is the bare list's key", () => {
    expect(keyOf("date=today&shift=in.now&page=1&pageSize=10")).toEqual(
      keyOf("")
    );
    expect(keyOf("date=bogus&page=0")).toEqual(keyOf(""));
  });

  test("another view is another key; relative values stay unresolved in it", () => {
    expect(keyOf("shift=all")).not.toEqual(keyOf(""));
    expect(keyOf("q=a")).not.toEqual(keyOf(""));
    expect(keyOf("sort=sleep.asc")).not.toEqual(keyOf(""));
    expect(keyOf("sort=bogus")).toEqual(keyOf(""));
    expect([...keyOf("date=yesterday")]).toEqual([
      "fit-to-work",
      "list",
      { date: "yesterday", page: 1, pageSize: 10 },
    ]);
  });
});

describe("Monitoring FTW's catalogue choices", () => {
  test("the prefetch reads the selection lists the screen reads", async () => {
    const { FTW_CATALOGUES } = await import("@/lib/ftw-prefetch");
    const { masterOptionsKey } = await import("@/lib/queries/master");
    expect(FTW_CATALOGUES.map(masterOptionsKey)).toEqual([
      ["master", "departemen", "options"],
      ["master", "jabatan", "options"],
      ["master", "mess", "options"],
    ]);
  });
});
