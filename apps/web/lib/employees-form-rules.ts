import { isEmployeeEmail } from "@universe/contracts";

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

/** The body's field names, as the API reports them, to the form's fields. */
const API_FIELDS: Record<string, FieldKey> = {
  name: "nama",
  nik: "nik",
  email: "email",
  companyId: "companyId",
  departmentId: "departmentId",
  positionId: "positionId",
};

/** An error that belongs to no field; `message` is the API's, when it gave one. */
export type FormError = { message: string | null };

const asRecord = (value: unknown): Record<string, unknown> | null =>
  typeof value === "object" && value !== null
    ? (value as Record<string, unknown>)
    : null;

/**
 * Sorts an API refusal (an Eden error: `{ status, value }`) or a thrown error
 * into field errors and a form-level error.
 *
 * - 422 `validation_failed`: each `issues[].field` the form renders lands on
 *   that field; any issue it does not render makes the form-level error.
 * - 409 `employee_exists`: NIK is taken.
 * - Anything else (403, 5xx, a request that never arrived): form-level.
 */
export function apiFieldErrors(error: unknown): {
  fieldErrors: FieldErrors;
  formError: FormError | null;
} {
  const e = asRecord(error);
  const value = asRecord(e?.value);
  // Only an API body (it carries a `code`) has a message worth showing; the
  // client library wraps a failed fetch as an error whose text is the browser's
  // own ("Failed to fetch"), which the component replaces with its own.
  const message =
    typeof value?.code === "string" && typeof value.message === "string"
      ? value.message
      : null;

  if (e?.status === 409 && value?.code === "employee_exists")
    return { fieldErrors: { nik: "taken" }, formError: null };

  if (e?.status === 422 && value?.code === "validation_failed") {
    const fieldErrors: FieldErrors = {};
    let unmapped = false;
    const issues = Array.isArray(value.issues) ? value.issues : [];
    for (const raw of issues) {
      const issue = asRecord(raw);
      const field =
        typeof issue?.field === "string" ? API_FIELDS[issue.field] : undefined;
      if (field && typeof issue?.message === "string")
        fieldErrors[field] ??= { message: issue.message };
      else unmapped = true;
    }
    // An empty issue list says nothing about any field, so it is form-level too.
    return {
      fieldErrors,
      formError: unmapped || issues.length === 0 ? { message } : null,
    };
  }

  return { fieldErrors: {}, formError: { message } };
}

/**
 * The first field with an error, in on-screen order. `focusable` narrows it to
 * the fields that can take focus: a disabled control ignores `focus()`.
 */
export function firstInvalidField(
  errors: FieldErrors,
  focusable: (key: FieldKey) => boolean = () => true
): FieldKey | null {
  return (
    FIELD_ORDER.find((key) => errors[key] !== undefined && focusable(key)) ??
    null
  );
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

/**
 * The register address an add may return to, or the register itself.
 *
 * `returnTo` arrives in the URL, so it is untrusted: only a same-origin path
 * that is exactly `/employees`, with at most a query string, is accepted.
 * Absolute and protocol-relative URLs, backslashes (browsers read `\` as `/`),
 * control characters, dot segments and every other path fall back, as does
 * anything that is not a single string. A fragment is dropped.
 */
export function safeReturnTo(raw: unknown): string {
  if (typeof raw !== "string") return REGISTER_PATH;

  if (/[\\\u0000-\u001f\u007f]/.test(raw)) return REGISTER_PATH;
  if (!raw.startsWith(REGISTER_PATH)) return REGISTER_PATH;
  const rest = raw.slice(REGISTER_PATH.length);
  if (rest !== "" && rest[0] !== "?" && rest[0] !== "#") return REGISTER_PATH;
  const url = new URL(raw, "http://register.invalid");
  if (
    url.origin !== "http://register.invalid" ||
    url.pathname !== REGISTER_PATH
  )
    return REGISTER_PATH;
  return `${REGISTER_PATH}${url.search === "?" ? "" : url.search}`;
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
