import {
  INTEGRATION_FILTER_SPEC,
  type IntegrationStatus,
} from "@universe/contracts";

import { operatorsFor, type FilterFieldDef } from "@/lib/filters";
import type { Dict } from "@/lib/i18n/id";

/** The Status values' labels, in the order the filter lists them. */
export const integrationStatusLabels = (
  t: Dict
): Record<IntegrationStatus, string> => ({
  active: t.igStActive,
  ending: t.igStEnding,
  scheduled: t.igStScheduled,
  expired: t.igStExpired,
  revoked: t.igStRevoked,
});

/**
 * The Integrasi API list's filter fields (ADR-0013): the set and the order
 * come from `INTEGRATION_FILTER_SPEC`. Status is the one field, a column of
 * the table; a client always has one, so it offers only any of / none of.
 */
export function integrationFilterFields(t: Dict): FilterFieldDef[] {
  const label = (op: string) =>
    ({ in: t.fltOpIn, notin: t.fltOpNotIn })[op] ?? op;
  const labels = integrationStatusLabels(t);
  const byKey: Record<
    keyof typeof INTEGRATION_FILTER_SPEC,
    () => FilterFieldDef
  > = {
    status: () => ({
      key: "status",
      label: t.thStatus,
      type: "choice",
      section: "column",
      operators: operatorsFor(
        "choice",
        label,
        (op) => op === "in" || op === "notin"
      ),
      options: (Object.keys(labels) as IntegrationStatus[]).map((value) => ({
        value,
        label: labels[value],
      })),
    }),
  };
  return (
    Object.keys(
      INTEGRATION_FILTER_SPEC
    ) as (keyof typeof INTEGRATION_FILTER_SPEC)[]
  ).map((key) => byKey[key]());
}
