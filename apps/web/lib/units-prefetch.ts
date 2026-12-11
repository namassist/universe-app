import type { QueryClient } from "@tanstack/react-query";

import { prefetchList } from "@/lib/list-prefetch";
import { masterOptionsQueryOptions } from "@/lib/queries/master";
import { unitsQueryOptions } from "@/lib/queries/units";
import { toFilters, type UnitRegisterState } from "@/lib/units-url-state";

/**
 * What the unit register paints on first load: its requested page and the
 * selection lists its filter choices read: Kelas, Jenis, Model, Merk, Kode
 * SIMPER and Departemen.
 */
export const prefetchUnitRegister = (
  queryClient: QueryClient,
  state: UnitRegisterState
): Promise<void> =>
  prefetchList((client) => [
    queryClient.prefetchQuery(unitsQueryOptions(toFilters(state), client)),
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
      queryClient.prefetchQuery(masterOptionsQueryOptions(kind, client))
    ),
  ]);
