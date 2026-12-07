/**
 * In-app notifications: what the application tells the people who run it.
 *
 * **Kinds and parameters, never sentences.** A notification stores what
 * happened and the few facts about it; the wording is the client's, in the
 * language that client is set to. Two reasons. Writing English copy into the
 * API to satisfy a language toggle puts presentation in the wrong layer — and
 * a stored "5 menit lalu" is a lie by the time anybody reads it, whereas a
 * timestamp stays true and the browser can say how long ago that was.
 *
 * **Never the raw error text.** A driver's own message routinely carries a
 * connection string, and a notification persists and is read again later by
 * whoever can see the page. So a failure names a cause from the closed list
 * below and the detail stays in the server log, where reading it already
 * requires access to the server.
 */

export const NOTIFICATION_KINDS = [
  "allocation-generated",
  "allocation-failed",
  "device-log-sizes",
  /* The test slip sent to every booth printer when the first finger opens:
     `{ shift, total, sent, failed: machineName[] }`. */
  "printer-test",
] as const;
export type NotificationKind = (typeof NOTIFICATION_KINDS)[number];

/** How loudly a notification presents itself. Presentation, not meaning. */
export const NOTIFICATION_TONES = [
  "info",
  "success",
  "warning",
  "danger",
] as const;
export type NotificationTone = (typeof NOTIFICATION_TONES)[number];

/**
 * Why a board could not be built — every reason the engine can actually give.
 *
 * The first three are misconfiguration and name the stage to go and fix. The
 * fourth is everything else: a thrown error, whose text belongs in the log and
 * not on a screen. It says where to look rather than what happened, which is
 * the honest thing to put in front of somebody who cannot act on the detail
 * anyway.
 */
export const ALLOCATION_FAILURES = [
  "no-shift",
  "no-finger-deadline",
  "no-ftw-deadline",
  "unexpected",
] as const;
export type AllocationFailure = (typeof ALLOCATION_FAILURES)[number];

export function isAllocationFailure(value: string): value is AllocationFailure {
  return (ALLOCATION_FAILURES as readonly string[]).includes(value);
}

/**
 * Which end of the muster a machine-size report describes.
 *
 * The machines are shared, and other services' record of the site's attendance
 * depends on their logs surviving. Reporting how much each machine was holding
 * when our collection started, and again when it stopped, is how a count that
 * fell in between becomes visible without watching continuously — and how the
 * question "what did you do to this machine" is answered with numbers from
 * both ends rather than a denial.
 */
export const DEVICE_REPORT_MOMENTS = ["start", "end"] as const;
export type DeviceReportMoment = (typeof DEVICE_REPORT_MOMENTS)[number];

/**
 * A person's own notices (docs/prd.md, Mobile app → Notifications on the
 * phone). Unlike the kinds above, which are one shared row read by whoever
 * runs the muster, each of these is addressed to a single employee and
 * delivered to their phone. Facts only, as above; the params of each kind are
 * the types below.
 *
 * - `seat-assigned` — `{ unit, area, bus, fleet }` for the shift. A holder is
 *   told when the board is built, a spare at `finger-second`, as the slip is.
 * - `seat-removed` — `{ unit, cause }`: the seat the app was showing no
 *   longer holds, because the board was built again (`regenerated`) or a hand
 *   placement gave the unit to somebody else or cleared it (`manual`). Rows
 *   written before `cause` existed carry `{ unit }` alone.
 * - `plan-changed` — the person's standing PLAN pairing changed. No shift.
 * - `plan-reminder` — the evening before: what the PLAN says for the person's
 *   next shift. Never final; the board decides at `spare-validate`.
 * - `simper-expiring` — the person's SIMPER runs out in 30, 7, 3 or 1 days.
 *   No shift.
 * - `roster-changed` — a roster correction changed days still ahead. No shift.
 * - `finger-open` — the first finger of the person's shift has opened.
 * - `board-built`, `board-failed` — to the Pengawas Lapangan only: the
 *   shift's board was built, or could not be.
 * - `photo-approved`, `photo-rejected` — an admin decided the profile photo
 *   the person submitted from the phone. No shift. A rejection carries the
 *   reason the admin wrote.
 */
export const SEAT_REMOVED_CAUSES = ["regenerated", "manual"] as const;
export type SeatRemovedCause = (typeof SEAT_REMOVED_CAUSES)[number];

export const PERSON_NOTIFICATION_KINDS = [
  "seat-assigned",
  "seat-removed",
  "plan-changed",
  "plan-reminder",
  "simper-expiring",
  "roster-changed",
  "finger-open",
  "board-built",
  "board-failed",
  "photo-approved",
  "photo-rejected",
] as const;
export type PersonNotificationKind = (typeof PERSON_NOTIFICATION_KINDS)[number];

/** The kinds that are about a seat on one shift's board. */
export const SEAT_NOTIFICATION_KINDS = [
  "seat-assigned",
  "seat-removed",
] as const satisfies readonly PersonNotificationKind[];

export type SeatAssignedParams = {
  unit: string;
  area: string | null;
  bus: string | null;
  fleet: string | null;
};
export type SeatRemovedParams = { unit: string; cause?: SeatRemovedCause };

/** Which PLAN write moved the pairing (the PLAN history's own sources). */
export const PLAN_CHANGE_SOURCES = ["board", "reset", "generate"] as const;
export type PlanChangeSource = (typeof PLAN_CHANGE_SOURCES)[number];
/** Unit codes, net of the write: a unit both released and assigned is neither. */
export type PlanChangedParams = {
  assigned: string[];
  released: string[];
  source: PlanChangeSource;
};

/** `holder` names the unit the PLAN gives them; `spare` has none (`unit` null). */
export const PLAN_REMINDER_ROLES = ["holder", "spare"] as const;
export type PlanReminderRole = (typeof PLAN_REMINDER_ROLES)[number];
export type PlanReminderParams = {
  role: PlanReminderRole;
  unit: string | null;
};

/**
 * The marks before a SIMPER expires at which the person is told (owner,
 * 2026-12-04). Each is told once per expiry date; a sweep that missed the
 * day a mark was reached tells it on the next one.
 */
export const SIMPER_WARNING_DAYS = [30, 7, 3, 1] as const;
export type SimperWarningDays = (typeof SIMPER_WARNING_DAYS)[number];
export type SimperExpiringParams = {
  /** `YYYY-MM-DD`. */
  expires: string;
  /** Whole days left when the person was told: the mark, or fewer. */
  days: number;
};

/** A day's code before and after; null where the day had no code. */
export type RosterChange = {
  date: string;
  from: string | null;
  to: string | null;
};
export type RosterChangedParams = { changes: RosterChange[] };

export type FingerOpenParams = Record<string, never>;

export type BoardBuiltParams = {
  crewed: number;
  units: number;
  spares: number;
  /** Codes of the units left without an operator. */
  uncrewed: string[];
};
export type BoardFailedParams = { reason: AllocationFailure };

export type PhotoApprovedParams = Record<string, never>;
export type PhotoRejectedParams = { reason: string };

export type PersonNotificationParams = {
  "seat-assigned": SeatAssignedParams;
  "seat-removed": SeatRemovedParams;
  "plan-changed": PlanChangedParams;
  "plan-reminder": PlanReminderParams;
  "simper-expiring": SimperExpiringParams;
  "roster-changed": RosterChangedParams;
  "finger-open": FingerOpenParams;
  "board-built": BoardBuiltParams;
  "board-failed": BoardFailedParams;
  "photo-approved": PhotoApprovedParams;
  "photo-rejected": PhotoRejectedParams;
};

/** Where a phone receives a push. Both go through FCM, which forwards to APNs. */
export const PUSH_PLATFORMS = ["android", "ios"] as const;
export type PushPlatform = (typeof PUSH_PLATFORMS)[number];
