import {
  CATALOGUE_FILTER_SPECS,
  UNIT_KIND_LABELS,
  UNIT_KINDS,
  type Filters,
  type MasterKind,
} from "@universe/contracts";

import {
  operatorsFor,
  type FilterFieldDef,
  type FilterOption,
} from "@/lib/filters";
import type { Dict } from "@/lib/i18n/id";

/** The selection lists a catalogue's choice fields read their options from. */
export type CatalogueFilterContext = {
  /** Active companies. */
  companies?: readonly { id: string; name: string }[];
  /** Active departments, with their company's id. */
  departments?: readonly { id: string; name: string; companyId?: string }[];
  /** The filters applied now, which narrow Jabatan's Departemen choices. */
  applied?: Filters;
};

/**
 * Jabatan's Departemen choices narrow to the Perusahaan filtered on: any of
 * keeps those companies' departments, none of drops them.
 */
export function departmentOptions(
  departments: NonNullable<CatalogueFilterContext["departments"]>,
  applied: Filters = {}
): FilterOption[] {
  const company = applied.company;
  const narrowed =
    company?.type === "choice" && company.values.length
      ? departments.filter((d) =>
          company.operator === "in"
            ? company.values.includes(d.companyId ?? "")
            : !company.values.includes(d.companyId ?? "")
        )
      : departments;
  return narrowed.map((d) => ({ value: d.id, label: d.name }));
}

/**
 * The filter fields a catalogue offers (ADR-0013): the ones its table's
 * columns own first, in column order, then Lainnya. The order and the set come
 * from `CATALOGUE_FILTER_SPECS`; Jabatan's Perusahaan is the one field the
 * table shows no column for.
 */
export function catalogueFilterFields(
  t: Dict,
  kind: MasterKind,
  ctx: CatalogueFilterContext = {}
): FilterFieldDef[] {
  const label = (op: string) =>
    ({
      contains: t.fltOpContains,
      notcontains: t.fltOpNotContains,
      eq: t.fltOpEq,
      in: t.fltOpIn,
      notin: t.fltOpNotIn,
    })[op] ?? op;
  // None of these columns is ever empty, so a choice offers only in / notin.
  const choiceOps = operatorsFor(
    "choice",
    label,
    (op) => op === "in" || op === "notin"
  );
  const choice = (
    key: string,
    name: string,
    options: FilterOption[],
    section: FilterFieldDef["section"] = "column"
  ): FilterFieldDef => ({
    key,
    label: name,
    type: "choice",
    section,
    operators: choiceOps,
    options,
  });
  const byKey: Record<string, () => FilterFieldDef> = {
    company: () =>
      choice(
        "company",
        t.thCompany,
        (ctx.companies ?? []).map((c) => ({ value: c.id, label: c.name })),
        kind === "jabatan" ? "other" : "column"
      ),
    department: () =>
      choice(
        "department",
        t.thDept,
        departmentOptions(ctx.departments ?? [], ctx.applied)
      ),
    description: () => ({
      key: "description",
      label: t.mdDesc,
      type: "text",
      section: "column",
      operators: operatorsFor("text", label),
    }),
    fleet: () =>
      choice("fleet", t.mdFleet, [
        { value: "yes", label: t.mdFleetYes },
        { value: "no", label: t.mdFleetNo },
      ]),
    unitKind: () =>
      choice(
        "unitKind",
        t.mdUnitKind,
        UNIT_KINDS.map((k) => ({ value: k, label: UNIT_KIND_LABELS[k] }))
      ),
    status: () =>
      choice("status", t.thStatus, [
        { value: "active", label: t.stAktif },
        { value: "inactive", label: t.stNonaktif },
      ]),
  };
  return Object.keys(CATALOGUE_FILTER_SPECS[kind]).map((key) => byKey[key]!());
}
