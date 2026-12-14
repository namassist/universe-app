import { queryOptions } from "@tanstack/react-query";

import { api, unwrap, type ApiClient } from "@/lib/api";

/**
 * The list query Tiket asks for: search, the filters, the sort and paging in
 * the API's own parameter names (ADR-0012). Tanggal stays relative (`today`):
 * the API resolves it against the site's clock. Built from the parsed URL state
 * by `ticketQuery`, on the server and in the browser.
 */
export type TicketQuery = {
  q?: string;
  date?: string;
  department?: string;
  role?: string;
  shift?: string;
  status?: string;
  printer?: string;
  sort?: string;
  page: number;
  pageSize: number;
};

/** The root of every ticket read, for a reprint to invalidate. */
export const ticketsKey = ["tickets"] as const;

export const ticketsListKey = (query: TicketQuery) =>
  [...ticketsKey, "list", query] as const;

/**
 * One page of the ticket list, never the day. The route passes the server's
 * client, so the prefetch and the screen share one key and one `queryFn`.
 *
 * No refetch interval: the list does not reshuffle while it is read. The
 * app-wide refetch on returning to the tab stays.
 */
export const ticketsQueryOptions = (
  query: TicketQuery,
  client: ApiClient = api
) =>
  queryOptions({
    queryKey: ticketsListKey(query),
    queryFn: ({ signal }) =>
      unwrap(client.v1.tickets.get({ query, fetch: { signal } })),
  });

export type TicketList = Awaited<
  ReturnType<NonNullable<ReturnType<typeof ticketsQueryOptions>["queryFn"]>>
>;
export type TicketRow = TicketList["rows"][number];

/**
 * Active printers a reprint may be sent to, each with the machine beside it,
 * and the choices of Tiket's Printer filter. Read from the Tiket menu's own
 * endpoint, so no printer-registry grant is needed (owner, 2026-10-10).
 */
export const ticketPrintersQueryOptions = (client: ApiClient = api) =>
  queryOptions({
    queryKey: [...ticketsKey, "printers"] as const,
    queryFn: ({ signal }) =>
      unwrap(client.v1.tickets.printers.get({ fetch: { signal } })),
    staleTime: 60_000,
  });
