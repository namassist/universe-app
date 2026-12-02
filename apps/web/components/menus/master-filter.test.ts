import { describe, expect, test } from "bun:test";

import type { MasterRecord } from "@/lib/queries/master";
import { filterRows, type Filter } from "@/lib/table-filter";
import { filtersToQuery } from "@/lib/table-filter-query";

import { MASTER_QUERY, masterRowAccess } from "./master-filter";

const DEPT_A = "11111111-1111-4111-8111-111111111111";
const DEPT_B = "22222222-2222-4222-8222-222222222222";

const position = (
  name: string,
  departmentId: string,
  extra: { description?: string; fleetAllocation?: boolean; active?: boolean }
) =>
  ({
    id: `${name}-id`,
    name,
    createdAt: "2026-12-01T00:00:00.000Z",
    departmentId,
    description: extra.description ?? "",
    fleetAllocation: extra.fleetAllocation ?? false,
    active: extra.active ?? true,
  }) as MasterRecord;

const unitType = (name: string, unitKind: string) =>
  ({
    id: `${name}-id`,
    name,
    createdAt: "2026-12-01T00:00:00.000Z",
    unitKind,
    active: true,
  }) as MasterRecord;

const positions = [
  position("OPERATOR", DEPT_A, {
    description: "menjalankan unit",
    fleetAllocation: true,
  }),
  position("PENGAWAS", DEPT_A, {}),
  position("MEKANIK", DEPT_B, { active: false }),
];

const owners: Record<string, string> = {
  [DEPT_A]: "UDU / TAMBANG",
  [DEPT_B]: "RBS / BENGKEL",
};
const access = masterRowAccess((id) => owners[id] ?? "—");
const names = (rows: readonly MasterRecord[]) => rows.map((r) => r.name);
const rowsFor = (rows: readonly MasterRecord[], filters: Filter[]) =>
  names(filterRows(rows, filters, access));

describe("masterRowAccess", () => {
  test("the search matches the name, case-insensitively", () => {
    expect(
      rowsFor(positions, [{ key: "q", op: "contains", value: "operaT" }])
    ).toEqual(["OPERATOR"]);
  });

  test("the search matches the description", () => {
    expect(
      rowsFor(positions, [{ key: "q", op: "contains", value: "menjalankan" }])
    ).toEqual(["OPERATOR"]);
  });

  test("the search matches the owner by the label on screen, not its id", () => {
    expect(
      rowsFor(positions, [{ key: "q", op: "contains", value: "udu / tamb" }])
    ).toEqual(["OPERATOR", "PENGAWAS"]);
    expect(
      rowsFor(positions, [{ key: "q", op: "contains", value: "1111" }])
    ).toEqual([]);
  });

  test("does not contain drops a row any column matches", () => {
    expect(
      rowsFor(positions, [{ key: "q", op: "ncontains", value: "bengkel" }])
    ).toEqual(["OPERATOR", "PENGAWAS"]);
  });

  test("a search never matches across two columns", () => {
    expect(
      rowsFor(positions, [{ key: "q", op: "contains", value: "operator menj" }])
    ).toEqual([]);
  });

  test("owner, status and fleet narrow by their own values", () => {
    expect(
      rowsFor(positions, [{ key: "owner", op: "none", value: [DEPT_A] }])
    ).toEqual(["MEKANIK"]);
    expect(
      rowsFor(positions, [{ key: "status", op: "any", value: ["off"] }])
    ).toEqual(["MEKANIK"]);
    expect(
      rowsFor(positions, [{ key: "fleet", op: "any", value: ["yes"] }])
    ).toEqual(["OPERATOR"]);
  });

  test("a unit type narrows by its equipment kind", () => {
    const types = [unitType("GALI", "excavator"), unitType("ANGKUT", "dozer")];
    expect(
      rowsFor(types, [{ key: "unitKind", op: "any", value: ["excavator"] }])
    ).toEqual(["GALI"]);
  });
});

describe("MASTER_QUERY", () => {
  test("speaks the export's parameters", () => {
    expect(
      filtersToQuery(
        [
          { key: "q", op: "ncontains", value: "admin" },
          { key: "owner", op: "any", value: [DEPT_A, "not-a-uuid"] },
          { key: "unitKind", op: "none", value: ["excavator"] },
          { key: "status", op: "any", value: ["on"] },
          { key: "fleet", op: "none", value: ["yes"] },
        ],
        MASTER_QUERY
      )
    ).toEqual({
      qNot: "admin",
      parentId: [DEPT_A],
      unitKindNot: ["excavator"],
      active: true,
      fleet: false,
    });
  });

  test("both statuses ask for no filter at all", () => {
    expect(
      filtersToQuery(
        [{ key: "status", op: "any", value: ["on", "off"] }],
        MASTER_QUERY
      )
    ).toEqual({});
  });
});
