import type { QueryClient } from "@tanstack/react-query";

import { prefetchList } from "@/lib/list-prefetch";
import { masterOptionsQueryOptions } from "@/lib/queries/master";
import {
  ticketPrinterOptionsQueryOptions,
  ticketPrintersQueryOptions,
  ticketsQueryOptions,
} from "@/lib/queries/tickets";
import { ticketQuery, type TicketListState } from "@/lib/ticket-url-state";

/** The catalogue Departemen chooses from, read with the `tiket` grant. */
export const TICKET_CATALOGUES = ["departemen"] as const;

/** What Tiket paints on first load: its requested page and the filters' choices. */
export const prefetchTickets = (
  queryClient: QueryClient,
  state: TicketListState
): Promise<void> =>
  prefetchList((client) => [
    queryClient.prefetchQuery(ticketsQueryOptions(ticketQuery(state), client)),
    queryClient.prefetchQuery(ticketPrintersQueryOptions(client)),
    queryClient.prefetchQuery(ticketPrinterOptionsQueryOptions(client)),
    ...TICKET_CATALOGUES.map((kind) =>
      queryClient.prefetchQuery(masterOptionsQueryOptions(kind, client))
    ),
  ]);
