import type { MasterKind } from "@universe/contracts";

import {
  apiFieldErrorsFor,
  firstInvalidFieldIn,
  type FormDeclaration,
  type FormError,
} from "@/lib/form-rules";

/**
 * The catalogue add/edit dialog's decision logic (ADR-0015), kept pure so the
 * dialog only wires it up: which fields a catalogue shows and in what order,
 * what is missing, and where an API refusal belongs.
 */

/** Every field any catalogue dialog can show. */
export type EntryField =
  "parent" | "name" | "code" | "description" | "fleet" | "unitKind";

/** What is wrong with one field: a required marker, a taken name, or the API's own words. */
export type EntryError = "required" | "taken" | { message: string };

export type EntryErrors = Partial<Record<EntryField, EntryError>>;

const WITH_DESCRIPTION: ReadonlySet<MasterKind> = new Set([
  "kelas-unit",
  "simper",
  "kode-simper",
  "departemen",
  "perusahaan",
  "jabatan",
]);

/** The catalogues whose entries hang off an owner, chosen on add only. */
const OWNED: ReadonlySet<MasterKind> = new Set(["departemen", "jabatan"]);

/** The fields a catalogue's dialog shows, in on-screen order. */
export function formFieldsFor(kind: MasterKind): readonly EntryField[] {
  if (kind === "jenis-unit") return ["name", "unitKind"];
  return [
    ...(OWNED.has(kind) ? (["parent"] as const) : []),
    "name",
    ...(kind === "perusahaan" ? (["code"] as const) : []),
    ...(WITH_DESCRIPTION.has(kind) ? (["description"] as const) : []),
    ...(kind === "jabatan" ? (["fleet"] as const) : []),
  ];
}

/** The name is required; a new owned entry also needs its owner (an edit cannot change it). */
export function validateEntry(
  kind: MasterKind,
  values: { name: string; parent: string },
  opts: { isNew: boolean }
): EntryErrors {
  const errors: EntryErrors = {};
  if (OWNED.has(kind) && opts.isNew && !values.parent)
    errors.parent = "required";
  if (!values.name.trim()) errors.name = "required";
  return errors;
}

const declarationFor = (kind: MasterKind): FormDeclaration<EntryField> => {
  const fields = formFieldsFor(kind);
  const apiFields: Record<string, EntryField> = {
    name: "name",
    description: "description",
    code: "code",
    fleetAllocation: "fleet",
    unitKind: "unitKind",
    companyId: "parent",
    departmentId: "parent",
  };
  return {
    order: fields,
    // Only what this catalogue renders; the rest is a toast.
    apiFields: Object.fromEntries(
      Object.entries(apiFields).filter(([, field]) => fields.includes(field))
    ),
    conflicts: { master_exists: "name" },
  };
};

/** Sorts an API refusal into the dialog's field errors and a toast message. */
export function apiFieldErrors(
  kind: MasterKind,
  error: unknown
): { fieldErrors: EntryErrors; formError: FormError | null } {
  return apiFieldErrorsFor(declarationFor(kind), error);
}

/** The first field with an error, in the catalogue's on-screen order. */
export function firstInvalidField(
  kind: MasterKind,
  errors: EntryErrors,
  focusable?: (key: EntryField) => boolean
): EntryField | null {
  return firstInvalidFieldIn(formFieldsFor(kind), errors, focusable);
}

export type { FormError };
