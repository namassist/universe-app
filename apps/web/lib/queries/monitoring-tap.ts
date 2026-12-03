import { queryOptions } from "@tanstack/react-query";

import { api, unwrap } from "@/lib/api";

/**
 * The list's query as the API takes it (`apps/api/docs/table-filter-api.md`
 * §2.6): the day, the toolbar's filters, then the page (1-based; page 1 of 25
 * when left out). The export takes the same, and ignores the page.
 */
export type TapQuery = NonNullable<
  NonNullable<Parameters<(typeof api.v1)["monitoring-tap"]["get"]>[0]>["query"]
>;

const fetchTaps = (query: TapQuery) =>
  unwrap(api.v1["monitoring-tap"].get({ query }));

/* What a filter nothing can match shows: no rows, and no headline either —
   the day's counts are not asked for when the list is not. */
const EMPTY_LIST: Awaited<ReturnType<typeof fetchTaps>> = {
  date: "",
  taps: 0,
  people: 0,
  machines: 0,
  rows: [],
  total: 0,
  page: 1,
  pageSize: 0,
};

export const tapMonitorKey = (query: TapQuery | null) =>
  ["monitoring-tap", "taps", query] as const;

/**
 * Polled while somebody is watching a muster; `null` is a filter nothing can
 * match, an empty list without asking.
 *
 * A minute is the freshness the collection itself offers — the machines cannot
 * push, so taps arrive on our cadence — and this only has to keep up with that.
 * Paged by the API: a muster day is thousands of taps.
 */
export const tapMonitorQueryOptions = (query: TapQuery | null) =>
  queryOptions({
    queryKey: tapMonitorKey(query),
    queryFn: async () => (query ? fetchTaps(query) : EMPTY_LIST),
    /* Half the collection cadence, so a tap is on screen within a cycle of
       landing rather than a cycle and a half. This screen is read while
       somebody is standing at a muster watching for a name. */
    refetchInterval: 15_000,
  });

export type TapRow = Awaited<
  ReturnType<NonNullable<ReturnType<typeof tapMonitorQueryOptions>["queryFn"]>>
>["rows"][number];

export const liveLogKey = ["monitoring-tap", "live"] as const;

/**
 * Taps as they land, while somebody is watching the tab.
 *
 * Two seconds: the machine pushes in about one, and this is the only screen
 * where the delay is the thing being measured. Polling rather than a socket —
 * the application has none, and a testing log does not justify the first.
 */
export const liveLogQueryOptions = () =>
  queryOptions({
    queryKey: liveLogKey,
    queryFn: () => unwrap(api.v1["monitoring-tap"].live.get()),
    refetchInterval: 2_000,
  });

export type LiveEventRow = Awaited<
  ReturnType<NonNullable<ReturnType<typeof liveLogQueryOptions>["queryFn"]>>
>["rows"][number];

export const deviceStatusKey = (date: string) =>
  ["monitoring-tap", "devices", date] as const;

/**
 * What the collector can and cannot reach, refreshed while a muster runs.
 *
 * Faster than the tap list on purpose: a tap that arrives a cycle late is
 * still the same tap, but a machine that has gone quiet is only worth knowing
 * about while there is still time to walk over to it.
 */
export const deviceStatusQueryOptions = (date: string) =>
  queryOptions({
    queryKey: deviceStatusKey(date),
    queryFn: () =>
      unwrap(api.v1["monitoring-tap"].devices.get({ query: { date } })),
    refetchInterval: 10_000,
  });

export type DeviceStatusRow = Awaited<
  ReturnType<
    NonNullable<ReturnType<typeof deviceStatusQueryOptions>["queryFn"]>
  >
>["rows"][number];
