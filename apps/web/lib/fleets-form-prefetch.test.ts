import { QueryClient } from "@tanstack/react-query";
import { describe, expect, test } from "bun:test";

import type { ApiClient } from "@/lib/api";
import { prefetchFleetFormWith } from "@/lib/fleets-form-prefetch";
import {
  fleetOptionsQueryOptions,
  fleetQueryOptions,
  fleetsKey,
} from "@/lib/queries/fleets";
import { unitOptionsQueryOptions } from "@/lib/queries/units";

/*
 * The route prefetches under the keys the form reads (ADR-0012): a prefetch
 * under another key is silently unused and the form waits twice.
 */

const FLEETS = [{ id: "f1", leaderUnitId: "u1", unitIds: ["u2"] }];
const UNITS = [{ id: "u1", code: "EX-01" }];
const FLEET = { id: "f1", leaderCode: "EX-01", units: [] };

/** A server client that answers the reads the form needs, and counts them. */
const fakeClient = (calls: string[]) =>
  ({
    v1: {
      units: {
        options: {
          get: async () => (
            calls.push("unit-options"),
            { data: UNITS, error: null }
          ),
        },
      },
      fleets: Object.assign(
        (params: { id: string }) => ({
          get: async () => {
            calls.push(`fleet:${params.id}`);
            return params.id === FLEET.id
              ? { data: FLEET, error: null }
              : { data: null, error: { status: 404, value: {} } };
          },
        }),
        {
          options: {
            get: async () => (
              calls.push("fleet-options"),
              { data: FLEETS, error: null }
            ),
          },
        }
      ),
    },
  }) as unknown as ApiClient;

const run = async (id?: string) => {
  const queryClient = new QueryClient();
  const calls: string[] = [];
  await prefetchFleetFormWith(queryClient, fakeClient(calls), id);
  return { queryClient, calls };
};

const cached = (queryClient: QueryClient, key: readonly unknown[]): unknown =>
  queryClient.getQueryData(key);

describe("the fleet form's prefetch", () => {
  test("adding reads the unit options and the formations", async () => {
    const { queryClient, calls } = await run();
    expect(cached(queryClient, unitOptionsQueryOptions().queryKey)).toEqual(
      UNITS
    );
    expect(cached(queryClient, fleetOptionsQueryOptions().queryKey)).toEqual(
      FLEETS
    );
    expect(calls.sort()).toEqual(["fleet-options", "unit-options"]);
  });

  test("editing reads the formation too", async () => {
    const { queryClient, calls } = await run("f1");
    expect(cached(queryClient, fleetQueryOptions("f1").queryKey)).toEqual(
      FLEET
    );
    expect(calls.sort()).toEqual(["fleet-options", "fleet:f1", "unit-options"]);
  });

  test("a disbanded formation leaves its 404 for the route to read", async () => {
    const { queryClient } = await run("gone");
    const state = queryClient.getQueryState(fleetQueryOptions("gone").queryKey);
    expect(state?.data).toBeUndefined();
    expect(state?.error).toMatchObject({ status: 404 });
  });

  test("the formation sits under the fleets key, so a write refreshes it", () => {
    expect(fleetQueryOptions("f1").queryKey[0]).toBe(fleetsKey[0]);
  });
});
