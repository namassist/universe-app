import { describe, expect, test } from "bun:test";

import { id as t } from "@/lib/i18n/id";
import {
  filterRows,
  type Filter,
  type FilterField,
  type RowAccess,
} from "@/lib/table-filter";

import {
  fleetAccess,
  fleetFields,
  unitStatusAccess,
  unitStatusFields,
} from "./fleet-filters";

const pick = <Row extends { id: string }>(
  rows: readonly Row[],
  access: RowAccess<Row>,
  ...filters: Filter[]
) => filterRows(rows, filters, access).map((r) => r.id);

const keys = (fields: readonly FilterField[]) => fields.map((f) => f.key);
const optionsOf = (fields: readonly FilterField[], key: string) => {
  const field = fields.find((f) => f.key === key);
  return field?.type === "multi" ? field.options.map((o) => o.value) : [];
};

const search = (value: string, op: "contains" | "ncontains" = "contains") =>
  ({ key: "q", op, value }) as Filter;
const any = (key: string, ...value: string[]) =>
  ({ key, op: "any", value }) as Filter;

describe("unit status", () => {
  const rows = [
    {
      id: "u1",
      code: "EX1201",
      modelName: "PC2000",
      brandName: "Komatsu",
      className: "EX200",
      typeName: "EXCAVATOR",
      location: "Pit Barat",
      status: "breakdown" as const,
    },
    {
      id: "u2",
      code: "DT3301",
      modelName: "HD785",
      brandName: "Komatsu",
      className: "DT100",
      typeName: "DUMP TRUCK",
      location: null,
      status: "ready" as const,
    },
    {
      id: "u3",
      code: "GD0101",
      modelName: "GD825",
      brandName: "Komatsu",
      className: "GD",
      typeName: "GRADER",
      location: "Jalan Hauling",
      status: "standby" as const,
    },
  ];

  test("offers the search and the status, worst first", () => {
    expect(keys(unitStatusFields(t))).toEqual(["q", "status"]);
    expect(optionsOf(unitStatusFields(t), "status")).toEqual([
      "breakdown",
      "standby",
      "ready",
    ]);
  });

  test("the search looks in the code, model, brand, class, type and location", () => {
    expect(pick(rows, unitStatusAccess, search("dt33"))).toEqual(["u2"]);
    expect(pick(rows, unitStatusAccess, search("hd785"))).toEqual(["u2"]);
    expect(pick(rows, unitStatusAccess, search("komatsu"))).toEqual([
      "u1",
      "u2",
      "u3",
    ]);
    expect(pick(rows, unitStatusAccess, search("ex200"))).toEqual(["u1"]);
    expect(pick(rows, unitStatusAccess, search("grader"))).toEqual(["u3"]);
    expect(pick(rows, unitStatusAccess, search("pit barat"))).toEqual(["u1"]);
  });

  test("a search never spans two columns", () => {
    /* "PC2000 · Komatsu" is how the table prints the type; the needle across
       the join is not a match. */
    expect(pick(rows, unitStatusAccess, search("pc2000 · komatsu"))).toEqual(
      []
    );
  });

  test("tidak berisi drops every row a column of which holds the needle", () => {
    expect(
      pick(rows, unitStatusAccess, search("hauling", "ncontains"))
    ).toEqual(["u1", "u2"]);
  });

  test("the status is the row's status", () => {
    expect(
      pick(rows, unitStatusAccess, any("status", "breakdown", "standby"))
    ).toEqual(["u1", "u3"]);
    expect(
      pick(rows, unitStatusAccess, {
        key: "status",
        op: "none",
        value: ["ready"],
      })
    ).toEqual(["u1", "u3"]);
  });
});

describe("fleet setting", () => {
  const rows = [
    {
      id: "f1",
      leaderCode: "EX1201",
      leaderTransportCode: "UD-BU07",
      workArea: "Pit Barat",
      active: true,
      units: [
        { code: "DT3301", transportCode: "UD-BU07" },
        { code: "DT3302", transportCode: null },
      ],
    },
    {
      id: "f2",
      leaderCode: "EX1202",
      leaderTransportCode: null,
      workArea: "Pit Timur",
      active: false,
      units: [{ code: "DT3401", transportCode: "MH1001" }],
    },
    {
      id: "f3",
      leaderCode: "EX1203",
      leaderTransportCode: null,
      workArea: "Pit Barat",
      active: true,
      units: [],
    },
  ];

  test("offers the search, the work area and the status", () => {
    expect(keys(fleetFields(t, rows))).toEqual(["q", "area", "status"]);
    expect(optionsOf(fleetFields(t, rows), "status")).toEqual(["on", "off"]);
  });

  test("the work areas are the ones the list holds, once each, sorted", () => {
    expect(optionsOf(fleetFields(t, rows), "area")).toEqual([
      "Pit Barat",
      "Pit Timur",
    ]);
    expect(optionsOf(fleetFields(t, []), "area")).toEqual([]);
  });

  test("the search looks in the leader, the members and every ride", () => {
    expect(pick(rows, fleetAccess, search("ex1202"))).toEqual(["f2"]);
    expect(pick(rows, fleetAccess, search("dt3302"))).toEqual(["f1"]);
    expect(pick(rows, fleetAccess, search("mh1001"))).toEqual(["f2"]);
    expect(pick(rows, fleetAccess, search("bu07"))).toEqual(["f1"]);
  });

  test("the work area has its own field, so the search skips it", () => {
    expect(pick(rows, fleetAccess, search("pit"))).toEqual([]);
    expect(pick(rows, fleetAccess, any("area", "Pit Barat"))).toEqual([
      "f1",
      "f3",
    ]);
  });

  test("the status is whether the formation is active", () => {
    expect(pick(rows, fleetAccess, any("status", "off"))).toEqual(["f2"]);
    expect(
      pick(rows, fleetAccess, any("status", "on"), any("area", "Pit Barat"))
    ).toEqual(["f1", "f3"]);
  });
});
