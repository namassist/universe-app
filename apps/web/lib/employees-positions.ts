import type { ChoiceFilter, Filter, Filters } from "@universe/contracts";

/** An active position and the department it belongs to. */
export type PositionOption = {
  id: string;
  name: string;
  departmentId: string;
};

const isChoice = (f: Filter | undefined): f is ChoiceFilter =>
  f?.type === "choice";

/**
 * The departments Jabatan is narrowed to: those the Departemen filter lists
 * while it is `in`. `notin` (and no filter) narrows nothing, because a position
 * outside the excluded departments can still match. `null` means no narrowing.
 */
function chosenDepartments(filters: Filters): ReadonlySet<string> | null {
  const dept = filters.department;
  return isChoice(dept) && dept.operator === "in" ? new Set(dept.values) : null;
}

/**
 * The positions the Jabatan editor offers. A department-scoped caller only
 * ever sees their own department: `scopeDepartmentId` is `undefined` for a
 * caller who sees everything, the department's id for a scoped one, and `null`
 * while a scoped caller's department is not known yet (they are offered
 * nothing rather than someone else's positions). A Departemen filter that is
 * `in` narrows further, to the chosen departments.
 */
export function positionOptions(
  positions: readonly PositionOption[],
  filters: Filters,
  scopeDepartmentId?: string | null
): PositionOption[] {
  if (scopeDepartmentId === null) return [];
  const chosen = chosenDepartments(filters);
  return positions.filter(
    (p) =>
      (scopeDepartmentId === undefined ||
        p.departmentId === scopeDepartmentId) &&
      (!chosen || chosen.has(p.departmentId))
  );
}

/**
 * Called when the filters change: drops picked positions that no longer belong
 * to the chosen departments, and the Jabatan filter itself when none remain.
 * Does nothing without a narrowing Departemen filter, and nothing before the
 * catalogue has loaded, so an early change cannot wipe a picked position.
 */
export function reconcilePositions(
  filters: Filters,
  positions: readonly PositionOption[]
): Filters {
  const picked = filters.position;
  const chosen = chosenDepartments(filters);
  if (!isChoice(picked) || !chosen || !positions.length) return filters;
  const kept = picked.values.filter((id) => {
    const p = positions.find((x) => x.id === id);
    return !!p && chosen.has(p.departmentId);
  });
  if (kept.length === picked.values.length) return filters;
  const next = { ...filters };
  if (kept.length) next.position = { ...picked, values: kept };
  else delete next.position;
  return next;
}
