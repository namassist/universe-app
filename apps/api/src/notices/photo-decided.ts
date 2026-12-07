/**
 * An admin decided the profile photo a person sent from the phone
 * (docs/plans/employee-self-photo-upload.md; kinds `photo-approved` and
 * `photo-rejected`).
 *
 * One notice per decision: the key carries the submission, so approving it
 * twice (a double tap) tells the person once.
 */

import { localDate } from "../scheduler";
import type { PushSender } from "../person-notify";
import { announce, type Announced } from "./announce";

export type PhotoDecision =
  { approved: true } | { approved: false; reason: string };

export function announcePhotoDecision(
  employeeId: string,
  submissionId: string,
  decision: PhotoDecision,
  now = new Date(),
  sender?: PushSender
): Promise<Announced> {
  const base = {
    employeeId,
    date: localDate(now),
    shift: null,
    availableAt: now,
  };
  return announce(
    [
      decision.approved
        ? {
            ...base,
            kind: "photo-approved" as const,
            params: {},
            dedupeKey: `${employeeId}|photo-approved|${submissionId}`,
          }
        : {
            ...base,
            kind: "photo-rejected" as const,
            params: { reason: decision.reason },
            dedupeKey: `${employeeId}|photo-rejected|${submissionId}`,
          },
    ],
    { now, sender }
  );
}
