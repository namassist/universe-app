/**
 * A profile photo an employee submits from the phone (docs/plans/
 * employee-self-photo-upload.md). It is not the official photo until an admin
 * has checked it against the SOP (for example, the company uniform).
 *
 * - `pending` — waiting for an admin. At most one per employee.
 * - `approved` — became the employee's official photo.
 * - `rejected` — an admin refused it, with a reason the employee is shown.
 */
export const PHOTO_SUBMISSION_STATUSES = [
  "pending",
  "approved",
  "rejected",
] as const;
export type PhotoSubmissionStatus = (typeof PHOTO_SUBMISSION_STATUSES)[number];

/** Longest reason an admin may give for a rejection. */
export const PHOTO_REJECT_REASON_MAX = 300;
