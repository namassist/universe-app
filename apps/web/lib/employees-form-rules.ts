import { isEmployeeEmail } from "@universe/contracts";

import {
  apiFieldErrorsFor,
  firstInvalidFieldIn,
  safeReturnPath,
  type FormDeclaration,
  type FormError,
} from "@/lib/form-rules";

/**
 * The add/edit employee form's decision logic, kept pure so the component only
 * wires it up. Three questions live here: is the form complete, which field
 * does an API refusal belong to, and which field is first on screen.
 */

/** The fields the form can mark, in on-screen order. */
export const FIELD_ORDER = [
  "nama",
  "nik",
  "email",
  "companyId",
  "departmentId",
  "positionId",
] as const;

export type FieldKey = (typeof FIELD_ORDER)[number];

/** The values validation reads. */
export type FormValues = Record<FieldKey, string>;

/**
 * What is wrong with one field. A key the component translates, or the API's
 * own message for a rule only the server knows.
 */
export type FieldError = "required" | "email" | "taken" | { message: string };

export type FieldErrors = Partial<Record<FieldKey, FieldError>>;

/**
 * Required: name, NIK (add only), company, department, position. Email may be
 * empty, otherwise a company address.
 *
 * A department-scoped caller does not choose company and department: the API
 * resolves them from the caller's own record, so `effective` (that record's
 * values) is read instead of the editable fields, which may be stale or empty.
 */
export function validateFields(
  values: FormValues,
  opts: {
    isNew: boolean;
    scoped: boolean;
    effective: { companyId: string; departmentId: string };
  }
): FieldErrors {
  const errors: FieldErrors = {};
  const companyId = opts.scoped ? opts.effective.companyId : values.companyId;
  const departmentId = opts.scoped
    ? opts.effective.departmentId
    : values.departmentId;
  if (!values.nama.trim()) errors.nama = "required";
  if (opts.isNew && !values.nik.trim()) errors.nik = "required";
  const email = values.email.trim();
  if (email !== "" && !isEmployeeEmail(email)) errors.email = "email";
  if (!companyId) errors.companyId = "required";
  if (!departmentId) errors.departmentId = "required";
  if (!values.positionId) errors.positionId = "required";
  return errors;
}

/** What the employee form declares for the shared form rules. */
const EMPLOYEE_FORM: FormDeclaration<FieldKey> = {
  order: FIELD_ORDER,
  apiFields: {
    name: "nama",
    nik: "nik",
    email: "email",
    companyId: "companyId",
    departmentId: "departmentId",
    positionId: "positionId",
  },
  conflicts: { employee_exists: "nik" },
};

export type { FormError };

/** Sorts an API refusal into the employee form's field errors (see the core). */
export function apiFieldErrors(error: unknown): {
  fieldErrors: FieldErrors;
  formError: FormError | null;
} {
  return apiFieldErrorsFor(EMPLOYEE_FORM, error);
}

/** The first field with an error, in on-screen order. */
export function firstInvalidField(
  errors: FieldErrors,
  focusable: (key: FieldKey) => boolean = () => true
): FieldKey | null {
  return firstInvalidFieldIn(FIELD_ORDER, errors, focusable);
}

/**
 * What a searchable picker is given: the entries still on offer, and the label
 * for the current choice. The label falls back to the name the record holds, so
 * a retired entry still reads as itself without being offered again.
 */
export function pickerOptions(
  items: readonly { id: string; name: string }[],
  value = "",
  held?: { id: string; name: string } | null
): {
  options: { value: string; label: string }[];
  valueLabel: string | undefined;
} {
  return {
    options: items.map((i) => ({ value: i.id, label: i.name })),
    valueLabel:
      items.find((i) => i.id === value)?.name ??
      (held && value && held.id === value ? held.name : undefined),
  };
}

/** Where a saved add returns to when no valid address was carried. */
export const REGISTER_PATH = "/employees";

/** The register address an add may return to, or the register itself. */
export function safeReturnTo(raw: unknown): string {
  return safeReturnPath(REGISTER_PATH, raw);
}

/** The add page's address, carrying the register view the admin is leaving. */
export function addEmployeeHref(registerUrl: string): string {
  return `${REGISTER_PATH}/new?returnTo=${encodeURIComponent(registerUrl)}`;
}

/**
 * The form after "Simpan & tambah lagi": the blank form, keeping only the
 * Company and Department just used, since a batch of new hires usually shares
 * them. Everything else, status included, goes back to the blank form's value.
 */
export function nextEmployeeForm<
  T extends { companyId: string; departmentId: string },
>(saved: T, blank: T): T {
  return {
    ...blank,
    companyId: saved.companyId,
    departmentId: saved.departmentId,
  };
}
