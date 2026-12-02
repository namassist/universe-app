import { describe, expect, test } from "bun:test";

import type { BoothHealth } from "@/lib/booth-health";
import { id as t } from "@/lib/i18n/id";
import {
  filterRows,
  type Filter,
  type FilterField,
  type RowAccess,
} from "@/lib/table-filter";

import {
  displayAccess,
  displayFields,
  fingerprintAccess,
  fingerprintFields,
  printerAccess,
  printerFields,
  runTextAccess,
  runTextFields,
  soundAccess,
  soundFields,
  timelineAccess,
  timelineFields,
} from "./register-filters";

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
const status = (...value: string[]) =>
  ({ key: "status", op: "any", value }) as Filter;

describe("printers", () => {
  const rows = [
    { id: "p1", name: "Printer Pos 1", ip: "10.1.0.21", active: true },
    { id: "p2", name: "Printer Pos 2", ip: "10.1.0.22", active: false },
  ];

  test("offers the search and the status", () => {
    expect(keys(printerFields(t))).toEqual(["q", "status"]);
    expect(optionsOf(printerFields(t), "status")).toEqual(["on", "off"]);
  });

  test("the search looks in the name and the IP", () => {
    expect(pick(rows, printerAccess, search("pos 2"))).toEqual(["p2"]);
    expect(pick(rows, printerAccess, search(".21"))).toEqual(["p1"]);
    expect(pick(rows, printerAccess, search(".21", "ncontains"))).toEqual([
      "p2",
    ]);
  });

  test("the status reads the active flag", () => {
    expect(pick(rows, printerAccess, status("on"))).toEqual(["p1"]);
    expect(pick(rows, printerAccess, status("off"))).toEqual(["p2"]);
    expect(
      pick(rows, printerAccess, { key: "status", op: "none", value: ["on"] })
    ).toEqual(["p2"]);
  });
});

describe("running texts", () => {
  const rows = [
    {
      id: "r1",
      text: "Gunakan APD",
      kind: "hazard",
      color: "Merah",
      active: true,
    },
    {
      id: "r2",
      text: "Selamat pagi",
      kind: "general",
      color: "Cyan",
      active: true,
    },
  ] as const;
  const access = runTextAccess;

  test("offers the search, kind, colour and status", () => {
    const fields = runTextFields(t);
    expect(keys(fields)).toEqual(["q", "kind", "color", "status"]);
    expect(optionsOf(fields, "kind")).toContain("hazard");
    expect(optionsOf(fields, "color")).toEqual([
      "Cyan",
      "Oranye",
      "Putih",
      "Merah",
    ]);
  });

  test("the search looks in the text only", () => {
    expect(pick(rows, access, search("apd"))).toEqual(["r1"]);
    expect(pick(rows, access, search("merah"))).toEqual([]);
  });

  test("kind and colour read their columns", () => {
    expect(
      pick(rows, access, { key: "kind", op: "any", value: ["general"] })
    ).toEqual(["r2"]);
    expect(
      pick(rows, access, { key: "color", op: "none", value: ["Cyan"] })
    ).toEqual(["r1"]);
  });
});

describe("sounds", () => {
  const rows = [
    { id: "s1", name: "Bel shift", active: true },
    { id: "s2", name: "Sirene", active: false },
  ];

  test("offers the search and the status", () => {
    expect(keys(soundFields(t))).toEqual(["q", "status"]);
  });

  test("the search looks in the name", () => {
    expect(pick(rows, soundAccess, search("SIRENE"))).toEqual(["s2"]);
  });
});

describe("timeline", () => {
  const rows = [
    {
      id: "t1",
      name: "Finger in",
      at: "05:30",
      action: "finger-in",
      shift: "day",
      active: true,
    },
    {
      id: "t2",
      name: "Finger in malam",
      at: "17:30",
      action: "finger-in",
      shift: "night",
      active: true,
    },
    {
      id: "t3",
      name: "Bus",
      at: "05:00",
      action: "bus-depart",
      shift: null,
      active: false,
    },
  ] as const;
  const access = timelineAccess(t);

  test("offers the search, action, shift and status; the shift can be empty", () => {
    const fields = timelineFields(t);
    expect(keys(fields)).toEqual(["q", "action", "shift", "status"]);
    expect(optionsOf(fields, "shift")).toEqual(["day", "night"]);
    expect(fields.find((f) => f.key === "shift")?.nullable).toBe(true);
  });

  test("the search looks in the name, the time and the action as labelled", () => {
    expect(pick(rows, access, search("17:30"))).toEqual(["t2"]);
    expect(pick(rows, access, search("bus berangkat"))).toEqual(["t3"]);
    expect(pick(rows, access, search("malam"))).toEqual(["t2"]);
  });

  test("action and shift read their columns, an unshifted stage as empty", () => {
    expect(
      pick(rows, access, { key: "action", op: "any", value: ["finger-in"] })
    ).toEqual(["t1", "t2"]);
    expect(
      pick(rows, access, { key: "shift", op: "any", value: ["night"] })
    ).toEqual(["t2"]);
    expect(
      pick(rows, access, { key: "shift", op: "empty", value: null })
    ).toEqual(["t3"]);
  });
});

describe("fingerprint machines", () => {
  const machine = (
    id: string,
    health: BoothHealth,
    extra: { active?: boolean; printerIp?: string } = {}
  ) => ({
    id,
    name: `Booth ${id}`,
    ip: `10.2.0.${id.length}`,
    active: extra.active ?? true,
    health,
    printer: extra.printerIp ? { ip: extra.printerIp } : null,
  });
  const rows = [
    machine("a", "ready", { printerIp: "10.9.9.1" }),
    machine("bb", "offline", { printerIp: "10.9.9.2" }),
    machine("ccc", "no_printer"),
    machine("dddd", "ready", { active: false }),
  ];

  test("offers the search, readiness and status, the details under a heading", () => {
    const fields = fingerprintFields(t);
    expect(keys(fields)).toEqual(["q", "readiness", "status"]);
    const readiness = fields.find((f) => f.key === "readiness");
    if (readiness?.type !== "multi") throw new Error("readiness is a choice");
    expect(readiness.options.map((o) => o.group)).toEqual([
      undefined,
      undefined,
      t.mfProblemDetail,
      t.mfProblemDetail,
      t.mfProblemDetail,
      t.mfProblemDetail,
    ]);
  });

  test("the search looks in the name, the IP and the printer's IP", () => {
    expect(pick(rows, fingerprintAccess, search("booth bb"))).toEqual(["bb"]);
    expect(pick(rows, fingerprintAccess, search("10.9.9.2"))).toEqual(["bb"]);
  });

  test("readiness reads the tags, and an inactive machine has none", () => {
    const readiness = (op: "any" | "none", ...value: string[]) =>
      ({ key: "readiness", op, value }) as Filter;
    expect(pick(rows, fingerprintAccess, readiness("any", "ready"))).toEqual([
      "a",
    ]);
    expect(pick(rows, fingerprintAccess, readiness("any", "problem"))).toEqual([
      "bb",
      "ccc",
    ]);
    expect(
      pick(rows, fingerprintAccess, readiness("any", "offline", "setting"))
    ).toEqual(["bb", "ccc"]);
    expect(pick(rows, fingerprintAccess, readiness("none", "problem"))).toEqual(
      ["a", "dddd"]
    );
  });
});

describe("displays", () => {
  const rows = [
    {
      id: "fleet-pit-1",
      name: "Pit Utara",
      online: true,
      active: true,
      layout: "monitor-4",
      unitCodes: [],
      fleetIds: ["f1"],
    },
    {
      id: "fleet-unit-1",
      name: "Unit wall",
      online: false,
      active: true,
      layout: "slideshow",
      unitCodes: ["HD785-01"],
      fleetIds: [],
    },
  ] as const;
  const access = displayAccess((id) => (id === "f1" ? "EX2500-07" : undefined));

  test("the fleet wall adds its layout; the attendance wall does not", () => {
    expect(keys(displayFields(t, "fleet"))).toEqual([
      "q",
      "conn",
      "layout",
      "status",
    ]);
    expect(keys(displayFields(t, "att"))).toEqual(["q", "conn", "status"]);
  });

  test("the search looks in the name, the id and the fleets and units shown", () => {
    expect(pick(rows, access, search("utara"))).toEqual(["fleet-pit-1"]);
    expect(pick(rows, access, search("unit-1"))).toEqual(["fleet-unit-1"]);
    expect(pick(rows, access, search("ex2500"))).toEqual(["fleet-pit-1"]);
    expect(pick(rows, access, search("hd785"))).toEqual(["fleet-unit-1"]);
  });

  test("connection and layout read their columns", () => {
    expect(
      pick(rows, access, { key: "conn", op: "any", value: ["offline"] })
    ).toEqual(["fleet-unit-1"]);
    expect(
      pick(rows, access, { key: "layout", op: "any", value: ["monitor-4"] })
    ).toEqual(["fleet-pit-1"]);
  });
});
