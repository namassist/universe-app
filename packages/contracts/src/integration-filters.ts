import type { FilterSpec } from "./filters";

/**
 * How many days before its end a token counts as "ending". One number, read by
 * the list's badge and by the API's Status filter, so the two never disagree:
 * a token whose last day is `INTEGRATION_ENDING_WINDOW_DAYS` days away or
 * nearer is ending.
 */
export const INTEGRATION_ENDING_WINDOW_DAYS = 14;

/** The values of the integration list's Status filter. */
export const INTEGRATION_STATUSES = [
  "active",
  "ending",
  "scheduled",
  "expired",
  "revoked",
] as const;
export type IntegrationStatus = (typeof INTEGRATION_STATUSES)[number];

export function isIntegrationStatus(value: string): value is IntegrationStatus {
  return (INTEGRATION_STATUSES as readonly string[]).includes(value);
}

/**
 * The filter fields of `GET /v1/integration-clients` (ADR-0013), in the order
 * the table's columns come in. The API, the server prefetch and the screen's
 * URL state all read the request through this declaration.
 */
export const INTEGRATION_FILTER_SPEC = {
  status: { type: "choice" },
} as const satisfies FilterSpec;

/** The page sizes the list offers; the default is 10. */
export const INTEGRATION_PAGE_SIZES = [5, 10, 25] as const;
export const INTEGRATION_DEFAULT_PAGE_SIZE = 10;
