import type { Filter, FilterSpec } from "./filters";
import type { SortSpec } from "./sort";

/**
 * What an Attendance row is, judged against the roster (spec #183, ticket
 * #184). The words are the glossary's: a No-show (_Tidak tap_), an Off-roster
 * tap (_Roster tidak cocok_), a Late tap (_Terlambat_). Defined here once and
 * read by the API's query, its export and the browser's badge.
 */
export const ATTENDANCE_STATUSES = [
  "no-show",
  "late",
  "off-roster",
  "unknown",
  "on-time",
] as const;
export type AttendanceStatus = (typeof ATTENDANCE_STATUSES)[number];

export const isAttendanceStatus = (value: string): value is AttendanceStatus =>
  (ATTENDANCE_STATUSES as readonly string[]).includes(value);

/**
 * Reading order, worst first: the shift with no tap leads, because it is the
 * only row here that can leave a unit without an operator at 05:30. "Unknown"
 * sits between the anomalies and a clean tap: nobody can fault the person, but
 * nobody has cleared them either.
 */
export const ATTENDANCE_STATUS_RANK: Record<AttendanceStatus, number> = {
  "no-show": 0,
  late: 1,
  "off-roster": 2,
  unknown: 3,
  "on-time": 4,
};

/** The two roster codes a shift is worked on. Any other code is a day off. */
export const ATTENDANCE_SHIFT_CODES = ["D", "N"] as const;
export type AttendanceShiftCode = (typeof ATTENDANCE_SHIFT_CODES)[number];

export const isAttendanceShiftCode = (
  value: string | null
): value is AttendanceShiftCode =>
  (ATTENDANCE_SHIFT_CODES as readonly (string | null)[]).includes(value);

/** What Roster narrows the list to: these codes, or everything but them. */
export type RosterNarrowing = {
  codes: AttendanceShiftCode[];
  negate: boolean;
};

/**
 * What a Roster filter asks for once its default, `now`, is the shift `desk`
 * (the one the site's clock puts the desk in: the API's `deskShift`), or null
 * when it does not narrow (`all`). `in.now` is the desk shift; `notin.now` is
 * everything but it. Nothing usable listed (`in.X`): the default, never an
 * unfiltered list. The API narrows the list by it and the browser names the
 * shift by it, so the two cannot read one URL differently.
 */
export function resolveRosterNarrowing(
  filter: Filter | undefined,
  desk: AttendanceShiftCode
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
        .map((v) => (v === "now" ? desk : v))
        .filter(isAttendanceShiftCode)
    ),
  ];
  if (!asked || !codes.length) return { codes: [desk], negate: false };
  return { codes, negate: asked.operator === "notin" };
}

/** The shifts a narrowing leaves in the list: `notin.D` leaves N. */
export const rosterShiftsShown = (
  narrowing: RosterNarrowing
): AttendanceShiftCode[] =>
  ATTENDANCE_SHIFT_CODES.filter(
    (code) => narrowing.codes.includes(code) !== narrowing.negate
  );

/**
 * The classification, as a rule over what a row holds. The API's SQL spells
 * the same `case` over its columns, and its tests hold the two together.
 *
 * - `firstInAt`: the arrival tap of the shift's own column; null is a no-show.
 * - `rosterCode`: the roster's code for the day; null is no roster at all,
 *   which is not an off-roster tap (two thirds of the taps come from NIKs the
 *   register does not hold, and flagging them would report a gap in our own
 *   records as the person's contradiction).
 * - `late`: at or after the shift's `finger-in` deadline; null when it cannot
 *   be judged (no `D`/`N` to judge against, or no deadline configured).
 */
export function attendanceStatusOf(row: {
  firstInAt: string | null;
  rosterCode: string | null;
  late: boolean | null;
}): AttendanceStatus {
  if (!row.firstInAt) return "no-show";
  if (row.late === true) return "late";
  if (row.rosterCode !== null && !isAttendanceShiftCode(row.rosterCode))
    return "off-roster";
  if (row.late === false) return "on-time";
  return "unknown";
}

/** The longest range Tanggal accepts, both ends counted. */
export const ATTENDANCE_MAX_RANGE_DAYS = 62;

/**
 * The filter fields of `GET /v1/attendance`, by query parameter, in the order
 * the menu lists them. Tanggal and Roster have a default and are always
 * applied: Tanggal is today (at most 62 days); Roster is the shift the desk is
 * asking about, which the API resolves from the site's clock, and `all` is the
 * explicit "every shift" (taps with no roster or a day-off code included).
 * Departemen, Jabatan and Perusahaan are register ids, Mesin a fingerprint
 * machine's id, matched on the address of the row's arrival tap.
 */
export const ATTENDANCE_FILTER_SPEC = {
  date: {
    type: "date",
    presets: ["today", "yesterday", "last.7", "last.30"],
    default: "today",
    maxRangeDays: ATTENDANCE_MAX_RANGE_DAYS,
  },
  roster: { type: "choice", default: "in.now" },
  status: { type: "choice" },
  department: { type: "choice" },
  position: { type: "choice" },
  company: { type: "choice" },
  machine: { type: "choice" },
} as const satisfies FilterSpec;

export type AttendanceFilterField = keyof typeof ATTENDANCE_FILTER_SPEC;

/**
 * The sortable columns of `GET /v1/attendance` (ADR-0012, column sort), by
 * `sort` value, each starting latest first: a tap's interesting end is the
 * late one. The default is the severity order and is never written. Rows with
 * no tap stay last under `in`, whichever way it points.
 */
export const ATTENDANCE_SORT_SPEC = {
  date: { first: "desc" },
  in: { first: "desc" },
} as const satisfies SortSpec;

export type AttendanceSortColumn = keyof typeof ATTENDANCE_SORT_SPEC;
