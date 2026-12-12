import { describe, expect, test } from "bun:test";

import {
  roleListKey,
  roleMatrixQueryOptions,
  roleQueryOptions,
  rolesKey,
  rolesQueryOptions,
} from "@/lib/queries/roles";
import { parseRoleState, toFilters } from "@/lib/roles-url-state";

/*
 * The route prefetches under the key the screen reads (ADR-0012): both build
 * it from the URL through `parseRoleState` and `toFilters`, so a view spelled
 * two ways is one key, and a different view is another.
 */
const keyOf = (query: string) =>
  rolesQueryOptions(toFilters(parseRoleState(new URLSearchParams(query))))
    .queryKey;

describe("the role list's query keys", () => {
  test("the server's and the browser's reading of a URL meet at one key", () => {
    const fromServer = rolesQueryOptions(
      toFilters(parseRoleState({ scope: "in.dept", page: "2" }))
    ).queryKey;
    expect(fromServer).toEqual(keyOf("scope=in.dept&page=2"));
  });

  test("a default spelled out is the bare list's key", () => {
    expect(keyOf("page=1&pageSize=10")).toEqual(keyOf(""));
    expect(keyOf("page=0&scope=bogus")).toEqual(keyOf(""));
  });

  test("another view is another key", () => {
    expect(keyOf("q=a")).not.toEqual(keyOf(""));
    expect(keyOf("page=2")).not.toEqual(keyOf(""));
  });

  test("the list and the matrix sit under the root a role write invalidates", () => {
    expect(roleListKey(toFilters(parseRoleState({})))[0]).toBe(rolesKey[0]);
    expect(roleMatrixQueryOptions().queryKey[0]).toBe(rolesKey[0]);
  });
});

describe("the role form's query key", () => {
  test("one role has one key, under the root a role write invalidates", () => {
    expect(roleQueryOptions("a").queryKey).toEqual(
      roleQueryOptions("a").queryKey
    );
    expect(roleQueryOptions("a").queryKey).not.toEqual(
      roleQueryOptions("b").queryKey
    );
    expect(roleQueryOptions("a").queryKey[0]).toBe(rolesKey[0]);
  });
});
