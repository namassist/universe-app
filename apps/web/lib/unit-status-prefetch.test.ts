import { describe, expect, test } from "bun:test";

import {
  unitStatusHistoryKey,
  unitStatusKey,
  unitStatusListQueryOptions,
} from "@/lib/queries/unit-status";
import {
  unitStatusListState,
  unitStatusQuery,
} from "@/lib/unit-status-url-state";

/* The route prefetches under the key the screen reads (ADR-0012). */
const keyOf = (query: string | Record<string, string>) =>
  unitStatusListQueryOptions(
    unitStatusQuery(
      unitStatusListState.parse(
        typeof query === "string" ? new URLSearchParams(query) : query
      )
    )
  ).queryKey;

describe("Status Unit's query keys", () => {
  test("the server's and the browser's reading of a URL meet at one key", () => {
    expect(
      keyOf({
        q: "dt",
        status: "in.breakdown",
        type: "in.t1",
        role: "in.none",
        sort: "updated.asc",
        page: "2",
        pageSize: "25",
      })
    ).toEqual(
      keyOf(
        "q=dt&status=in.breakdown&type=in.t1&role=in.none&sort=updated.asc&page=2&pageSize=25"
      )
    );
  });

  test("a default spelled out is the bare list's key", () => {
    expect(keyOf("page=1&pageSize=10")).toEqual(keyOf(""));
    expect(keyOf("status=bogus&page=0&sort=nope")).toEqual(keyOf(""));
  });

  test("another view is another key", () => {
    expect(keyOf("status=in.breakdown")).not.toEqual(keyOf(""));
    expect(keyOf("q=a")).not.toEqual(keyOf(""));
    expect(keyOf("class=in.c1")).not.toEqual(keyOf(""));
    expect(keyOf("sort=updated.desc")).not.toEqual(keyOf(""));
    expect([...keyOf("page=2")]).toEqual([
      "unit-status",
      "list",
      { page: 2, pageSize: 10 },
    ]);
  });

  test("a status change's one root covers the list and every history", () => {
    expect(keyOf("")[0]).toBe(unitStatusKey[0]);
    expect(unitStatusHistoryKey("DT01")[0]).toBe(unitStatusKey[0]);
  });
});

describe("Status Unit's first-paint choices", () => {
  test("the prefetch reads the catalogues the Jenis and Kelas pills read", async () => {
    const { UNIT_STATUS_CATALOGUES } =
      await import("@/lib/unit-status-prefetch");
    const { masterOptionsKey } = await import("@/lib/queries/master");
    expect(UNIT_STATUS_CATALOGUES.map(masterOptionsKey)).toEqual([
      ["master", "jenis-unit", "options"],
      ["master", "kelas-unit", "options"],
    ]);
  });
});
