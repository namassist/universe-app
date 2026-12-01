import { queryOptions } from "@tanstack/react-query";

import { api, unwrap } from "@/lib/api";

/**
 * The list's query as the API takes it (`apps/api/docs/table-filter-api.md`
 * §2.5): the day, the toolbar's filters, then the page (1-based; page 1 of 25
 * when left out).
 */
export type TicketQuery = NonNullable<
  NonNullable<Parameters<(typeof api.v1)["tickets"]["get"]>[0]>["query"]
>;

const fetchTickets = (query: TicketQuery) =>
  unwrap(api.v1.tickets.get({ query }));

type TicketList = Awaited<ReturnType<typeof fetchTickets>>;

/* What a filter nothing can match shows. `printing` is left on so the
   "printing is off" note does not appear for a list that was never asked. */
const EMPTY_LIST: TicketList = {
  date: "",
  printed: 0,
  failed: 0,
  dry: 0,
  printing: true,
  departments: [],
  rows: [],
  total: 0,
  page: 1,
  pageSize: 0,
};

export const ticketsKey = (query: TicketQuery | null) =>
  ["tickets", query] as const;

/**
 * Tickets issued on one date, narrowed by whatever the toolbar holds; `null`
 * is a filter nothing can match, an empty list without asking.
 *
 * The filters go to the server rather than being applied to the rows here: a
 * muster day holds more than a thousand slips, paged by the API, and the
 * counts underneath are of every page.
 *
 * Slower than the live log on purpose: a ticket is a thing that already
 * happened, and the only reason to watch it is a failure waiting for a
 * reprint.
 */
export const ticketsQueryOptions = (query: TicketQuery | null) =>
  queryOptions({
    queryKey: ticketsKey(query),
    queryFn: async () => (query ? fetchTickets(query) : EMPTY_LIST),
    refetchInterval: 10_000,
  });

export type TicketRow = Awaited<
  ReturnType<NonNullable<ReturnType<typeof ticketsQueryOptions>["queryFn"]>>
>["rows"][number];

/**
 * Active printers a reprint may be sent to, each with the machine beside it.
 * Read from the Tiket menu's own endpoint, so no printer-registry grant is
 * needed to choose one (owner, 2026-10-10).
 */
export const ticketPrintersQueryOptions = () =>
  queryOptions({
    queryKey: ["tickets", "printers"] as const,
    queryFn: () => unwrap(api.v1.tickets.printers.get()),
    staleTime: 60_000,
  });
