/**
 * The unit import's contract. Pure: no store.
 */

import { describe, expect, test } from "bun:test";
import ExcelJS from "exceljs";

import { readWorkbook, validateWorkbook } from "@utils";
import {
  unitTarget,
  type Catalogues,
  type UnitExisting,
} from "../units-import";

/* ----------------------------------------------------------------- helpers */

async function sheet(
  headers: string[],
  rows: (string | number | boolean)[][]
): Promise<ExcelJS.Workbook> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("s");
  ws.addRow(headers);
  for (const r of rows) ws.addRow(r);
  const loaded = await readWorkbook(await wb.xlsx.writeBuffer());
  if ("code" in loaded) throw new Error(loaded.message);
  return loaded;
}

describe("unit import", () => {
  const named = (id: string, name: string) => [
    name.toLowerCase(),
    { id, name },
  ];
  const catalogues: Catalogues = {
    classes: new Map([named("c1", "BIGDIGGER")] as [
      string,
      { id: string; name: string },
    ][]),
    types: new Map([named("t1", "EXCAVATOR")] as [
      string,
      { id: string; name: string },
    ][]),
    models: new Map([named("m1", "EX2600-7BH")] as [
      string,
      { id: string; name: string },
    ][]),
    brands: new Map([named("b1", "HITACHI")] as [
      string,
      { id: string; name: string },
    ][]),
    simperCodes: new Map([named("s1", "EXC 2600")] as [
      string,
      { id: string; name: string },
    ][]),
    // Departments carry every record a bare name could mean, because the unit
    // sheet has no company column and a department name is unique only within
    // one company. A single entry resolves; several refuse.
    departments: new Map([
      [
        "mining operation",
        [{ id: "d1", name: "Mining Operation", company: "PT UDU" }],
      ],
    ]),
  };

  const HEADERS = [
    "kode",
    "kelas",
    "jenis",
    "model",
    "merk",
    "kode_simper",
    "departemen",
  ];
  const empty = new Map<string, UnitExisting>();

  /** Stands in for the caller's `manage` grants on the master menus. */
  const mayCreate = () => true;
  const mayNotCreate = () => false;

  test("resolves catalogue values ignoring case and surrounding whitespace", async () => {
    const wb = await sheet(HEADERS, [
      [
        "ex8001",
        "  bigdigger ",
        "excavator",
        "ex2600-7bh",
        "hitachi",
        "exc 2600",
        "MINING OPERATION",
      ],
    ]);
    const result = validateWorkbook(
      "u.xlsx",
      unitTarget(empty, catalogues, mayCreate),
      wb
    );
    if ("code" in result) throw new Error(result.message);
    expect(result.preview.errorCount).toBe(0);
    expect(result.preview.newCount).toBe(1);
    // A match is a match: differing case must not be mistaken for a new value
    // and offered up as a catalogue addition.
    expect(result.preview.newMasters).toEqual([]);
    expect(result.preview.warnings).toEqual([]);
    expect(result.accepted[0]!.parsed.classId).toBe("c1");
    expect(result.accepted[0]!.parsed.departmentId).toBe("d1");
    // The code is normalised; the catalogue names come back as stored.
    expect(result.accepted[0]!.parsed.code).toBe("EX8001");
    expect(result.accepted[0]!.parsed.className).toBe("BIGDIGGER");
  });

  const unknownClassRows = [
    [
      "EX8001",
      "BIGDIGGER",
      "EXCAVATOR",
      "EX2600-7BH",
      "HITACHI",
      "EXC 2600",
      "Mining Operation",
    ],
    [
      "EX8002",
      "BIGDIGER", // not in the catalogue
      "EXCAVATOR",
      "EX2600-7BH",
      "HITACHI",
      "EXC 2600",
      "Mining Operation",
    ],
  ];

  test("an unknown catalogue value is offered rather than refused", async () => {
    const wb = await sheet(HEADERS, unknownClassRows);
    const result = validateWorkbook(
      "u.xlsx",
      unitTarget(empty, catalogues, mayCreate),
      wb
    );
    if ("code" in result) throw new Error(result.message);

    // Both rows import; the second only because a class will be created first.
    expect(result.preview.newCount).toBe(2);
    expect(result.preview.errorCount).toBe(0);
    // Offered, and flagged: one letter from an existing class is what a typo
    // looks like, and the operator is the only one who can settle it.
    expect(result.preview.newMasters).toEqual([
      {
        kind: "kelas-unit",
        name: "BIGDIGER",
        rows: 1,
        similarTo: "BIGDIGGER",
      },
    ]);
    // Named by row number, exactly as an error would be, at lower severity.
    expect(result.preview.warnings).toHaveLength(1);
    expect(result.preview.warnings[0]!.row).toBe("3");
    expect(result.preview.warnings[0]!.nik).toBe("EX8002");
    expect(result.preview.warnings[0]!.badgeVariant).toBe("warning");
    // The reference is carried by name until a commit can supply an id — the
    // parser itself still writes nothing into the catalogue it was handed.
    const pendingRow = result.accepted.find((a) => a.key === "EX8002")!;
    expect(pendingRow.parsed.classId).toBeNull();
    expect(pendingRow.parsed.className).toBe("BIGDIGER");
    expect(catalogues.classes.has("bigdiger")).toBe(false);
  });

  test("without manage on that master, the same value still fails its row", async () => {
    const wb = await sheet(HEADERS, unknownClassRows);
    const result = validateWorkbook(
      "u.xlsx",
      unitTarget(empty, catalogues, mayNotCreate),
      wb
    );
    if ("code" in result) throw new Error(result.message);

    expect(result.preview.newCount).toBe(1);
    expect(result.preview.errorCount).toBe(1);
    expect(result.preview.errors[0]!.row).toBe("3");
    expect(result.preview.errors[0]!.issue).toContain("BIGDIGER");
    expect(result.preview.newMasters).toEqual([]);
    expect(result.accepted.some((a) => a.key === "EX8002")).toBe(false);
  });

  test("one addition however many rows name it, counted and cased by the first", async () => {
    const row = (code: string, jenis: string) => [
      code,
      "BIGDIGGER",
      jenis,
      "EX2600-7BH",
      "HITACHI",
      "EXC 2600",
      "Mining Operation",
    ];
    const wb = await sheet(HEADERS, [
      row("EX8001", "DUMTRUCK"),
      row("EX8002", "dumtruck"),
      row("EX8003", "DumTruck"),
    ]);
    const result = validateWorkbook(
      "u.xlsx",
      unitTarget(empty, catalogues, mayCreate),
      wb
    );
    if ("code" in result) throw new Error(result.message);

    // Three warnings — one per row, since each row is where a reader looks —
    // but one catalogue entry, spelled as the first row spelled it.
    expect(result.preview.warnings).toHaveLength(3);
    expect(result.preview.newMasters).toEqual([
      { kind: "jenis-unit", name: "DUMTRUCK", rows: 3 },
    ]);
  });

  test("a genuinely new name carries no near-match flag", async () => {
    const wb = await sheet(HEADERS, [
      [
        "EX8001",
        "BIGDIGGER",
        "BULLDOZER", // nothing in the catalogue is close to this
        "EX2600-7BH",
        "HITACHI",
        "EXC 2600",
        "Mining Operation",
      ],
    ]);
    const result = validateWorkbook(
      "u.xlsx",
      unitTarget(empty, catalogues, mayCreate),
      wb
    );
    if ("code" in result) throw new Error(result.message);
    expect(result.preview.newMasters).toEqual([
      { kind: "jenis-unit", name: "BULLDOZER", rows: 1 },
    ]);
    expect(result.preview.warnings[0]!.issue).toContain("belum ada di master");
  });

  test("two columns naming the same string are two additions", async () => {
    const wb = await sheet(HEADERS, [
      [
        "EX8001",
        "BIGDIGGER",
        "SANY", // not a type
        "EX2600-7BH",
        "SANY", // not a brand either — same string, different catalogue
        "EXC 2600",
        "Mining Operation",
      ],
    ]);
    const result = validateWorkbook(
      "u.xlsx",
      unitTarget(empty, catalogues, mayCreate),
      wb
    );
    if ("code" in result) throw new Error(result.message);
    expect(result.preview.newMasters).toEqual([
      { kind: "jenis-unit", name: "SANY", rows: 1 },
      { kind: "merk-unit", name: "SANY", rows: 1 },
    ]);
  });

  test("an unknown department fails the row, whatever the caller's grants", async () => {
    // A department belongs to a company the unit sheet never names, so it can
    // never be created from here — with `manage` on the department master or
    // without it. Before this rule the pending path would have tried to
    // insert a department with no company, which the NOT NULL constraint
    // turns into a failed import the operator cannot act on.
    const wb = await sheet(HEADERS, [
      [
        "EX8001",
        "BIGDIGGER",
        "EXCAVATOR",
        "EX2600-7BH",
        "HITACHI",
        "EXC 2600",
        "LOGISTIK",
      ],
    ]);
    const result = validateWorkbook(
      "u.xlsx",
      unitTarget(empty, catalogues, mayCreate),
      wb
    );
    if ("code" in result) throw new Error(result.message);
    expect(result.preview.errorCount).toBe(1);
    expect(result.preview.errors[0]!.issue).toContain("LOGISTIK");
    expect(result.preview.errors[0]!.issue).toContain(
      "tidak pernah dibuat lewat import unit"
    );
    expect(result.preview.newMasters).toEqual([]);
    expect(result.accepted).toEqual([]);
  });

  test("a department name two companies hold is refused, naming both", async () => {
    // The row is not wrong — the name is genuinely insufficient: the sheet
    // has no company column, so "MINING OPERATION" no longer says which one.
    const ambiguous = {
      ...catalogues,
      departments: new Map([
        [
          "mining operation",
          [
            { id: "d1", name: "MINING OPERATION", company: "PT UDU" },
            { id: "d2", name: "MINING OPERATION", company: "PT RBS" },
          ],
        ],
      ]),
    };
    const wb = await sheet(HEADERS, [
      [
        "EX8001",
        "BIGDIGGER",
        "EXCAVATOR",
        "EX2600-7BH",
        "HITACHI",
        "EXC 2600",
        "MINING OPERATION",
      ],
    ]);
    const result = validateWorkbook(
      "u.xlsx",
      unitTarget(empty, ambiguous, mayCreate),
      wb
    );
    if ("code" in result) throw new Error(result.message);
    expect(result.preview.errorCount).toBe(1);
    expect(result.preview.errors[0]!.issue).toContain("PT UDU");
    expect(result.preview.errors[0]!.issue).toContain("PT RBS");
    expect(result.accepted).toEqual([]);
  });

  test("a cell naming the unit's own department keeps it, even when ambiguous", async () => {
    // The other half of the ambiguity rule: an untouched export must still
    // re-import cleanly. The unit already knows which `MINING OPERATION` it
    // sits in, so a cell that repeats that name keeps the unit's own
    // department by id rather than refusing or re-resolving it.
    const ambiguous = {
      ...catalogues,
      departments: new Map([
        [
          "mining operation",
          [
            { id: "d1", name: "MINING OPERATION", company: "PT UDU" },
            { id: "d2", name: "MINING OPERATION", company: "PT RBS" },
          ],
        ],
      ]),
    };
    const existing = new Map<string, UnitExisting>([
      [
        "ex8001",
        {
          id: "u1",
          code: "EX8001",
          className: "BIGDIGGER",
          typeName: "EXCAVATOR",
          modelName: "EX2600-7BH",
          brandName: "HITACHI",
          simperCodeName: "EXC 2600",
          departmentId: "d2",
          departmentName: "MINING OPERATION",
          serial: "",
          engineBrand: "",
          description: "",
          ftw: false,
          active: true,
        },
      ],
    ]);
    const wb = await sheet(HEADERS, [
      [
        "EX8001",
        "BIGDIGGER",
        "EXCAVATOR",
        "EX2600-7BH",
        "HITACHI",
        "EXC 2600",
        "MINING OPERATION",
      ],
    ]);
    const result = validateWorkbook(
      "u.xlsx",
      unitTarget(existing, ambiguous, mayCreate),
      wb
    );
    if ("code" in result) throw new Error(result.message);
    expect(result.preview.errorCount).toBe(0);
    expect(result.preview.rows[0]!.kind).toBe("unchanged");
    // d2 — the unit's own, not d1, which a bare-name lookup would have found.
    expect(result.accepted[0]!.parsed.departmentId).toBe("d2");
  });

  test("a blank departemen is a company-wide asset, not a failed row", async () => {
    const wb = await sheet(HEADERS, [
      [
        "EX8001",
        "BIGDIGGER",
        "EXCAVATOR",
        "EX2600-7BH",
        "HITACHI",
        "EXC 2600",
        "", // no owning department
      ],
    ]);
    const result = validateWorkbook(
      "u.xlsx",
      unitTarget(empty, catalogues, mayCreate),
      wb
    );
    if ("code" in result) throw new Error(result.message);
    expect(result.preview.errorCount).toBe(0);
    expect(result.preview.newCount).toBe(1);
    // Null id *and* null name: nothing pending, nothing to create — the column
    // is simply empty, the way `kode_simper` already could be.
    expect(result.accepted[0]!.parsed.departmentId).toBeNull();
    expect(result.accepted[0]!.parsed.departmentName).toBeNull();
    expect(result.preview.newMasters).toEqual([]);
  });

  test("a missing required reference on a new row fails it", async () => {
    const wb = await sheet(["kode", "kelas"], [["EX9001", "BIGDIGGER"]]);
    const result = validateWorkbook(
      "u.xlsx",
      unitTarget(empty, catalogues, mayCreate),
      wb
    );
    if ("code" in result) throw new Error(result.message);
    // A blank column is not an unknown value: there is nothing to create, and
    // creating it is not what an operator who left it blank asked for.
    expect(result.preview.errorCount).toBe(1);
    expect(result.preview.errors[0]!.issue).toContain("wajib diisi");
    expect(result.preview.newMasters).toEqual([]);
  });
});
