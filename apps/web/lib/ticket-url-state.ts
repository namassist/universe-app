import {
  DEFAULT_PAGE_SIZE,
  PAGE_SIZES,
  TICKET_FILTER_SPEC,
  TICKET_SORT_SPEC,
  type PageSize,
} from "@universe/contracts";

import { createListState, type ListState } from "@/lib/list-state";
import type { TicketQuery } from "@/lib/queries/tickets";

export type { SearchParamsInput } from "@/lib/list-state";

export type TicketListState = ListState<PageSize>;

/**
 * Tiket's URL state: the shared list state over Tanggal, Departemen, Tipe,
 * Shift, Status and Printer, and the Jam sort (ADR-0012, ADR-0013). Tanggal is
 * always applied, so the bare path is "today's slips, failed first"; a link
 * keeps meaning that tomorrow. The screen and the route's prefetch both read
 * the URL through it, which is what keeps their query keys equal.
 */
export const ticketListState = createListState<PageSize>({
  spec: TICKET_FILTER_SPEC,
  defaultPageSize: DEFAULT_PAGE_SIZE,
  pageSizes: PAGE_SIZES,
  sorts: TICKET_SORT_SPEC,
});

/** The list query of a state. Both sides build their key from this. */
export const ticketQuery = (state: TicketListState): TicketQuery =>
  ticketListState.toFilters(state) as TicketQuery;
