import { queryOptions } from "@tanstack/react-query";

import type { DeviceKind } from "@universe/contracts";

import { api, unwrap } from "@/lib/api";

export const devicesKey = (kind: DeviceKind) => ["devices", kind] as const;

export const devicesQueryOptions = (kind: DeviceKind) =>
  queryOptions({
    queryKey: devicesKey(kind),
    queryFn: () => unwrap(api.v1.devices.get({ query: { kind } })),
    // Online state is derived from a heartbeat, so it goes stale on its own.
    refetchInterval: 30_000,
  });

export type DeviceRow = Awaited<
  ReturnType<NonNullable<ReturnType<typeof devicesQueryOptions>["queryFn"]>>
>[number];

/**
 * The units a per-unit fleet wall may be given: active and in Fleet Setting.
 * Under `fleetsKey`'s root so a Fleet Setting import refreshes it too.
 */
export const fleetUnitOptionsQueryOptions = () =>
  queryOptions({
    queryKey: ["fleets", "unit-options"] as const,
    queryFn: () => unwrap(api.v1.devices["fleet-units"].get()),
  });

export type FleetUnitOption = Awaited<
  ReturnType<
    NonNullable<ReturnType<typeof fleetUnitOptionsQueryOptions>["queryFn"]>
  >
>[number];

/**
 * One wall with its own running texts, for the form that edits both. An empty
 * `runTexts` is not "no data": it is the wall following the master list
 * (design D8). Its own root, so a list's key never matches it.
 */
export const deviceKey = (deviceId: string) => ["device", deviceId] as const;

export const deviceQueryOptions = (deviceId: string) =>
  queryOptions({
    queryKey: deviceKey(deviceId),
    queryFn: () => unwrap(api.v1.devices({ id: deviceId }).get()),
    // A form must never open on a copy older than the wall.
    staleTime: 0,
  });

export type DeviceDetail = Awaited<
  ReturnType<NonNullable<ReturnType<typeof deviceQueryOptions>["queryFn"]>>
>;
