import { operatorsFor, type FilterFieldDef } from "@/lib/filters";
import type { Dict } from "@/lib/i18n/id";

/**
 * The filter fields a catalogue offers, in column order, then Lainnya
 * (ADR-0013). Every catalogue has Status; the others follow in the tickets
 * that declare them.
 */
export function catalogueFilterFields(t: Dict): FilterFieldDef[] {
  const label = (op: string) => (op === "notin" ? t.fltOpNotIn : t.fltOpIn);
  return [
    {
      key: "status",
      label: t.thStatus,
      type: "choice",
      section: "column",
      // Status is never empty, so a choice offers only any of / none of.
      operators: operatorsFor(
        "choice",
        label,
        (op) => op === "in" || op === "notin"
      ),
      options: [
        { value: "active", label: t.stAktif },
        { value: "inactive", label: t.stNonaktif },
      ],
    },
  ];
}
