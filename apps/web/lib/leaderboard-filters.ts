import { operatorsFor, type FilterFieldDef } from "@/lib/filters";
import type { Dict } from "@/lib/i18n/id";

/**
 * Peringkat Operator's filter fields (ADR-0013), for the pill builder:
 * Departemen, any of or none of. Hidden from a `scoped` caller, to whom the
 * API applies their own; `departments` are the ones the caller may read.
 */
export function leaderboardFilterFields(
  t: Dict,
  opts: {
    scoped?: boolean;
    departments?: readonly { id: string; name: string; company: string }[];
  } = {}
): FilterFieldDef[] {
  return [
    {
      key: "department",
      label: t.thDept,
      type: "choice",
      section: "column",
      operators: operatorsFor(
        "choice",
        (op) => (op === "notin" ? t.fltOpNotIn : t.fltOpIn),
        (op) => op === "in" || op === "notin"
      ),
      options: (opts.departments ?? []).map((d) => ({
        value: d.id,
        label: `${d.name} · ${d.company}`,
      })),
      ...(opts.scoped ? { hidden: true } : {}),
    },
  ];
}
