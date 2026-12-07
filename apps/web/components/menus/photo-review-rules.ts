/**
 * The pure rules of the photo review dialog (docs/plans/
 * employee-self-photo-upload.md): what counts as a reason for refusing, and who
 * comes up after a decision. There is no checklist: the SOP has no fixed
 * criteria, the admin only looks that the photo is not odd and is really them
 * (owner, 2026-12-07).
 */

/** The reason to send, or `null` when nothing is left once trimmed. */
export function cleanReason(raw: string): string | null {
  const reason = raw.trim();
  return reason === "" ? null : reason;
}

/**
 * Whom to show once `nik` has been decided: the person after them in the
 * queue, else the one before (the last was decided), else nobody.
 */
export function nextAfter(
  queue: readonly { nik: string }[],
  nik: string
): string | null {
  const at = queue.findIndex((item) => item.nik === nik);
  if (at === -1) return queue[0]?.nik ?? null;
  return queue[at + 1]?.nik ?? queue[at - 1]?.nik ?? null;
}
