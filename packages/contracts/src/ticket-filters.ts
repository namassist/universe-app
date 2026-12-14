import type { FilterSpec } from "./filters";
import type { SortSpec } from "./sort";

/** How a slip went: printed, failed (the printer refused it) or dry (printing is off). */
export const TICKET_STATUSES = ["printed", "failed", "dry"] as const;
export type TicketStatus = (typeof TICKET_STATUSES)[number];

/**
 * Reading order of a slip's status: the failed slip, the one somebody is
 * waiting for, first; then the dry prints; then what printed. Read by the
 * API's order and by nothing else, so the rank lives with the statuses.
 */
export const TICKET_STATUS_RANK: Record<TicketStatus, number> = {
  failed: 0,
  dry: 1,
  printed: 2,
};

/** Tipe: the kind of operator the slip was printed for. Empty is a slip printed before the line existed. */
export const TICKET_ROLES = ["standing", "spare"] as const;
export type TicketRole = (typeof TICKET_ROLES)[number];

/** Shift of the muster the slip belongs to. */
export const TICKET_SHIFTS = ["day", "night"] as const;
export type TicketShift = (typeof TICKET_SHIFTS)[number];

/** The longest range Tanggal accepts, both ends counted. */
export const TICKET_MAX_RANGE_DAYS = 62;

/**
 * The filter fields of `GET /v1/tickets` (spec #183, ADR-0013), by query
 * parameter, in the order the menu lists them.
 *
 * - `date`: Tanggal, always applied (default today, resolved by the API
 *   against the site's clock; at most 62 days).
 * - `department`: department ids, through the slip's NIK. Never offered to a
 *   department-scoped account, which can only ever see its own.
 * - `role`: Tipe, `standing` or `spare`; empty is a slip with none.
 * - `shift`: `day` or `night`; no default.
 * - `status`: `printed`, `failed` or `dry`.
 * - `printer`: printer ids, the printer the slip was sent to.
 */
export const TICKET_FILTER_SPEC = {
  date: {
    type: "date",
    presets: ["today", "yesterday", "last.7", "last.30"],
    default: "today",
    maxRangeDays: TICKET_MAX_RANGE_DAYS,
  },
  department: { type: "choice" },
  role: { type: "choice", nullable: true },
  shift: { type: "choice" },
  status: { type: "choice" },
  printer: { type: "choice" },
} as const satisfies FilterSpec;

export type TicketFilterField = keyof typeof TICKET_FILTER_SPEC;

/**
 * The sortable columns of `GET /v1/tickets` (ADR-0012, column sort): Jam, the
 * tap time on the slip, newest first on the first click. The default order is
 * never written: day newest first, failed, dry, printed, then the newest tap.
 */
export const TICKET_SORT_SPEC = {
  at: { first: "desc" },
} as const satisfies SortSpec;

export type TicketSortColumn = keyof typeof TICKET_SORT_SPEC;
