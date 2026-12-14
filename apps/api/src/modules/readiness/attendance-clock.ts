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
  resolveRosterNarrowing,
  type AttendanceShiftCode,
  type Filter,
  type RosterNarrowing,
} from "@universe/contracts";

import { deskShift } from "../muster/service";

/** The shift code the desk is asking about at `now`. */
export const deskRosterCode = (now: Date): AttendanceShiftCode =>
  deskShift(now).shift === "night" ? "N" : "D";

export type { RosterNarrowing };

/**
 * The narrowing Roster asks for at `now`, or null when it does not narrow
 * (`all`). `in.now` is the desk shift; `notin.now` is everything but it.
 * Nothing usable listed (`in.X`): the default, never an unfiltered list. The
 * rule is the contracts' (`resolveRosterNarrowing`), which the browser reads
 * too, to name the shift the same way.
 */
export const resolveAttendanceRosters = (
  filter: Filter | undefined,
  now: Date
): RosterNarrowing | null =>
  resolveRosterNarrowing(filter, deskRosterCode(now));
