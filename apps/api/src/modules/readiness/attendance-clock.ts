/**
 * Attendance's Roster default, resolved against the site's clock.
 *
 * The URL keeps it unresolved (`in.now`, or nothing); the API resolves it here
 * as a pure function of `now`, through `deskShift` (D before noon, N from
 * noon), the boundary the dashboard and the rest of the desk screens already
 * split the day on. Not the muster's `currentShift`, which turns over on a
 * configured stage: an office asking about "this morning" at 13:00 is looking
 * ahead to tonight.
 */

import {
  isAttendanceShiftCode,
  type AttendanceShiftCode,
  type Filter,
} from "@universe/contracts";

import { deskShift } from "../muster/service";

/** The shift code the desk is asking about at `now`. */
export const deskRosterCode = (now: Date): AttendanceShiftCode =>
  deskShift(now).shift === "night" ? "N" : "D";

/** What Roster narrows the list to: these codes, or everything but them. */
export type RosterNarrowing = {
  codes: AttendanceShiftCode[];
  negate: boolean;
};

/**
 * The narrowing Roster asks for at `now`, or null when it does not narrow
 * (`all`). `in.now` is the desk shift; `notin.now` is everything but it.
 * Nothing usable listed (`in.X`): the default, never an unfiltered list.
 */
export function resolveAttendanceRosters(
  filter: Filter | undefined,
  now: Date
): RosterNarrowing | null {
  if (filter?.type === "all") return null;
  const asked =
    filter?.type === "choice" &&
    (filter.operator === "in" || filter.operator === "notin")
      ? filter
      : undefined;
  const codes = [
    ...new Set(
      (asked?.values ?? [])
        .map((v) => (v === "now" ? deskRosterCode(now) : v))
        .filter(isAttendanceShiftCode)
    ),
  ];
  if (!asked || !codes.length)
    return { codes: [deskRosterCode(now)], negate: false };
  return { codes, negate: asked.operator === "notin" };
}
