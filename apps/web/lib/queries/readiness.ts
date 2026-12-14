import { queryOptions } from "@tanstack/react-query";

import { api, unwrap, type ApiClient } from "@/lib/api";

/**
 * The two readiness snapshots, both paged by the server. A manual sync
 * invalidates a whole family by prefix.
 */

/**
 * The list query Monitoring FTW asks for: search, the filters and paging in
 * the API's own parameter names (ADR-0012). Tanggal and Shift stay relative
 * (`today`, `in.now`): the API resolves them against the site's clock. Built
 * from the parsed URL state by `ftwQuery`, on the server and in the browser.
 */
export type FtwQuery = {
  q?: string;
  department?: string;
  position?: string;
  mess?: string;
  employeeStatus?: string;
  roster?: string;
  shift?: string;
  ftw?: string;
  late?: string;
  date?: string;
  sort?: string;
  page: number;
  pageSize: number;
};

/** The root of every FTW read, for a sync to invalidate. */
export const ftwKey = ["fit-to-work"] as const;

export const ftwListKey = (query: FtwQuery) =>
  [...ftwKey, "list", query] as const;

/**
 * One page of Monitoring FTW, never the range. The route passes the server's
 * client, so the prefetch and the screen share one key and one `queryFn`.
 */
export const ftwQueryOptions = (query: FtwQuery, client: ApiClient = api) =>
  queryOptions({
    queryKey: ftwListKey(query),
    queryFn: ({ signal }) =>
      unwrap(client.v1["fit-to-work"].get({ query, fetch: { signal } })),
  });

export type FtwList = Awaited<
  ReturnType<NonNullable<ReturnType<typeof ftwQueryOptions>["queryFn"]>>
>;
export type FtwRow = FtwList["rows"][number];

/**
 * The list query Attendance asks for: search, the filters and paging in the
 * API's own parameter names (ADR-0012). Tanggal and Roster stay relative
 * (`today`, `in.now`): the API resolves them against the site's clock. Built
 * from the parsed URL state by `attendanceQuery`, on the server and in the
 * browser.
 */
export type AttendanceQuery = {
  q?: string;
  roster?: string;
  status?: string;
  department?: string;
  position?: string;
  company?: string;
  machine?: string;
  date?: string;
  sort?: string;
  page: number;
  pageSize: number;
};

/** The root of every Attendance read, for a sync to invalidate. */
export const attendanceKey = ["attendance"] as const;

export const attendanceListKey = (query: AttendanceQuery) =>
  [...attendanceKey, "list", query] as const;

/**
 * One page of Attendance, never the range. The route passes the server's
 * client, so the prefetch and the screen share one key and one `queryFn`.
 */
export const attendanceQueryOptions = (
  query: AttendanceQuery,
  client: ApiClient = api
) =>
  queryOptions({
    queryKey: attendanceListKey(query),
    queryFn: ({ signal }) =>
      unwrap(client.v1.attendance.get({ query, fetch: { signal } })),
  });

export type AttendanceList = Awaited<
  ReturnType<NonNullable<ReturnType<typeof attendanceQueryOptions>["queryFn"]>>
>;
export type AttendanceRow = AttendanceList["rows"][number];

/** One immediate pull from the source — the button beside the timeline. */
export const syncFtw = () => unwrap(api.v1["fit-to-work"].sync.post());
export const syncAttendance = () => unwrap(api.v1.attendance.sync.post());
