import type { QueryClient } from "@tanstack/react-query";

import { serverApi } from "@/lib/api";
import { masterOptionsQueryOptions } from "@/lib/queries/master";
import { unitQueryOptions } from "@/lib/queries/units";

/**
 * Fills `queryClient` with what the add and edit unit form paints on first
 * load: the six active catalogues behind its pickers (Kelas, Jenis, Model,
 * Merk, Kode SIMPER, Departemen) and, on edit, the unit itself. Server only (it
 * forwards the request's cookies).
 *
 * The queries are the form's own query options, called with the server's
 * client, so key and `queryFn` cannot drift (ADR-0012). Nothing here rethrows:
 * a failed prefetch leaves the query pending and the client runs it again.
 */
export async function prefetchUnitForm(
  queryClient: QueryClient,
  code?: string
): Promise<void> {
  const client = await serverApi();
  // `retry: false`: an unknown code (404) would otherwise hold the render for
  // the retry backoff, and the client runs a failed query again anyway.
  await Promise.all([
    ...(
      [
        "kelas-unit",
        "jenis-unit",
        "model-unit",
        "merk-unit",
        "kode-simper",
        "departemen",
      ] as const
    ).map((kind) =>
      queryClient.prefetchQuery({
        ...masterOptionsQueryOptions(kind, client),
        retry: false,
      })
    ),
    code
      ? queryClient.prefetchQuery({
          ...unitQueryOptions(code, client),
          retry: false,
        })
      : undefined,
  ]);
}
