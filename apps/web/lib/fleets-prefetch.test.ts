import { describe, expect, test } from "bun:test";

import { fleetsListState, fleetsQuery } from "@/lib/fleets-url-state";
import { fleetsKey, fleetsQueryOptions } from "@/lib/queries/fleets";

/* The route prefetches under the key the screen reads (ADR-0012). */
const keyOf = (query: string | Record<string, string>) =>
  fleetsQueryOptions(
    fleetsQuery(
      fleetsListState.parse(
        typeof query === "string" ? new URLSearchParams(query) : query
      )
    )
  ).queryKey;

describe("Setting Fleet's query keys", () => {
  test("the server's and the browser's reading of a URL meet at one key", () => {
    expect(keyOf({ q: "DT4027", status: "in.active", page: "2" })).toEqual(
      keyOf("q=DT4027&status=in.active&page=2")
    );
  });

  test("Angkutan is part of the key on both sides", () => {
    expect(keyOf({ transport: "notin.b1,b2" })).toEqual(
      keyOf("transport=notin.b1%2Cb2")
    );
    expect(keyOf("transport=empty")).not.toEqual(keyOf(""));
    expect([...keyOf("transport=empty")].at(-1)).toEqual({
      transport: "empty",
      page: 1,
      pageSize: 10,
    });
  });

  test("a default spelled out is the bare list's key", () => {
    expect(keyOf("page=1&pageSize=10")).toEqual(keyOf(""));
    expect(keyOf("status=bogus&page=0")).toEqual(keyOf(""));
  });

  test("another view is another key, under the prefix a write invalidates", () => {
    expect(keyOf("q=a")).not.toEqual(keyOf(""));
    expect(keyOf("status=in.active")).not.toEqual(keyOf(""));
    expect([...keyOf("")]).toEqual([
      ...fleetsKey,
      "list",
      { page: 1, pageSize: 10 },
    ]);
  });
});
