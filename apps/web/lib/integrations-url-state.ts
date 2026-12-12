import {
  INTEGRATION_DEFAULT_PAGE_SIZE,
  INTEGRATION_FILTER_SPEC,
  INTEGRATION_PAGE_SIZES,
} from "@universe/contracts";

import { createListState, type ListState } from "@/lib/list-state";
import type { IntegrationClientsQuery } from "@/lib/queries/integration-clients";

export type { SearchParamsInput } from "@/lib/list-state";

/** The list's path; where its add and edit pages return to. */
export const INTEGRATIONS_PATH = "/integrations";

export type IntegrationsPageSize = (typeof INTEGRATION_PAGE_SIZES)[number];
export type IntegrationsState = ListState<IntegrationsPageSize>;

/**
 * The Integrasi API list's URL state: the shared list state configured with
 * its filter spec (ADR-0012). The screen and the route's prefetch both read
 * the URL through it, which is what keeps their query keys equal.
 */
export const integrationsListState = createListState<IntegrationsPageSize>({
  spec: INTEGRATION_FILTER_SPEC,
  defaultPageSize: INTEGRATION_DEFAULT_PAGE_SIZE as IntegrationsPageSize,
  pageSizes: INTEGRATION_PAGE_SIZES,
});

/** The list query's filters. Both sides build their key from this. */
export const integrationsQuery = (
  state: IntegrationsState
): IntegrationClientsQuery =>
  integrationsListState.toFilters(state) as IntegrationClientsQuery;
