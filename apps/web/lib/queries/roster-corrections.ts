import { queryOptions } from "@tanstack/react-query";

import { api, unwrap, type ApiClient } from "@/lib/api";

/**
 * The list query Koreksi Roster asks for: search, the filters, sort and paging
 * in the API's own parameter names (ADR-0012). Hari ini and Status's default
 * stay as the URL holds them: the API resolves them. Built from the parsed
 * URL state by `rosterCorrectionQuery`, on the server and in the browser.
 */
export type RosterCorrectionQuery = {
  q?: string;
  date?: string;
  department?: string;
  status?: string;
  toCode?: string;
  fromCode?: string;
  createdBy?: string;
  sort?: string;
  page: number;
  pageSize: number;
};

/** The prefix every correction read shares, for invalidating after a write. */
export const rosterCorrectionsRoot = ["roster-corrections"] as const;

export const rosterCorrectionsKey = (query: RosterCorrectionQuery) =>
  [...rosterCorrectionsRoot, "list", query] as const;

/**
 * One page of the list, never the whole of it. The route passes the server's
 * client, so the prefetch and the screen share one key and one `queryFn`.
 */
export const rosterCorrectionsQueryOptions = (
  query: RosterCorrectionQuery,
  client: ApiClient = api
) =>
  queryOptions({
    queryKey: rosterCorrectionsKey(query),
    queryFn: ({ signal }) =>
      unwrap(client.v1["roster-corrections"].get({ query, fetch: { signal } })),
  });

export type RosterCorrectionPage = Awaited<
  ReturnType<
    NonNullable<ReturnType<typeof rosterCorrectionsQueryOptions>["queryFn"]>
  >
>;
export type RosterCorrectionRow = RosterCorrectionPage["rows"][number];

/** The accounts that made a correction in the caller's scope: Dibuat oleh's choices. */
export const rosterCorrectionCreatorsQueryOptions = (client: ApiClient = api) =>
  queryOptions({
    queryKey: [...rosterCorrectionsRoot, "creators"] as const,
    queryFn: () => unwrap(client.v1["roster-corrections"].creators.get()),
  });

/**
 * People a correction may name, with what their day reads now.
 *
 * Not the employee register: Manpower corrects the roster without holding
 * that menu, and the form needs the day's code, which the register does not
 * carry.
 */
export const rosterCorrectionPeople = (q: string, date: string) =>
  unwrap(api.v1["roster-corrections"].people.get({ query: { q, date } }));

export type RosterCorrectionPerson = Awaited<
  ReturnType<typeof rosterCorrectionPeople>
>[number];
