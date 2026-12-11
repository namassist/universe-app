import {
  apiFieldErrorsFor,
  firstInvalidFieldIn,
  type FormDeclaration,
  type FormError,
} from "@/lib/form-rules";
import { UNIT_REGISTER_PATH, unitReturnTo } from "@/lib/units-url-state";

/**
 * The add/edit unit form's decision logic (ADR-0015), kept pure so the
 * component only wires it up: which fields exist and in what order, what is
 * missing, where an API refusal belongs, and what "Simpan & tambah lagi" keeps.
 */

/** The catalogues behind the register's filters and the form's pickers. */
export const UNIT_CATALOGUES = [
  "kelas-unit",
  "jenis-unit",
  "model-unit",
  "merk-unit",
  "kode-simper",
  "departemen",
] as const;

/** The fields the form can mark, in on-screen order. */
export const FIELD_ORDER = [
  "code",
  "classId",
  "typeId",
  "modelId",
  "brandId",
  "simperCodeId",
  "departmentId",
  "serial",
  "engineBrand",
  "description",
] as const;

export type FieldKey = (typeof FIELD_ORDER)[number];

/** Everything the form holds. Catalogue choices are ids; "" means none. */
export type UnitFormValues = Record<FieldKey, string> & {
  ftw: boolean;
  active: boolean;
};

/** The blank add form: nothing chosen, FTW off, active on. */
export const EMPTY_UNIT_FORM: UnitFormValues = {
  code: "",
  classId: "",
  typeId: "",
  modelId: "",
  brandId: "",
  simperCodeId: "",
  departmentId: "",
  serial: "",
  engineBrand: "",
  description: "",
  ftw: false,
  active: true,
};

/** What is wrong with one field: a required marker, a taken code, or the API's own words. */
export type FieldError = "required" | "taken" | { message: string };

export type FieldErrors = Partial<Record<FieldKey, FieldError>>;

/** The fields without which a unit cannot be saved. */
const REQUIRED = ["code", "classId", "typeId", "modelId", "brandId"] as const;

/**
 * Kode, Kelas, Jenis, Model and Merk are required. Kode SIMPER and Departemen
 * stay optional: an empty Departemen is a company-wide (Global) unit.
 */
export function validateFields(values: UnitFormValues): FieldErrors {
  const errors: FieldErrors = {};
  for (const key of REQUIRED) if (!values[key].trim()) errors[key] = "required";
  return errors;
}

/** What the unit form declares for the shared form rules. */
const UNIT_FORM: FormDeclaration<FieldKey> = {
  order: FIELD_ORDER,
  // The API names its body fields as the form does.
  apiFields: Object.fromEntries(FIELD_ORDER.map((key) => [key, key])) as Record<
    string,
    FieldKey
  >,
  conflicts: { unit_exists: "code" },
};

export type { FormError };

/** Sorts an API refusal into the unit form's field errors (see the core). */
export function apiFieldErrors(error: unknown): {
  fieldErrors: FieldErrors;
  formError: FormError | null;
} {
  return apiFieldErrorsFor(UNIT_FORM, error);
}

/** The first field with an error, in on-screen order. */
export function firstInvalidField(
  errors: FieldErrors,
  focusable: (key: FieldKey) => boolean = () => true
): FieldKey | null {
  return firstInvalidFieldIn(FIELD_ORDER, errors, focusable);
}

/**
 * The form after "Simpan & tambah lagi": a batch of units usually shares class,
 * type, model, brand, SIMPER code, department and engine brand, so those stay.
 * Code, serial and description are per unit and clear; FTW goes off and the
 * unit is active again.
 */
export function nextUnitForm(saved: UnitFormValues): UnitFormValues {
  return {
    ...EMPTY_UNIT_FORM,
    classId: saved.classId,
    typeId: saved.typeId,
    modelId: saved.modelId,
    brandId: saved.brandId,
    simperCodeId: saved.simperCodeId,
    departmentId: saved.departmentId,
    engineBrand: saved.engineBrand,
  };
}

/** The register address a save or Cancel may return to, or the register itself. */
export const safeReturnTo = unitReturnTo;

/** The add page's address, carrying the register view the admin is leaving. */
export function addUnitHref(registerUrl: string): string {
  return `${UNIT_REGISTER_PATH}/new?returnTo=${encodeURIComponent(registerUrl)}`;
}

/** The edit page's address, carrying the register view the admin is leaving. */
export function editUnitHref(code: string, registerUrl: string): string {
  return `${UNIT_REGISTER_PATH}/${encodeURIComponent(code)}/edit?returnTo=${encodeURIComponent(registerUrl)}`;
}
