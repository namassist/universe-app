import type { QueryClient } from "@tanstack/react-query";

import {
  integrationsQuery,
  type IntegrationsState,
} from "@/lib/integrations-url-state";
import { prefetchList } from "@/lib/list-prefetch";
import {
  integrationClientQueryOptions,
  integrationClientsQueryOptions,
} from "@/lib/queries/integration-clients";

/** What the Integrasi API list paints on first load: its requested page. */
export const prefetchIntegrationClients = (
  queryClient: QueryClient,
  state: IntegrationsState
): Promise<void> =>
  prefetchList((client) => [
    queryClient.prefetchQuery(
      integrationClientsQueryOptions(integrationsQuery(state), client)
    ),
  ]);

/**
 * What the edit page paints on first load: the client. An unknown id (404) is
 * not an error here: the prefetch fails quietly, without the retry wait, and
 * the page shows its own not-found state.
 */
export const prefetchIntegrationClient = (
  queryClient: QueryClient,
  id: string
): Promise<void> =>
  prefetchList((client) => [
    queryClient.prefetchQuery({
      ...integrationClientQueryOptions(id, client),
      retry: false,
    }),
  ]);
