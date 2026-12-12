import { QueryClient } from "@tanstack/react-query";
import { describe, expect, test } from "bun:test";

import { prefetchAccountFormWith } from "@/lib/account-form-prefetch";
import type { ApiClient } from "@/lib/api";
import { roleOptionsQueryOptions } from "@/lib/queries/roles";
import { userQueryOptions } from "@/lib/queries/users";

/*
 * The route prefetches under the keys the form reads (ADR-0012): a prefetch
 * under another key is silently unused and the form waits twice. The form
 * reads `roleOptionsQueryOptions` and `userQueryOptions`; the prefetch must
 * fill exactly those keys.
 */

const ROLES = [{ id: "r1", name: "Admin", scope: "all" }];
const ACCOUNT = { id: "u1", name: "Budi", roles: ROLES };

/** A server client that answers the two reads the form needs. */
const fakeClient = {
  v1: Object.assign(() => ({}), {
    roles: { options: { get: async () => ({ data: ROLES, error: null }) } },
    users: Object.assign(
      (params: { id: string }) => ({
        get: async () =>
          params.id === "u1"
            ? { data: ACCOUNT, error: null }
            : { data: null, error: { status: 404, value: {} } },
      }),
      {}
    ),
  }),
} as unknown as ApiClient;

const run = async (id?: string) => {
  const queryClient = new QueryClient();
  await prefetchAccountFormWith(queryClient, fakeClient, id);
  return queryClient;
};

/** What the cache holds under a key, untyped: the fake client's data is partial. */
const cached = (queryClient: QueryClient, key: readonly unknown[]): unknown =>
  queryClient.getQueryData(key);

describe("the account form's prefetch", () => {
  test("the add page prefetches the role selection list under the form's key", async () => {
    const queryClient = await run();
    expect(cached(queryClient, roleOptionsQueryOptions.queryKey)).toEqual(
      ROLES
    );
    expect(queryClient.getQueryCache().getAll()).toHaveLength(1);
  });

  test("the edit page also prefetches the account under the form's key", async () => {
    const queryClient = await run("u1");
    expect(cached(queryClient, roleOptionsQueryOptions.queryKey)).toEqual(
      ROLES
    );
    expect(cached(queryClient, userQueryOptions("u1").queryKey)).toEqual(
      ACCOUNT
    );
  });

  test("another account is another key; an unknown one leaves nothing cached", async () => {
    expect(userQueryOptions("u1").queryKey).not.toEqual(
      userQueryOptions("u2").queryKey
    );
    const queryClient = await run("u2");
    expect(
      cached(queryClient, userQueryOptions("u2").queryKey)
    ).toBeUndefined();
  });
});
