/**
 * Unit status's and Fleet setting's Table Toolbar filters: which fields each
 * list offers, and how each field reads a row.
 *
 * Both load their whole list and filter it here, in the browser; neither
 * exports. A choice column the table shows is a field of its own, and the
 * search covers the text columns, each on its own (`columnSearch`).
 *
 * Rows are typed by the columns read, not by the query rows, so a test can
 * build them by hand. Pure, so `fleet-filters.test.ts` covers it.
 */

import { UNIT_STATUSES, type UnitStatus } from "@universe/contracts";

import type { Dict } from "@/lib/i18n/id";
import {
  columnSearch,
  type FilterField,
  type RowAccess,
} from "@/lib/table-filter";

import { searchField, statusField, statusOf } from "./register-filters";

/* --------------------------------------------------------- unit status */

type UnitStatusLike = {
  code: string;
  modelName: string;
  brandName: string;
  className: string | null;
  typeName: string | null;
  location: string | null;
  status: UnitStatus;
};

const UNIT_STATUS_LABEL: Record<UnitStatus, keyof Dict> = {
  breakdown: "cmBreakdown",
  standby: "cmStandby",
  ready: "cmReady",
};

/** The statuses worst first, as the list sorts them. */
export const unitStatusFields = (t: Dict): FilterField[] => [
  searchField(t, t.usSearchPh),
  {
    key: "status",
    label: t.thStatus,
    type: "multi",
    options: UNIT_STATUSES.map((s) => ({
      value: s,
      label: t[UNIT_STATUS_LABEL[s]],
    })),
  },
];

/* The Jenis column prints "model · brand"; each half is searched on its own,
   and so are the class and type the placeholder names. */
export const unitStatusAccess: RowAccess<UnitStatusLike> = {
  q: columnSearch((r) => [
    r.code,
    r.modelName,
    r.brandName,
    r.className,
    r.typeName,
    r.location,
  ]),
  status: (r) => r.status,
};

/* -------------------------------------------------------- fleet setting */

type FleetLike = {
  leaderCode: string;
  leaderTransportCode: string | null;
  workArea: string;
  active: boolean;
  units: readonly { code: string; transportCode: string | null }[];
};

/**
 * The work areas are the ones the formations hold: the list is a handful of
 * fleets, and an area no fleet works would be a choice that empties it.
 */
export const fleetFields = (
  t: Dict,
  fleets: readonly Pick<FleetLike, "workArea">[]
): FilterField[] => [
  searchField(t, t.flSearchPh),
  {
    key: "area",
    label: t.flLoc,
    type: "multi",
    options: [...new Set(fleets.map((f) => f.workArea))]
      .sort((a, b) => a.localeCompare(b))
      .map((a) => ({ value: a, label: a })),
  },
  statusField(t),
];

/* The work area has its own field, so the search is the units and rides. */
export const fleetAccess: RowAccess<FleetLike> = {
  q: columnSearch((r) => [
    r.leaderCode,
    r.leaderTransportCode,
    ...r.units.flatMap((u) => [u.code, u.transportCode]),
  ]),
  area: (r) => r.workArea,
  status: statusOf,
};
