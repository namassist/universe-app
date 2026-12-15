import { QueryClient } from "@tanstack/react-query";
import { describe, expect, test } from "bun:test";

import type { ApiClient } from "@/lib/api";
import {
  deviceQueryOptions,
  fleetUnitOptionsQueryOptions,
  nextWallIdQueryOptions,
} from "@/lib/queries/devices";
import { fleetOptionsQueryOptions } from "@/lib/queries/fleets";
import { prefetchWallFormWith } from "@/lib/wall-form-prefetch";

/*
 * The route prefetches under the keys the form reads (ADR-0012): a prefetch
 * under another key is silently unused and the form waits twice. The form
 * reads the wall, the next ID, the formations and the unit options through
 * these query options; the prefetch must fill exactly those keys, and only
 * the reads the page needs.
 */

const FLEETS = [{ id: "f1", leaderCode: "EX-1", unitIds: ["u1"] }];
const UNITS = [{ id: "u1", code: "DT-01" }];
const WALL = { id: "DSP-F01", kind: "fleet", name: "Fleet EX-1", runTexts: [] };

/** A server client that answers the reads the form needs, and counts them. */
const fakeClient = (calls: string[]) =>
  ({
    v1: {
      fleets: {
        options: {
          get: async () => (
            calls.push("fleet-options"),
            { data: FLEETS, error: null }
          ),
        },
      },
      devices: Object.assign(
        (params: { id: string }) => ({
          get: async () => {
            calls.push(`device:${params.id}`);
            return params.id === WALL.id
              ? { data: WALL, error: null }
              : { data: null, error: { status: 404, value: {} } };
          },
        }),
        {
          "next-id": {
            get: async ({ query }: { query: { kind: string } }) => (
              calls.push(`next-id:${query.kind}`),
              { data: { id: "DSP-F02" }, error: null }
            ),
          },
          "fleet-units": {
            get: async () => (
              calls.push("fleet-units"),
              { data: UNITS, error: null }
            ),
          },
        }
      ),
    },
  }) as unknown as ApiClient;

const run = async (kind: "att" | "fleet", id?: string) => {
  const queryClient = new QueryClient();
  const calls: string[] = [];
  await prefetchWallFormWith(queryClient, fakeClient(calls), kind, id);
  return { queryClient, calls };
};

const cached = (queryClient: QueryClient, key: readonly unknown[]): unknown =>
  queryClient.getQueryData(key);

describe("the add page's prefetch", () => {
  test("a fleet wall reads the next ID, the formations and the unit options", async () => {
    const { queryClient, calls } = await run("fleet");
    expect(
      cached(queryClient, nextWallIdQueryOptions("fleet").queryKey)
    ).toEqual({ id: "DSP-F02" });
    expect(cached(queryClient, fleetOptionsQueryOptions().queryKey)).toEqual(
      FLEETS
    );
    expect(
      cached(queryClient, fleetUnitOptionsQueryOptions().queryKey)
    ).toEqual(UNITS);
    expect(calls.sort()).toEqual([
      "fleet-options",
      "fleet-units",
      "next-id:fleet",
    ]);
  });

  test("an attendance wall reads only the next ID: it has nothing to pick", async () => {
    const { queryClient, calls } = await run("att");
    expect(cached(queryClient, nextWallIdQueryOptions("att").queryKey)).toEqual(
      {
        id: "DSP-F02",
      }
    );
    expect(calls).toEqual(["next-id:att"]);
  });
});

describe("the edit page's prefetch", () => {
  test("a fleet wall reads the wall with its running texts and the pickers, not the next ID", async () => {
    const { queryClient, calls } = await run("fleet", "DSP-F01");
    expect(cached(queryClient, deviceQueryOptions("DSP-F01").queryKey)).toEqual(
      WALL
    );
    expect(calls.sort()).toEqual([
      "device:DSP-F01",
      "fleet-options",
      "fleet-units",
    ]);
  });

  test("an attendance wall reads only the wall", async () => {
    const { calls } = await run("att", "DSP-F01");
    expect(calls).toEqual(["device:DSP-F01"]);
  });

  test("another wall is another key; an unknown one leaves nothing cached", async () => {
    expect(deviceQueryOptions("DSP-F01").queryKey).not.toEqual(
      deviceQueryOptions("DSP-F02").queryKey
    );
    const { queryClient } = await run("fleet", "NOPE");
    expect(
      cached(queryClient, deviceQueryOptions("NOPE").queryKey)
    ).toBeUndefined();
  });

  test("the next ID is never cached beside the wall", () => {
    expect(nextWallIdQueryOptions("fleet").queryKey).not.toEqual(
      deviceQueryOptions("DSP-F01").queryKey
    );
  });
});
