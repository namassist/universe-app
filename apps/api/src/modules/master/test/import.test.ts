/**
 * The catalogue import's contract, and the atomicity the commit depends on.
 *
 * Needs the dev Postgres, the same as `db:seed`:
 *   bun --env-file=.env test src/modules/master/test/import.test.ts
 */

import { describe, expect, test } from "bun:test";
import ExcelJS from "exceljs";
import { eq, inArray, sql } from "drizzle-orm";

import { readWorkbook, validateWorkbook } from "@utils";
import { db, schema } from "../../../db/index";
import {
  catalogueTarget,
  catalogueWorkbook,
  type CatalogueExisting,
} from "../import";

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

const catalogue = (rows: CatalogueExisting[]) =>
  new Map(rows.map((r) => [r.name.toLowerCase(), r]));

/* -------------------------------------------------------------- catalogues */

describe("catalogue import", () => {
  const existing = catalogue([
    {
      id: "c1",
      name: "BIGDIGGER",
      description: "Excavator besar",
      active: true,
    },
    {
      id: "c2",
      name: "DUMPTRUCK30T",
      description: "Dump truck 30T",
      active: true,
    },
  ]);

  test("a blank description keeps the stored one instead of wiping it", async () => {
    // The column left out entirely, which is what an operator does when they
    // only mean to flip a status. It used to clear every description it saw.
    const wb = await sheet(["nama", "aktif"], [["BIGDIGGER", "FALSE"]]);
    const result = validateWorkbook(
      "k.xlsx",
      catalogueTarget("kelas-unit", "description", existing),
      wb
    );
    if ("code" in result) throw new Error(result.message);
    expect(result.preview.errorCount).toBe(0);
    expect(result.preview.rows[0]!.changes).toEqual([
      { field: "aktif", from: "TRUE", to: "FALSE" },
    ]);
  });

  test("a new name close to an existing one is flagged, not refused", async () => {
    const wb = await sheet(
      ["nama", "deskripsi", "aktif"],
      [["BIGDIGER", "Excavator besar", "TRUE"]]
    );
    const result = validateWorkbook(
      "k.xlsx",
      catalogueTarget("kelas-unit", "description", existing),
      wb
    );
    if ("code" in result) throw new Error(result.message);
    expect(result.preview.newCount).toBe(1);
    expect(result.preview.errorCount).toBe(0);
    expect(result.preview.warnings).toHaveLength(1);
    expect(result.preview.warnings[0]!.issue).toContain("BIGDIGGER");
    expect(result.preview.warnings[0]!.badgeVariant).toBe("warning");
  });

  test("the data column carries the row as typed", async () => {
    const wb = await sheet(
      ["nama", "deskripsi", "aktif"],
      [["BIGDIGGER", "Excavator besar", "TRUE"]]
    );
    const result = validateWorkbook(
      "k.xlsx",
      catalogueTarget("kelas-unit", "description", existing),
      wb
    );
    if ("code" in result) throw new Error(result.message);
    expect(result.preview.rows[0]!.data).toBe(
      "BIGDIGGER - Excavator besar - TRUE"
    );
  });

  test("an unchanged file reports nothing new and nothing changed", async () => {
    const wb = await sheet(
      ["nama", "deskripsi", "aktif"],
      [
        ["BIGDIGGER", "Excavator besar", "TRUE"],
        ["DUMPTRUCK30T", "Dump truck 30T", "TRUE"],
      ]
    );
    const result = validateWorkbook(
      "k.xlsx",
      catalogueTarget("kelas-unit", "description", existing),
      wb
    );
    if ("code" in result) throw new Error(result.message);
    expect(result.preview.newCount).toBe(0);
    expect(result.preview.updatedCount).toBe(0);
    expect(result.preview.unchangedCount).toBe(2);
    expect(result.preview.errorCount).toBe(0);
  });

  /**
   * The counts being zero must not mean the preview is blank: an operator who
   * re-uploads an export needs to see that their rows were read, or a file that
   * parsed perfectly is indistinguishable from one that was ignored.
   */
  test("unchanged rows are still listed, marked unchanged", async () => {
    const wb = await sheet(
      ["nama", "deskripsi", "aktif"],
      [
        ["BIGDIGGER", "Excavator besar", "TRUE"],
        ["DUMPTRUCK30T", "Dump truck 30T", "TRUE"],
      ]
    );
    const result = validateWorkbook(
      "k.xlsx",
      catalogueTarget("kelas-unit", "description", existing),
      wb
    );
    if ("code" in result) throw new Error(result.message);
    expect(result.preview.rows.length).toBe(2);
    expect(result.preview.rows.map((r) => r.kind)).toEqual([
      "unchanged",
      "unchanged",
    ]);
    expect(result.preview.rows.map((r) => r.row)).toEqual([2, 3]);
    expect(result.preview.rows.every((r) => r.changes.length === 0)).toBe(true);
  });

  test("new, changed, and unchanged rows appear together in file order", async () => {
    const wb = await sheet(
      ["nama", "deskripsi", "aktif"],
      [
        ["BIGDIGGER", "Excavator besar", "TRUE"], // unchanged
        ["SMALLDIGGER", "Excavator kecil", "TRUE"], // new
        ["DUMPTRUCK30T", "Dump truck 35T", "TRUE"], // changed
      ]
    );
    const result = validateWorkbook(
      "k.xlsx",
      catalogueTarget("kelas-unit", "description", existing),
      wb
    );
    if ("code" in result) throw new Error(result.message);
    expect(result.preview.rows.map((r) => [r.row, r.kind])).toEqual([
      [2, "unchanged"],
      [3, "new"],
      [4, "updated"],
    ]);
    expect(result.preview.newCount).toBe(1);
    expect(result.preview.updatedCount).toBe(1);
    expect(result.preview.unchangedCount).toBe(1);
  });

  test("an export round-trips through its own import", async () => {
    const rows = [...existing.values()];
    const buffer = await catalogueWorkbook("kelas-unit", "description", rows);
    const wb = await readWorkbook(
      buffer.buffer.slice(
        buffer.byteOffset,
        buffer.byteOffset + buffer.byteLength
      ) as ArrayBuffer
    );
    if ("code" in wb) throw new Error(wb.message);
    const result = validateWorkbook(
      "k.xlsx",
      catalogueTarget("kelas-unit", "description", existing),
      wb
    );
    if ("code" in result) throw new Error(result.message);
    expect(result.preview.newCount).toBe(0);
    expect(result.preview.updatedCount).toBe(0);
    expect(result.preview.errorCount).toBe(0);
  });

  test("names the fields an update would change", async () => {
    const wb = await sheet(
      ["nama", "deskripsi", "aktif"],
      [["BIGDIGGER", "Excavator raksasa", "FALSE"]]
    );
    const result = validateWorkbook(
      "k.xlsx",
      catalogueTarget("kelas-unit", "description", existing),
      wb
    );
    if ("code" in result) throw new Error(result.message);
    expect(result.preview.updatedCount).toBe(1);
    expect(result.preview.rows[0]!.changes).toEqual([
      { field: "deskripsi", from: "Excavator besar", to: "Excavator raksasa" },
      { field: "aktif", from: "TRUE", to: "FALSE" },
    ]);
  });

  test("a row named twice in one file is refused with the row that claimed it", async () => {
    const wb = await sheet(
      ["nama", "deskripsi", "aktif"],
      [
        ["ALPHA", "satu", "TRUE"],
        ["alpha", "dua", "TRUE"],
      ]
    );
    const result = validateWorkbook(
      "k.xlsx",
      catalogueTarget("kelas-unit", "description", existing),
      wb
    );
    if ("code" in result) throw new Error(result.message);
    expect(result.preview.errorCount).toBe(1);
    expect(result.preview.errors[0]!.row).toBe("3");
    expect(result.preview.errors[0]!.issue).toContain("baris 2");
  });

  test("an unknown column is refused rather than ignored", async () => {
    const wb = await sheet(["nama", "warna"], [["ALPHA", "merah"]]);
    const result = validateWorkbook(
      "k.xlsx",
      catalogueTarget("kelas-unit", "description", existing),
      wb
    );
    expect("code" in result && result.code).toBe("unknown_columns");
  });
});

/* ------------------------------------------------------- owned catalogues */

/**
 * Departments and positions are identified by their owner as well as their
 * name, and the whole point of that is the case a flat catalogue could not
 * express: the same name under two different owners.
 */
describe("a catalogue that belongs to another", () => {
  const departmentShape = {
    parent: {
      columns: ["perusahaan"] as const,
      byPath: new Map([
        ["pt unggul dinamika utama", "k1"],
        ["pt rezeki borneo sebuku", "k2"],
      ]),
      label: "Perusahaan",
    },
  };

  /** One `MINING OPERATION` per company — the pair a flat key would collapse. */
  const existing = new Map([
    [
      "pt unggul dinamika utama|mining operation",
      {
        id: "d1",
        name: "MINING OPERATION",
        description: "UDU",
        path: ["PT UNGGUL DINAMIKA UTAMA"],
        active: true,
      },
    ],
    [
      "pt rezeki borneo sebuku|mining operation",
      {
        id: "d2",
        name: "MINING OPERATION",
        description: "RBS",
        path: ["PT REZEKI BORNEO SEBUKU"],
        active: true,
      },
    ],
  ]);

  const HEADERS = ["perusahaan", "nama", "deskripsi", "aktif"];

  test("the same name under two owners updates the right one", async () => {
    const wb = await sheet(HEADERS, [
      [
        "PT REZEKI BORNEO SEBUKU",
        "MINING OPERATION",
        "Produksi Sebuku",
        "TRUE",
      ],
    ]);
    const result = validateWorkbook(
      "d.xlsx",
      catalogueTarget("departemen", "description", existing, departmentShape),
      wb
    );
    if ("code" in result) throw new Error(result.message);
    expect(result.preview.errorCount).toBe(0);
    expect(result.preview.newCount).toBe(0);
    expect(result.preview.updatedCount).toBe(1);
    // d2, not d1 — matched on the pair rather than on the name.
    expect(result.accepted[0]!.current!.id).toBe("d2");
  });

  test("the same name under a new owner is a new row, not a move", async () => {
    const wb = await sheet(HEADERS, [
      ["PT UNGGUL DINAMIKA UTAMA", "HRM", "Human Resource", "TRUE"],
    ]);
    const result = validateWorkbook(
      "d.xlsx",
      catalogueTarget("departemen", "description", existing, departmentShape),
      wb
    );
    if ("code" in result) throw new Error(result.message);
    expect(result.preview.newCount).toBe(1);
    expect(result.accepted[0]!.parsed.parentId).toBe("k1");
  });

  test("an owner the master does not carry fails the row", async () => {
    const wb = await sheet(HEADERS, [
      ["PT TIDAK ADA", "MINING OPERATION", "", "TRUE"],
    ]);
    const result = validateWorkbook(
      "d.xlsx",
      catalogueTarget("departemen", "description", existing, departmentShape),
      wb
    );
    if ("code" in result) throw new Error(result.message);
    expect(result.preview.errorCount).toBe(1);
    expect(result.preview.errors[0]!.issue).toContain("PT TIDAK ADA");
    expect(result.accepted).toEqual([]);
  });

  test("a blank owner column fails the row rather than defaulting", async () => {
    const wb = await sheet(HEADERS, [["", "MINING OPERATION", "", "TRUE"]]);
    const result = validateWorkbook(
      "d.xlsx",
      catalogueTarget("departemen", "description", existing, departmentShape),
      wb
    );
    if ("code" in result) throw new Error(result.message);
    expect(result.preview.errorCount).toBe(1);
    expect(result.preview.errors[0]!.issue).toContain("perusahaan");
  });

  test("a position that exists under another department is a new row, not an edit", async () => {
    // The silent-move bug this key exists to prevent (design D6): `ADMIN`
    // lives under UDU / HRM, and the sheet files one under UDU / MINING
    // OPERATION. Matched on the name alone this would read as an *edit* — the
    // preview would say "1 updated" and the commit would move the position,
    // and every employee holding it, to another department.
    const positions = new Map([
      [
        "pt unggul dinamika utama|hrm|admin",
        {
          id: "p1",
          name: "ADMIN",
          description: "",
          fleetAllocation: false,
          path: ["PT UNGGUL DINAMIKA UTAMA", "HRM"],
          active: true,
        },
      ],
    ]);
    const shape = {
      hasFleetFlag: true,
      parent: {
        columns: ["perusahaan", "departemen"] as const,
        byPath: new Map([
          ["pt unggul dinamika utama|hrm", "d1"],
          ["pt unggul dinamika utama|mining operation", "d2"],
        ]),
        label: "Departemen",
      },
    };
    const wb = await sheet(
      ["perusahaan", "departemen", "nama", "aktif"],
      [["PT UNGGUL DINAMIKA UTAMA", "MINING OPERATION", "ADMIN", "TRUE"]]
    );
    const result = validateWorkbook(
      "j.xlsx",
      catalogueTarget("jabatan", "description", positions, shape),
      wb
    );
    if ("code" in result) throw new Error(result.message);
    expect(result.preview.errorCount).toBe(0);
    expect(result.preview.updatedCount).toBe(0);
    expect(result.preview.newCount).toBe(1);
    // A new row under its own department — the existing one is never touched.
    expect(result.accepted[0]!.current).toBeUndefined();
    expect(result.accepted[0]!.parsed.parentId).toBe("d2");
  });

  test("a unit type's equipment kind reads as a slug or a label, and a blank column keeps it", async () => {
    const types = new Map([
      [
        "manhaul truck",
        {
          id: "t1",
          name: "MANHAUL TRUCK",
          kind: "manhaul" as const,
          active: true,
        },
      ],
    ]);
    const shape = { hasUnitKind: true };
    const target = () => catalogueTarget("jenis-unit", "none", types, shape);

    // Column left out: the kind survives, and nothing is reported as changed.
    const kept = validateWorkbook(
      "t.xlsx",
      target(),
      await sheet(["nama", "aktif"], [["MANHAUL TRUCK", "TRUE"]])
    );
    if ("code" in kept) throw new Error(kept.message);
    expect(kept.preview.unchangedCount).toBe(1);
    expect(kept.accepted[0]!.parsed.kind).toBe("manhaul");

    // A label in any case, and a slug, both resolve; a real edit is reported.
    const edited = validateWorkbook(
      "t.xlsx",
      target(),
      await sheet(
        ["nama", "jenis_alat", "aktif"],
        [
          ["MANHAUL TRUCK", "water truck", "TRUE"],
          ["DOZER", "dozer", "TRUE"],
        ]
      )
    );
    if ("code" in edited) throw new Error(edited.message);
    expect(edited.preview.errorCount).toBe(0);
    expect(edited.preview.updatedCount).toBe(1);
    expect(edited.accepted[0]!.parsed.kind).toBe("water-truck");
    expect(edited.accepted[1]!.parsed.kind).toBe("dozer");

    // A new type with no kind is `other`, never an error.
    const fresh = validateWorkbook(
      "t.xlsx",
      target(),
      await sheet(["nama", "aktif"], [["BUS", "TRUE"]])
    );
    if ("code" in fresh) throw new Error(fresh.message);
    expect(fresh.accepted[0]!.parsed.kind).toBe("other");
  });

  test("an unknown equipment kind is a row error, never a quiet `other`", async () => {
    const result = validateWorkbook(
      "t.xlsx",
      catalogueTarget("jenis-unit", "none", new Map(), { hasUnitKind: true }),
      await sheet(["nama", "jenis_alat", "aktif"], [["CRANE", "kren", "TRUE"]])
    );
    if ("code" in result) throw new Error(result.message);
    expect(result.preview.errorCount).toBe(1);
    expect(result.preview.errors[0]!.issue).toContain("kren");
  });

  test("a position's fleet flag round-trips, and a blank column keeps it", async () => {
    const positions = new Map([
      [
        "pt unggul dinamika utama|mining operation|operator dump truck",
        {
          id: "p1",
          name: "OPERATOR DUMP TRUCK",
          description: "",
          fleetAllocation: true,
          path: ["PT UNGGUL DINAMIKA UTAMA", "MINING OPERATION"],
          active: true,
        },
      ],
    ]);
    const shape = {
      hasFleetFlag: true,
      parent: {
        columns: ["perusahaan", "departemen"] as const,
        byPath: new Map([["pt unggul dinamika utama|mining operation", "d1"]]),
        label: "Departemen",
      },
    };
    const headers = [
      "perusahaan",
      "departemen",
      "nama",
      "deskripsi",
      "alokasi_fleet",
      "aktif",
    ];

    // Column left out entirely — the flag must survive rather than be cleared.
    const kept = validateWorkbook(
      "j.xlsx",
      catalogueTarget("jabatan", "description", positions, shape),
      await sheet(
        ["perusahaan", "departemen", "nama", "aktif"],
        [
          [
            "PT UNGGUL DINAMIKA UTAMA",
            "MINING OPERATION",
            "OPERATOR DUMP TRUCK",
            "TRUE",
          ],
        ]
      )
    );
    if ("code" in kept) throw new Error(kept.message);
    expect(kept.preview.unchangedCount).toBe(1);
    expect(kept.accepted[0]!.parsed.fleetAllocation).toBe(true);

    // Stated false — a real edit, reported as one.
    const cleared = validateWorkbook(
      "j.xlsx",
      catalogueTarget("jabatan", "description", positions, shape),
      await sheet(headers, [
        [
          "PT UNGGUL DINAMIKA UTAMA",
          "MINING OPERATION",
          "OPERATOR DUMP TRUCK",
          "",
          "FALSE",
          "TRUE",
        ],
      ])
    );
    if ("code" in cleared) throw new Error(cleared.message);
    expect(cleared.preview.updatedCount).toBe(1);
    expect(cleared.preview.rows[0]!.changes).toEqual([
      { field: "alokasi_fleet", from: "TRUE", to: "FALSE" },
    ]);
  });

  test("a company without a code fails the row", async () => {
    const wb = await sheet(
      ["nama", "kode", "deskripsi", "aktif"],
      [["PT BARU", "", "Kontraktor", "TRUE"]]
    );
    const result = validateWorkbook(
      "k.xlsx",
      catalogueTarget("perusahaan", "description", new Map(), {
        hasCode: true,
      }),
      wb
    );
    if ("code" in result) throw new Error(result.message);
    expect(result.preview.errorCount).toBe(1);
    expect(result.preview.errors[0]!.issue).toContain("Kode");
  });
});

/* ---------------------------------------------------------------- atomicity */

describe("commit atomicity", () => {
  /**
   * The commit writes every row of a file inside one `db.transaction`, so a
   * failure part-way leaves nothing applied.
   *
   * Driven directly rather than through the route, because the route cannot be
   * made to fail: the preview refuses every in-file conflict before a commit is
   * allowed to start, so there is no request that gets half-way. What is worth
   * asserting is therefore the mechanism the commit relies on — that a throw
   * inside the transaction takes the earlier inserts with it.
   */
  test("a failure part-way through leaves no row from that file applied", async () => {
    const names = ["ZZ Uji Satu", "ZZ Uji Dua", "ZZ Uji Tiga"];
    const before = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(schema.unitBrands);

    await expect(
      db.transaction(async (tx) => {
        await tx.insert(schema.unitBrands).values({ name: names[0]! });
        await tx.insert(schema.unitBrands).values({ name: names[1]! });
        throw new Error("simulated failure part-way through the file");
      })
    ).rejects.toThrow("simulated failure");

    const after = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(schema.unitBrands);
    expect(after[0]!.count).toBe(before[0]!.count);

    const survivors = await db
      .select({ name: schema.unitBrands.name })
      .from(schema.unitBrands)
      .where(inArray(schema.unitBrands.name, names));
    expect(survivors).toEqual([]);
  });

  test("a successful commit applies every row", async () => {
    const names = ["ZZ Uji Empat", "ZZ Uji Lima"];
    await db.transaction(async (tx) => {
      for (const name of names)
        await tx.insert(schema.unitBrands).values({ name });
    });
    const written = await db
      .select({ name: schema.unitBrands.name })
      .from(schema.unitBrands)
      .where(inArray(schema.unitBrands.name, names));
    expect(written.length).toBe(2);

    await db
      .delete(schema.unitBrands)
      .where(inArray(schema.unitBrands.name, names));
  });

  test("the case-insensitive index is what refuses a duplicate name", async () => {
    // Cleared first: a run that failed before its cleanup would otherwise leave
    // the row behind and make every later run fail on the *setup* insert, which
    // reads as the assertion failing when it never got to run.
    await db
      .delete(schema.unitBrands)
      .where(sql`lower(${schema.unitBrands.name}) = 'zz uji unik'`);
    const [row] = await db
      .insert(schema.unitBrands)
      .values({ name: "ZZ Uji Unik" })
      .returning({ id: schema.unitBrands.id });
    // Wrapped in an async call: a Drizzle query builder is a thenable, not a
    // Promise, and `expect().rejects` wants the real thing.
    await expect(
      (async () =>
        db.insert(schema.unitBrands).values({ name: "zz uji unik" }))()
    ).rejects.toThrow();
    await db.delete(schema.unitBrands).where(eq(schema.unitBrands.id, row!.id));
  });
});
