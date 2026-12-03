/**
 * The API client list's (Integrasi API) Table Toolbar filters.
 *
 * The list is loaded whole and filtered here, in the browser. The status is
 * the Status column's verdict, so a filtered list never disagrees with the
 * badge: revoked first, whatever its dates, then the validity
 * (`validityState`). A client with no end date and one ending later than the
 * warning window are both "Aktif", as the badge shows them.
 *
 * No access field yet: there is one scope (`INTEGRATION_SCOPES`), and a
 * choice of one is furniture.
 *
 * Pure, so `integration-filters.test.ts` covers it.
 */

import type { Dict } from "@/lib/i18n/id";
import {
  columnSearch,
  type FilterField,
  type RowAccess,
} from "@/lib/table-filter";

import { validityState } from "./integration-validity";
import { searchField } from "./register-filters";

type ClientLike = {
  name: string;
  tokenPrefix: string;
  allowedIps: readonly string[];
  createdByName: string;
  validFrom: string;
  validUntil: string | null;
  revokedAt: string | null;
};

export const CLIENT_STATUSES = [
  "active",
  "soon",
  "scheduled",
  "expired",
  "revoked",
] as const;
export type ClientStatus = (typeof CLIENT_STATUSES)[number];

const STATUS_LABEL: Record<ClientStatus, keyof Dict> = {
  active: "igStActive",
  soon: "igStSoon",
  scheduled: "igStScheduled",
  expired: "igStExpired",
  revoked: "igStRevoked",
};

export function clientStatus(row: ClientLike, today: string): ClientStatus {
  if (row.revokedAt) return "revoked";
  const state = validityState(row.validFrom, row.validUntil, today);
  switch (state.kind) {
    case "scheduled":
    case "expired":
    case "soon":
      return state.kind;
    default:
      return "active";
  }
}

export const integrationFields = (t: Dict): FilterField[] => [
  searchField(t, t.igSearchPh),
  {
    key: "status",
    label: t.thStatus,
    type: "multi",
    options: CLIENT_STATUSES.map((s) => ({
      value: s,
      label: t[STATUS_LABEL[s]],
    })),
  },
];

/** The site's day decides the verdict, as it does for the badge. */
export const integrationAccess = (today: string): RowAccess<ClientLike> => ({
  q: columnSearch((r) => [
    r.name,
    r.tokenPrefix,
    r.createdByName,
    ...r.allowedIps,
  ]),
  status: (r) => clientStatus(r, today),
});
