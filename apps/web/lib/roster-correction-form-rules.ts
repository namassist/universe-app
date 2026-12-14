import { firstInvalidFieldIn, safeReturnPath } from "@/lib/form-rules";

/**
 * The new-correction form's decision logic (ADR-0015), kept pure so the
 * component only wires it up. The form keeps its batch flow: one date, several
 * people, a review, save all or nothing. Only the page rules are shared.
 */

/** The correction list this form returns to. */
export const ROSTER_CORRECTION_PATH = "/roster-correction";

/**
 * Where a save or Kembali goes: the list as it was left (its own path with the
 * query) or the bare list, through the shared safe-return function.
 */
export const rosterCorrectionReturnTo = (raw: unknown) =>
  safeReturnPath(ROSTER_CORRECTION_PATH, raw);

/** The entry fields Tambah can mark, in on-screen order. */
export const ENTRY_FIELD_ORDER = ["person", "reason"] as const;

export type EntryField = (typeof ENTRY_FIELD_ORDER)[number];

export type EntryErrors = Partial<
  Record<EntryField, "required" | "duplicate" | "short">
>;

/** The shortest reason the API accepts (after trimming). */
export const MIN_REASON_LENGTH = 3;

/**
 * What Tambah refuses: no person chosen, a person already in the batch, a
 * reason shorter than three characters. Each lands on its own field.
 */
export function validateEntry(input: {
  personNik: string | null;
  batchNiks: readonly string[];
  reason: string;
}): EntryErrors {
  const errors: EntryErrors = {};
  if (!input.personNik) errors.person = "required";
  else if (input.batchNiks.includes(input.personNik))
    errors.person = "duplicate";
  if (input.reason.trim().length < MIN_REASON_LENGTH) errors.reason = "short";
  return errors;
}

/** The first refused entry field in on-screen order. */
export const firstInvalidEntryField = (
  errors: EntryErrors,
  focusable?: (key: EntryField) => boolean
) => firstInvalidFieldIn(ENTRY_FIELD_ORDER, errors, focusable);

/**
 * Work that a refresh or a closed tab would lose: entries in the batch, or an
 * entry field holding a person or a reason.
 */
export const isBatchDirty = (input: {
  entryCount: number;
  hasPerson: boolean;
  reason: string;
}): boolean =>
  input.entryCount > 0 || input.hasPerson || input.reason.trim() !== "";

/** The site's calendar date at `now`, in the machine's local time. */
export function siteToday(now: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/**
 * The API names a refused entry by index (`entries.3.code`): a submission of
 * twelve comes back as rows that each say what is wrong with them.
 */
export function issuesByEntry(error: unknown): Map<number, string> {
  const byEntry = new Map<number, string>();
  const issues = (error as { value?: { issues?: unknown } })?.value?.issues;
  if (!Array.isArray(issues)) return byEntry;
  for (const raw of issues) {
    const issue = raw as { field?: unknown; message?: unknown };
    if (typeof issue.field !== "string" || typeof issue.message !== "string")
      continue;
    const match = /^entries\.(\d+)\./.exec(issue.field);
    if (match) byEntry.set(Number(match[1]), issue.message);
  }
  return byEntry;
}
