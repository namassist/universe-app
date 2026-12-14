import { ROSTER_DOCUMENT_STATUSES } from "@universe/contracts";

import {
  operatorsFor,
  type FilterFieldDef,
  type FilterOption,
} from "@/lib/filters";
import type { Dict } from "@/lib/i18n/id";

/** "2026-07" or "2026-07-01" as "Juli 2026", the period an operator recognises. */
export function rosterMonthLabel(month: string, lang: string): string {
  const name = new Date(
    Date.UTC(2026, Number(month.slice(5, 7)) - 1, 1)
  ).toLocaleDateString(lang === "en" ? "en-GB" : "id-ID", {
    month: "long",
    timeZone: "UTC",
  });
  return `${name} ${month.slice(0, 4)}`;
}

/**
 * Roster Data's filter fields (ADR-0013), in the order the menu lists them.
 * Status has a default and so is always shown. Departemen is left out of the
 * menu for a department-scoped caller (`scoped`): it can only ever be their own.
 */
export function rosterDataFilterFields(
  t: Dict,
  lang: string,
  opts: {
    scoped?: boolean;
    departments?: readonly FilterOption[];
    periods?: readonly string[];
  } = {}
): FilterFieldDef[] {
  const label = (op: string) =>
    ({ in: t.fltOpIn, notin: t.fltOpNotIn })[op] ?? op;
  const inOrNotIn = (op: string) => op === "in" || op === "notin";
  const statusLabel = { aktif: t.stAktif, arsip: t.stArsip };
  return [
    {
      key: "department",
      label: t.thDept,
      type: "choice",
      section: "column",
      operators: operatorsFor("choice", label, inOrNotIn),
      options: [...(opts.departments ?? [])],
      ...(opts.scoped ? { hidden: true } : {}),
    },
    {
      key: "period",
      label: t.thPeriod,
      type: "choice",
      section: "column",
      operators: operatorsFor("choice", label, inOrNotIn),
      options: (opts.periods ?? []).map((m) => ({
        value: m,
        label: rosterMonthLabel(m, lang),
      })),
    },
    {
      key: "status",
      label: t.thStatus,
      type: "choice",
      section: "column",
      operators: operatorsFor("choice", label, inOrNotIn),
      options: ROSTER_DOCUMENT_STATUSES.map((v) => ({
        value: v,
        label: statusLabel[v],
      })),
      default: { operator: "in", value: "aktif" },
      allLabel: t.rdStatusAll,
    },
  ];
}
