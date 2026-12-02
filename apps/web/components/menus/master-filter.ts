/**
 * The master catalogues' Table Toolbar filters: how each field reads a row,
 * and which export parameter it speaks.
 *
 * The list holds the whole catalogue and filters it here, in the browser. The
 * export asks the API for the same rows (`GET /v1/master/:kind/export`,
 * `apps/api/docs/table-filter-api.md` §2.8), so the two must agree: the
 * search covers the name, description, code and the owner as the screen
 * labels it, never the owner's id. The equipment kind and the fleet flag have
 * fields of their own and are not searched.
 *
 * Pure, so `master-filter.test.ts` covers it.
 */

import {
  recordCode,
  recordDescription,
  recordFleetAllocation,
  recordParentId,
  recordUnitKind,
  type MasterRecord,
} from "@/lib/queries/master";
import type { Filter, RowAccess } from "@/lib/table-filter";
import type { QuerySpecs } from "@/lib/table-filter-query";

/** Which export parameter each toolbar field speaks. */
export const MASTER_QUERY: QuerySpecs = {
  q: { kind: "search" },
  owner: { kind: "list", param: "parentId", uuid: true },
  unitKind: { kind: "list", param: "unitKind" },
  status: { kind: "pair", param: "active", values: { on: true, off: false } },
  fleet: { kind: "pair", param: "fleet", values: { yes: true, no: false } },
};

/** The texts the search box looks in, each on its own. */
function searchTexts(
  row: MasterRecord,
  ownerLabel: (id: string) => string
): string[] {
  const owner = recordParentId(row);
  return [
    row.name,
    recordDescription(row),
    recordCode(row),
    ...(owner ? [ownerLabel(owner)] : []),
  ].map((text) => text.toLowerCase());
}

/**
 * Contains when one column holds the needle, does-not-contain when none does:
 * columns are matched one by one, so a needle never spans two of them.
 */
function matchesSearch(texts: readonly string[], filter: Filter): boolean {
  if (filter.op !== "contains" && filter.op !== "ncontains") return true;
  const needle = filter.value.trim().toLowerCase();
  const found = texts.some((text) => text.includes(needle));
  return filter.op === "contains" ? found : !found;
}

/** How each toolbar field reads a catalogue row. */
export function masterRowAccess(
  ownerLabel: (id: string) => string
): RowAccess<MasterRecord> {
  return {
    q: {
      match: (row, filter) =>
        matchesSearch(searchTexts(row, ownerLabel), filter),
    },
    owner: recordParentId,
    unitKind: recordUnitKind,
    status: (row) => (row.active ? "on" : "off"),
    fleet: (row) => (recordFleetAllocation(row) ? "yes" : "no"),
  };
}
