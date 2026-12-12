import type { QueryClient } from "@tanstack/react-query";

import {
  integrationsQuery,
  type IntegrationsState,
} from "@/lib/integrations-url-state";
import { prefetchList } from "@/lib/list-prefetch";
import { integrationClientsQueryOptions } from "@/lib/queries/integration-clients";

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
