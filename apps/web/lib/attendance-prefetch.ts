import type { QueryClient } from "@tanstack/react-query";

import {
  attendanceQuery,
  type AttendanceListState,
} from "@/lib/attendance-url-state";
import { prefetchList } from "@/lib/list-prefetch";
import { fingerprintMachineOptionsQueryOptions } from "@/lib/queries/fingerprint-machines";
import { masterOptionsQueryOptions } from "@/lib/queries/master";
import { attendanceQueryOptions } from "@/lib/queries/readiness";

/** The catalogues Departemen, Jabatan and Perusahaan choose from, read with the `attendance` grant. */
export const ATTENDANCE_CATALOGUES = [
  "departemen",
  "jabatan",
  "perusahaan",
] as const;

/**
 * What Attendance paints on first load: its requested page and the filters'
 * choices (the three catalogues and the fingerprint machines).
 */
export const prefetchAttendance = (
  queryClient: QueryClient,
  state: AttendanceListState
): Promise<void> =>
  prefetchList((client) => [
    queryClient.prefetchQuery(
      attendanceQueryOptions(attendanceQuery(state), client)
    ),
    ...ATTENDANCE_CATALOGUES.map((kind) =>
      queryClient.prefetchQuery(masterOptionsQueryOptions(kind, client))
    ),
    queryClient.prefetchQuery(fingerprintMachineOptionsQueryOptions(client)),
  ]);
