import { queryOptions } from "@tanstack/react-query";

import { api, unwrap } from "@/lib/api";

/**
 * The list's query as the API takes it (`apps/api/docs/table-filter-api.md`
 * §2.4): the toolbar's filters, then the page (1-based; page 1 of 25 when
 * left out).
 */
export type RosterCorrectionQuery = NonNullable<
  NonNullable<
    Parameters<(typeof api.v1)["roster-corrections"]["get"]>[0]
  >["query"]
>;

/** The prefix every list key shares, for invalidating after a write. */
export const rosterCorrectionsRoot = ["roster-corrections"] as const;

export const rosterCorrectionsKey = (query: RosterCorrectionQuery | null) =>
  [...rosterCorrectionsRoot, query] as const;

const EMPTY_PAGE = { rows: [], total: 0, page: 1, pageSize: 0 };

/** `null` is a filter nothing can match: an empty page, without asking. */
export const rosterCorrectionsQueryOptions = (
  query: RosterCorrectionQuery | null
) =>
  queryOptions({
    queryKey: rosterCorrectionsKey(query),
    queryFn: async () =>
      query ? unwrap(api.v1["roster-corrections"].get({ query })) : EMPTY_PAGE,
  });

export type RosterCorrectionRow = Awaited<
  ReturnType<
    NonNullable<ReturnType<typeof rosterCorrectionsQueryOptions>["queryFn"]>
  >
>["rows"][number];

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
