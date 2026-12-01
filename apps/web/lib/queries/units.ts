import { queryOptions } from "@tanstack/react-query";

import { api, unwrap } from "@/lib/api";

/** The list's query as the API takes it (`apps/api/docs/table-filter-api.md` §2.2). */
export type UnitQuery = NonNullable<
  NonNullable<Parameters<typeof api.v1.units.get>[0]>["query"]
>;

export const unitsKey = (query: UnitQuery | null = {}) =>
  ["units", query] as const;

/**
 * Search and the filters are served by the API rather than applied to a full
 * list in the browser: the registry is a few hundred rows now and five hundred
 * to a thousand at the site's real size, and the search has to reach the joined
 * catalogue names — code, class, type, model, brand, qualification code — which
 * the client does not index.
 *
 * `null` is a filter no unit can match (`filtersToQuery`): an empty list,
 * without asking.
 */
export const unitsQueryOptions = (query: UnitQuery | null = {}) =>
  queryOptions({
    queryKey: unitsKey(query),
    queryFn: async () => (query ? unwrap(api.v1.units.get({ query })) : []),
  });

export const unitKey = (code: string) => ["unit", code] as const;

export const unitQueryOptions = (code: string) =>
  queryOptions({
    queryKey: unitKey(code),
    queryFn: () => unwrap(api.v1.units({ code }).get()),
  });

export type UnitRow = Awaited<
  ReturnType<NonNullable<ReturnType<typeof unitsQueryOptions>["queryFn"]>>
>[number];
