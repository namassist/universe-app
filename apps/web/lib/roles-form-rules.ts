import {
  apiFieldErrorsFor,
  firstInvalidFieldIn,
  type FormDeclaration,
  type FormError,
} from "@/lib/form-rules";
import type { RoleRow } from "@/lib/queries/roles";
import { ROLE_LIST_PATH, roleReturnTo } from "@/lib/roles-url-state";
import {
  emptyPerms,
  permsFromApi,
  permsToApi,
  type MenuSlug,
  type UmPerm,
  type UmScope,
} from "@/lib/um-data";

/**
 * The add/edit role form's decision logic (ADR-0015), kept pure so the
 * component only wires it up: which fields exist and in what order, what is
 * missing, where an API refusal belongs, and what the form sends.
 */

/** The fields the form can mark, in on-screen order. The matrix cannot be wrong. */
export const FIELD_ORDER = ["name", "description", "scope"] as const;

export type FieldKey = (typeof FIELD_ORDER)[number];

/** Everything the form holds. */
export type RoleFormValues = {
  name: string;
  description: string;
  scope: UmScope;
  perms: Record<MenuSlug, UmPerm>;
};

/** The blank add form: no name, the narrowest scope, no menu granted. */
export const EMPTY_ROLE_FORM: RoleFormValues = {
  name: "",
  description: "",
  scope: "self",
  perms: emptyPerms(),
};

/** What is wrong with one field: a required marker, a taken name, or the API's own words. */
export type FieldError = "required" | "taken" | { message: string };

export type FieldErrors = Partial<Record<FieldKey, FieldError>>;

/** Only the name is required: a role may have no description and no grants. */
export function validateFields(values: RoleFormValues): FieldErrors {
  return values.name.trim() ? {} : { name: "required" };
}

/** What the role form declares for the shared form rules. */
const ROLE_FORM: FormDeclaration<FieldKey> = {
  order: FIELD_ORDER,
  // The API names its body fields as the form does. A refusal on `permissions`
  // is not a field of its own, so it stays a toast.
  apiFields: Object.fromEntries(FIELD_ORDER.map((key) => [key, key])) as Record<
    string,
    FieldKey
  >,
  conflicts: { role_exists: "name" },
};

/**
 * Refusals the API codes itself rather than as a validation issue, and the
 * field each belongs to. They keep the API's message: the comma one is a 422,
 * and the scope one names how many accounts hold the role without a NIK.
 */
const CODED_FIELDS: Record<string, FieldKey> = {
  role_name_comma: "name",
  scope_unsatisfiable: "scope",
};

export type { FormError };

/** Sorts an API refusal into the role form's field errors (see the core). */
export function apiFieldErrors(error: unknown): {
  fieldErrors: FieldErrors;
  formError: FormError | null;
} {
  const value = (error as { value?: { code?: unknown; message?: unknown } })
    ?.value;
  const code = typeof value?.code === "string" ? value.code : null;
  if (
    code &&
    Object.hasOwn(CODED_FIELDS, code) &&
    typeof value?.message === "string"
  )
    return {
      fieldErrors: { [CODED_FIELDS[code]!]: { message: value.message } },
      formError: null,
    };
  return apiFieldErrorsFor(ROLE_FORM, error);
}

/** The first field with an error, in on-screen order. */
export function firstInvalidField(
  errors: FieldErrors,
  focusable: (key: FieldKey) => boolean = () => true
): FieldKey | null {
  return firstInvalidFieldIn(FIELD_ORDER, errors, focusable);
}

/** The record's values as the form holds them, every menu present. */
export function roleFormValues(
  record: Pick<RoleRow, "name" | "description" | "scope" | "permissions">
): RoleFormValues {
  return {
    name: record.name,
    description: record.description,
    scope: record.scope,
    perms: permsFromApi(record.permissions),
  };
}

/** What a save sends: trimmed text and only the real grants. */
export function roleBody(values: RoleFormValues) {
  return {
    name: values.name.trim(),
    description: values.description.trim(),
    scope: values.scope,
    permissions: permsToApi(values.perms),
  };
}

/** The list address a save, Cancel or Kembali may return to, or the list itself. */
export const safeReturnTo = roleReturnTo;

/** The add page's address, carrying the list view the admin is leaving. */
export function addRoleHref(listUrl: string): string {
  return `${ROLE_LIST_PATH}/new?returnTo=${encodeURIComponent(listUrl)}`;
}

/** The edit page's address, carrying the list view the admin is leaving. */
export function editRoleHref(id: string, listUrl: string): string {
  return `${ROLE_LIST_PATH}/${encodeURIComponent(id)}/edit?returnTo=${encodeURIComponent(listUrl)}`;
}
