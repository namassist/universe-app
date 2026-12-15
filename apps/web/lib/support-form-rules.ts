/**
 * The Tambah ke Support dialog's decision logic (ADR-0015), kept pure so the
 * dialog only wires it up: what is missing and where. Each chosen unit is a row
 * of its own, so a field names its unit.
 */

import {
  apiFieldErrorsFor,
  firstInvalidFieldIn,
  type FormDeclaration,
  type FormError,
} from "@/lib/form-rules";

/** One unit as the support write takes it. */
export type SupportRow = {
  unitId: string;
  workArea: string;
  transportUnitId: string | null;
};

/** The fields the dialog can mark: the unit picker, and two per row. */
export type SupportField = "units" | `area:${string}` | `ride:${string}`;

/**
 * What is wrong with one field: a required marker, or the API's own words.
 * `"taken"` is the shared rules' 409 marker, which this write never gets.
 */
export type SupportError = "required" | "taken" | { message: string };

export type SupportErrors = Partial<Record<SupportField, SupportError>>;

export const areaField = (unitId: string) => `area:${unitId}` as const;
export const rideField = (unitId: string) => `ride:${unitId}` as const;

/** At least one unit, and a location on every row. */
export function validateSupport(rows: readonly SupportRow[]): SupportErrors {
  const errors: SupportErrors = {};
  if (!rows.length) errors.units = "required";
  for (const row of rows)
    if (!row.workArea.trim()) errors[areaField(row.unitId)] = "required";
  return errors;
}

/**
 * The rows the write carries, one per chosen unit, in the order given (the
 * rows' order on screen). `rides` holds vehicle codes, as the selects do; one
 * the catalogue no longer has is sent as none.
 */
export function supportRows(
  unitIds: readonly string[],
  areas: Readonly<Record<string, string>>,
  rides: Readonly<Record<string, string>>,
  unitIdByCode: ReadonlyMap<string, string>
): SupportRow[] {
  return unitIds.map((unitId) => ({
    unitId,
    workArea: (areas[unitId] ?? "").trim(),
    transportUnitId: unitIdByCode.get(rides[unitId] ?? "") ?? null,
  }));
}

/** The fields in on-screen order, for the rows as they are shown. */
const fieldOrder = (unitIds: readonly string[]): SupportField[] => [
  "units",
  ...unitIds.flatMap((id) => [areaField(id), rideField(id)]),
];

/** The first field with an error, in on-screen order. */
export function supportFirstInvalid(
  unitIds: readonly string[],
  errors: SupportErrors
): SupportField | null {
  return firstInvalidFieldIn(fieldOrder(unitIds), errors);
}

/**
 * What the write of these rows declares for the shared form rules. The API
 * names a row by its index (`units/1/workArea`), so the declaration is built
 * from the units that were sent.
 */
function declarationFor(
  unitIds: readonly string[]
): FormDeclaration<SupportField> {
  return {
    order: fieldOrder(unitIds),
    apiFields: {
      units: "units",
      ...Object.fromEntries(
        unitIds.flatMap((id, i) => [
          [`units/${i}/unitId`, "units"],
          [`units/${i}/workArea`, areaField(id)],
          [`units/${i}/transportUnitId`, rideField(id)],
        ])
      ),
    },
    conflicts: {},
  };
}

/** Sorts an API refusal into the dialog's field errors and a toast message. */
export function supportApiFieldErrors(
  unitIds: readonly string[],
  error: unknown
): { fieldErrors: SupportErrors; formError: FormError | null } {
  return apiFieldErrorsFor(declarationFor(unitIds), error);
}
