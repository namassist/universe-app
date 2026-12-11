/**
 * How long a catalogue read may be reused. The selection lists are slow-moving
 * and read by several screens, so they are kept for ten minutes; the
 * management screens' list read stays on the global default so an admin
 * editing a catalogue sees it as it is. The two are separate cache entries
 * under one kind, so invalidating the kind refreshes both.
 */

import { QueryClient } from "@tanstack/react-query";
import { describe, expect, test } from "bun:test";

import { masterListQueryOptions, masterOptionsQueryOptions } from "./master";

const QUERY = { page: 1, pageSize: 10 };

describe("catalogue query options", () => {
  test("the selection list is fresh for ten minutes", () => {
    expect(masterOptionsQueryOptions("jabatan").staleTime).toBe(600_000);
  });

  test("the list read keeps the global default", () => {
    expect(masterListQueryOptions("jabatan", QUERY).staleTime).toBeUndefined();
    const client = new QueryClient({
      defaultOptions: { queries: { staleTime: 30_000 } },
    });
    expect(
      client.defaultQueryOptions(masterListQueryOptions("jabatan", QUERY))
        .staleTime
    ).toBe(30_000);
  });

  test("two pages of one kind are separate entries", () => {
    const first = masterListQueryOptions("jabatan", QUERY).queryKey;
    const second = masterListQueryOptions("jabatan", {
      ...QUERY,
      page: 2,
    }).queryKey;
    expect(first).not.toEqual(second);
  });

  test("the two reads are separate cache entries of one kind", () => {
    const list = masterListQueryOptions("jabatan", QUERY).queryKey;
    const options = masterOptionsQueryOptions("jabatan").queryKey;
    expect(list).not.toEqual(options);
    expect([list[0], list[1]]).toEqual([options[0], options[1]]);
  });
});
