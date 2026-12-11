import {
  UNIT_FILTER_SPEC,
  type FilterSpec,
  type UnitFilterField,
} from "@universe/contracts";

import {
  operatorsFor,
  type FilterFieldDef,
  type FilterOption,
} from "@/lib/filters";
import type { Dict } from "@/lib/i18n/id";

/** The choice fields' options, by field; each is a catalogue's selection list. */
export type UnitFilterContext = Partial<
  Record<
    "class" | "type" | "model" | "brand" | "simperCode" | "department",
    readonly FilterOption[]
  >
>;

/** Fields whose column can be empty offer `empty` and `notempty`. */
const isNullable = (key: UnitFilterField): boolean =>
  (UNIT_FILTER_SPEC[key] as FilterSpec[string]).nullable === true;

/**
 * The register's filter fields, in the spec's order (the table's column order,
 * Lainnya last). The set and the order come from `UNIT_FILTER_SPEC`.
 */
export function unitFilterFields(
  t: Dict,
  ctx: UnitFilterContext = {}
): FilterFieldDef[] {
  const label = (op: string) =>
    ({
      contains: t.fltOpContains,
      notcontains: t.fltOpNotContains,
      eq: t.fltOpEq,
      in: t.fltOpIn,
      notin: t.fltOpNotIn,
      notempty: t.fltOpNotEmpty,
      empty: t.fltOpEmpty,
    })[op] ?? op;
  const choice = (
    key: UnitFilterField,
    name: string,
    options: readonly FilterOption[],
    empty?: { empty: string; notempty: string }
  ): FilterFieldDef => ({
    key,
    label: name,
    type: "choice",
    section: "column",
    operators: operatorsFor(
      "choice",
      (op) =>
        empty && (op === "empty" || op === "notempty") ? empty[op] : label(op),
      (op) => (op === "empty" || op === "notempty" ? isNullable(key) : true)
    ),
    options: [...options],
  });
  const text = (key: UnitFilterField, name: string): FilterFieldDef => ({
    key,
    label: name,
    type: "text",
    section: "other",
    operators: operatorsFor("text", label),
  });
  const byKey: Record<UnitFilterField, () => FilterFieldDef> = {
    class: () => choice("class", t.unClass, ctx.class ?? []),
    type: () => choice("type", t.unType, ctx.type ?? []),
    model: () => choice("model", t.unModel, ctx.model ?? []),
    brand: () => choice("brand", t.unBrand, ctx.brand ?? []),
    simperCode: () =>
      choice("simperCode", t.unSimperCode, ctx.simperCode ?? [], {
        empty: t.fltOpNoCode,
        notempty: t.fltOpNotEmpty,
      }),
    department: () =>
      choice("department", t.thDept, ctx.department ?? [], {
        empty: t.fltOpGlobal,
        notempty: t.fltOpNotGlobal,
      }),
    status: () =>
      choice("status", t.thStatus, [
        { value: "active", label: t.stAktif },
        { value: "inactive", label: t.stNonaktif },
      ]),
    ftw: () =>
      choice("ftw", t.cmFtw, [
        { value: "yes", label: t.cmFtw },
        { value: "no", label: t.cmNonFtw },
      ]),
    engineBrand: () => text("engineBrand", t.fltEngineBrand),
    description: () => text("description", t.mdDesc),
  };
  return (Object.keys(UNIT_FILTER_SPEC) as UnitFilterField[]).map((key) =>
    byKey[key]()
  );
}
