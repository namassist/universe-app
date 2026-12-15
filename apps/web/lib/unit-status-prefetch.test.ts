import { QueryClient } from "@tanstack/react-query";
import { describe, expect, test } from "bun:test";

import type { ApiClient } from "@/lib/api";
import {
  unitStatusHistoryKey,
  unitStatusHistoryQueryOptions,
  unitStatusKey,
  unitStatusListQueryOptions,
  unitStatusUnitKey,
  unitStatusUnitQueryOptions,
} from "@/lib/queries/unit-status";
import { prefetchUnitStatusWith } from "@/lib/unit-status-prefetch";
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

  test("a status change's one root covers the list, the units and every history", () => {
    expect(keyOf("")[0]).toBe(unitStatusKey[0]);
    expect(unitStatusUnitKey("DT01")[0]).toBe(unitStatusKey[0]);
    expect(unitStatusHistoryKey("DT01")[0]).toBe(unitStatusKey[0]);
  });

  test("a drawer is no other view of the list", () => {
    expect(keyOf("unit=DT01")).toEqual(keyOf(""));
  });
});

const ROW = { id: "u1", code: "DT01" };
const HISTORY = [{ id: "h1" }];

/** A server client that knows one unit, and notes what it was asked. */
const fakeClient = (calls: string[]) =>
  ({
    v1: {
      master: ({ kind }: { kind: string }) => ({
        options: {
          get: async () => (
            calls.push(`options:${kind}`),
            { data: [], error: null }
          ),
        },
      }),
      "unit-status": Object.assign(
        ({ code }: { code: string }) => {
          const answer = (read: string, data: unknown) => async () => {
            calls.push(`${read}:${code}`);
            return code === ROW.code
              ? { data, error: null }
              : { data: null, error: { status: 404, value: {} } };
          };
          return {
            get: answer("unit", ROW),
            history: { get: answer("history", HISTORY) },
          };
        },
        {
          list: {
            get: async () => (
              calls.push("list"),
              { data: { rows: [] }, error: null }
            ),
          },
        }
      ),
    },
  }) as unknown as ApiClient;

const prefetch = async (query: string) => {
  const queryClient = new QueryClient({
    // As the app's: a failure is retried unless the read says otherwise.
    defaultOptions: { queries: { retry: 2, retryDelay: 0 } },
  });
  const calls: string[] = [];
  const state = unitStatusListState.parse(new URLSearchParams(query));
  await prefetchUnitStatusWith(queryClient, fakeClient(calls), state);
  const cached = (key: readonly unknown[]): unknown =>
    queryClient.getQueryData(key);
  return { cached, calls: calls.sort() };
};

/* The pills' choices, read with every view. */
const CHOICES = ["options:jenis-unit", "options:kelas-unit"];

describe("Status Unit's prefetch", () => {
  test("a URL without a unit reads the list and the pills' choices", async () => {
    expect((await prefetch("")).calls).toEqual(["list", ...CHOICES]);
  });

  test("a URL naming a unit fills the keys the drawer reads", async () => {
    const { cached, calls } = await prefetch("unit=DT01&page=2");
    expect(calls).toEqual(["history:DT01", "list", ...CHOICES, "unit:DT01"]);
    expect(cached(unitStatusUnitQueryOptions("DT01").queryKey)).toEqual(ROW);
    expect(cached(unitStatusHistoryQueryOptions("DT01").queryKey)).toEqual(
      HISTORY
    );
  });

  test("an unknown unit is asked for once and leaves nothing cached", async () => {
    const { cached, calls } = await prefetch("unit=NOPE");
    expect(calls).toEqual(["history:NOPE", "list", ...CHOICES, "unit:NOPE"]);
    expect(cached(unitStatusUnitKey("NOPE"))).toBeUndefined();
  });

  test("a code is sent as one path segment", async () => {
    const { calls } = await prefetch(`unit=${encodeURIComponent("A/B#1")}`);
    expect(calls).toContain(`unit:${encodeURIComponent("A/B#1")}`);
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
