import { describe, expect, test } from "bun:test";

import { id as t } from "@/lib/i18n/id";
import { filterRows, type Filter, type FilterField } from "@/lib/table-filter";

import {
  clientStatus,
  integrationAccess,
  integrationFields,
} from "./integration-filters";

const TODAY = "2026-12-02";

const client = (over: {
  id: string;
  name?: string;
  validFrom?: string;
  validUntil?: string | null;
  revokedAt?: string | null;
  allowedIps?: string[];
}) => ({
  name: over.id,
  tokenPrefix: `uvk_${over.id}`,
  allowedIps: [],
  createdByName: "Admin Site",
  validFrom: "2026-01-01",
  validUntil: null,
  revokedAt: null,
  ...over,
});

const rows = [
  client({ id: "open", name: "HRIS Site", allowedIps: ["10.1.0.40"] }),
  client({ id: "valid", validUntil: "2027-06-30" }),
  client({ id: "soon", validUntil: "2026-12-10" }),
  client({ id: "lastday", validUntil: TODAY }),
  client({ id: "scheduled", validFrom: "2026-12-20" }),
  client({ id: "expired", validUntil: "2026-11-30" }),
  /* Revoked wins over its dates, as the badge does. */
  client({ id: "revoked", revokedAt: "2026-11-01T02:00:00Z" }),
];

const pick = (...filters: Filter[]) =>
  filterRows(rows, filters, integrationAccess(TODAY)).map((r) => r.id);

const search = (value: string, op: "contains" | "ncontains" = "contains") =>
  ({ key: "q", op, value }) as Filter;
const status = (...value: string[]) =>
  ({ key: "status", op: "any", value }) as Filter;

const keys = (fields: readonly FilterField[]) => fields.map((f) => f.key);

describe("integration clients", () => {
  test("offers the search and the status", () => {
    const fields = integrationFields(t);
    expect(keys(fields)).toEqual(["q", "status"]);
    const statusField = fields.find((f) => f.key === "status");
    expect(
      statusField?.type === "multi"
        ? statusField.options.map((o) => o.value)
        : []
    ).toEqual(["active", "soon", "scheduled", "expired", "revoked"]);
  });

  test("the status is the badge's verdict", () => {
    expect(rows.map((r) => clientStatus(r, TODAY))).toEqual([
      "active",
      "active",
      "soon",
      "soon",
      "scheduled",
      "expired",
      "revoked",
    ]);
  });

  test("status filters by that verdict", () => {
    expect(pick(status("soon"))).toEqual(["soon", "lastday"]);
    expect(pick(status("expired", "revoked"))).toEqual(["expired", "revoked"]);
    expect(pick(status("active"))).toEqual(["open", "valid"]);
  });

  test("the search looks in the name, token, IPs and creator", () => {
    expect(pick(search("hris"))).toEqual(["open"]);
    expect(pick(search("uvk_sched"))).toEqual(["scheduled"]);
    expect(pick(search("10.1.0.40"))).toEqual(["open"]);
    expect(pick(search("admin site"))).toHaveLength(rows.length);
    expect(pick(search("uvk_", "ncontains"))).toEqual([]);
  });
});
