import { ACCOUNT_LIST_PATH, accountReturnTo } from "@/lib/accounts-url-state";
import {
  apiFieldErrorsFor,
  firstInvalidFieldIn,
  type FormDeclaration,
  type FormError,
} from "@/lib/form-rules";

/**
 * The add/edit account form's decision logic (ADR-0015), kept pure so the
 * component only wires it up: which fields exist and in what order, what is
 * missing, where an API refusal belongs, and how ticking a role moves the
 * default.
 */

/** The fields the form can mark, in on-screen order. */
export const FIELD_ORDER = [
  "name",
  "email",
  "nik",
  /** The role checklist, as one group. */
  "roleIds",
  /** The default-role picker, shown once two or more roles are ticked. */
  "roleId",
  "active",
] as const;

export type FieldKey = (typeof FIELD_ORDER)[number];

/** Everything the form holds. `roleId` is the default among `roleIds`. */
export type AccountFormValues = {
  name: string;
  email: string;
  nik: string;
  roleIds: string[];
  roleId: string;
  active: boolean;
};

/** A new account: nothing chosen, and in particular no role ticked. */
export const EMPTY_ACCOUNT_FORM: AccountFormValues = {
  name: "",
  email: "",
  nik: "",
  roleIds: [],
  roleId: "",
  active: true,
};

/**
 * What is wrong with one field: a required marker, "neither Email nor NIK", a
 * taken identifier, or the API's own words.
 */
export type FieldError =
  "required" | "identifier" | "taken" | { message: string };

export type FieldErrors = Partial<Record<FieldKey, FieldError>>;

/** The account as the API serves it, as far as the form needs it. */
type AccountRecord = {
  name: string;
  email: string | null;
  nik: string | null;
  roleId: string;
  roles: readonly { id: string; name: string; scope: string }[];
  active: boolean;
};

/** The record's values as the form holds them. */
export function accountFormValues(record: AccountRecord): AccountFormValues {
  return {
    name: record.name,
    email: record.email ?? "",
    nik: record.nik ?? "",
    roleIds: record.roles.map((r) => r.id),
    roleId: record.roleId,
    active: record.active,
  };
}

/**
 * Nama, a role, and one way to sign in are required. An account is credentialed
 * by Email or NIK: when both are empty both are marked, and Email, being first,
 * is the one focused. The default role must be one of the ticked roles (the
 * form keeps it so; this is the guard behind it).
 */
export function validateFields(values: AccountFormValues): FieldErrors {
  const errors: FieldErrors = {};
  if (!values.name.trim()) errors.name = "required";
  if (!values.email.trim() && !values.nik.trim()) {
    errors.email = "identifier";
    errors.nik = "identifier";
  }
  if (!values.roleIds.length) errors.roleIds = "required";
  else if (!values.roleIds.includes(values.roleId)) errors.roleId = "required";
  return errors;
}

/**
 * Ticks or unticks a role. Roles keep the order they were ticked in; the first
 * role ticked is the default, and unticking the default hands it to the first
 * role still held, so the account always has a default it holds.
 */
export function toggleRole(
  values: AccountFormValues,
  roleId: string,
  on: boolean
): AccountFormValues {
  const roleIds = on
    ? [...values.roleIds.filter((id) => id !== roleId), roleId]
    : values.roleIds.filter((id) => id !== roleId);
  return {
    ...values,
    roleIds,
    roleId: roleIds.includes(values.roleId)
      ? values.roleId
      : (roleIds[0] ?? ""),
  };
}

/** What the account form declares for the shared form rules. */
const ACCOUNT_FORM: FormDeclaration<FieldKey> = {
  order: FIELD_ORDER,
  // The API names its body fields as the form does.
  apiFields: Object.fromEntries(FIELD_ORDER.map((key) => [key, key])) as Record<
    string,
    FieldKey
  >,
  conflicts: { email_taken: "email", nik_taken: "nik" },
};

/**
 * The refusals that carry their own code and name fields the shared mapping
 * does not place: the 422s the account routes answer with a code of their own
 * and the 409s that guard the account's access. Each lands on its fields with
 * the API's own words.
 */
const CODED_REFUSALS: Record<string, readonly FieldKey[]> = {
  identifier_required: ["email", "nik"],
  nik_not_registered: ["nik"],
  scope_requires_nik: ["nik"],
  role_not_found: ["roleIds"],
  default_role_not_held: ["roleId"],
  last_roles_admin: ["roleIds"],
  own_account: ["active"],
};

export type { FormError };

/** Sorts an API refusal into the account form's field errors (see the core). */
export function apiFieldErrors(error: unknown): {
  fieldErrors: FieldErrors;
  formError: FormError | null;
} {
  const e = error as { status?: unknown; value?: unknown } | null;
  const value = e?.value as { code?: unknown; message?: unknown } | undefined;
  if (
    (e?.status === 409 || e?.status === 422) &&
    typeof value?.code === "string" &&
    Object.hasOwn(CODED_REFUSALS, value.code)
  ) {
    const message = typeof value.message === "string" ? value.message : "";
    const fieldErrors: FieldErrors = {};
    for (const field of CODED_REFUSALS[value.code]!)
      fieldErrors[field] = { message };
    return { fieldErrors, formError: null };
  }
  return apiFieldErrorsFor(ACCOUNT_FORM, error);
}

/** The first field with an error, in on-screen order. */
export function firstInvalidField(
  errors: FieldErrors,
  focusable: (key: FieldKey) => boolean = () => true
): FieldKey | null {
  return firstInvalidFieldIn(FIELD_ORDER, errors, focusable);
}

/** The list address a save or Cancel may return to, or the bare list. */
export const safeReturnTo = accountReturnTo;

/** The add page's address, carrying the list view the admin is leaving. */
export function addAccountHref(listUrl: string): string {
  return `${ACCOUNT_LIST_PATH}/new?returnTo=${encodeURIComponent(listUrl)}`;
}

/** The edit page's address, carrying the list view the admin is leaving. */
export function editAccountHref(id: string, listUrl: string): string {
  return `${ACCOUNT_LIST_PATH}/${encodeURIComponent(id)}/edit?returnTo=${encodeURIComponent(listUrl)}`;
}
