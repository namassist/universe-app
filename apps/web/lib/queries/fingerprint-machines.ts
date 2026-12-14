import { queryOptions } from "@tanstack/react-query";

import { api, unwrap, type ApiClient } from "@/lib/api";

export const fingerprintMachinesKey = ["fingerprint-machines"] as const;

export const fingerprintMachinesQueryOptions = () =>
  queryOptions({
    queryKey: fingerprintMachinesKey,
    queryFn: () => unwrap(api.v1["fingerprint-machines"].get()),
  });

export type FingerprintMachineRow = Awaited<
  ReturnType<
    NonNullable<ReturnType<typeof fingerprintMachinesQueryOptions>["queryFn"]>
  >
>[number];

/** The selection list Attendance's Mesin filter picks from, read with the `attendance` grant. */
export const fingerprintMachineOptionsQueryOptions = (
  client: ApiClient = api
) =>
  queryOptions({
    queryKey: [...fingerprintMachinesKey, "options"] as const,
    queryFn: () => unwrap(client.v1["fingerprint-machines"].options.get()),
  });
