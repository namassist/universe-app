import type { UnitStatus } from "@universe/contracts";

import {
  apiFieldErrorsFor,
  firstInvalidFieldIn,
  type FormDeclaration,
  type FormError,
} from "@/lib/form-rules";

/**
 * The Ubah Status dialog's decision logic (ADR-0015), kept pure so the dialog
 * only wires it up: which fields exist and in what order, what is wrong before
 * a request, where an API refusal belongs, and what the dialog sends.
 */

/** The fields the dialog can mark, in on-screen order. */
export const FIELD_ORDER = ["status", "reason"] as const;

export type FieldKey = (typeof FIELD_ORDER)[number];

/** Everything the dialog holds. */
export type StatusFormValues = { status: UnitStatus; reason: string };

/** What is wrong with one field: a marker of our own, or the API's words. */
export type FieldError = "required" | "unchanged" | { message: string };

export type FieldErrors = Partial<Record<FieldKey, FieldError>>;

/**
 * `current` is the status the unit has: the history only records real changes,
 * so choosing it again is refused like a blank reason is.
 */
export function validateStatusChange(
  values: StatusFormValues,
  current: UnitStatus
): FieldErrors {
  const errors: FieldErrors = {};
  if (values.status === current) errors.status = "unchanged";
  if (!values.reason.trim()) errors.reason = "required";
  return errors;
}

/** What the dialog declares for the shared form rules. */
const STATUS_FORM: FormDeclaration<FieldKey> = {
  order: FIELD_ORDER,
  // The API names its body fields as the dialog does.
  apiFields: Object.fromEntries(FIELD_ORDER.map((key) => [key, key])) as Record<
    string,
    FieldKey
  >,
  conflicts: {},
  refusals: { status_unchanged: "status" },
};

export type { FormError };

/** Sorts an API refusal into the dialog's field errors (see the core). */
export function apiFieldErrors(error: unknown): {
  fieldErrors: FieldErrors;
  formError: FormError | null;
} {
  // The dialog declares no 409, so the core never answers "taken".
  return apiFieldErrorsFor(STATUS_FORM, error) as {
    fieldErrors: FieldErrors;
    formError: FormError | null;
  };
}

/** The first field with an error, in on-screen order. */
export function firstInvalidField(errors: FieldErrors): FieldKey | null {
  return firstInvalidFieldIn(FIELD_ORDER, errors);
}

/** What a save sends. */
export function statusBody(values: StatusFormValues): StatusFormValues {
  return { status: values.status, reason: values.reason.trim() };
}
