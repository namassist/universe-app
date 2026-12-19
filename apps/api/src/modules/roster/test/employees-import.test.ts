/**
 * The employee import's contract. Pure: no store.
 */

import { describe, expect, test } from "bun:test";
import ExcelJS from "exceljs";

import { readWorkbook, validateWorkbook } from "@utils";
import {
  employeeTarget,
  employeeWorkbook,
  skillText,
  type EmployeeCatalogues,
  type EmployeeExisting,
} from "../employees-import";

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

describe("employee import", () => {
  const named = (
    id: string,
    name: string
  ): [string, { id: string; name: string }] => [
    name.toLowerCase(),
    { id, name },
  ];
  /**
   * Departments and positions are keyed by their owner, not by their name —
   * `MINING OPERATION` and `ADMIN` each name several rows now, so the lookup
   * has to say which one.
   */
  const owned = (
    id: string,
    key: string,
    name: string
  ): [string, { id: string; name: string }] => [
    key.toLowerCase(),
    { id, name },
  ];

  const catalogues: EmployeeCatalogues = {
    companies: new Map([named("k1", "PT Unggul Dinamika Utama")]),
    positions: new Map([
      owned(
        "j1",
        "PT Unggul Dinamika Utama|Mining Operation|Driver OHT",
        "Driver OHT"
      ),
    ]),
    departments: new Map([
      owned(
        "d1",
        "PT Unggul Dinamika Utama|Mining Operation",
        "Mining Operation"
      ),
    ]),
    messes: new Map([named("m1", "Mess A")]),
    simperTypes: new Map([named("t1", "F")]),
    simperCodes: new Map([named("s1", "OHT 777"), named("s2", "OHT 773")]),
  };

  const HEADERS = [
    "nik",
    "nama",
    "perusahaan",
    "jabatan",
    "departemen",
    "kode_simper",
  ];
  const row = (
    nik: string,
    nama: string,
    jabatan = "Driver OHT",
    kode = "OHT 777"
  ) => [
    nik,
    nama,
    "PT Unggul Dinamika Utama",
    jabatan,
    "Mining Operation",
    kode,
  ];

  const empty = new Map<string, EmployeeExisting>();

  /** Stands in for the caller's `manage` grants on the master menus. */
  const mayCreate = () => true;
  const mayNotCreate = () => false;

  const budi: EmployeeExisting = {
    id: "e1",
    nik: "503220421",
    name: "Budi Santoso",
    email: "budi.santoso@ungguldinamika.co.id",
    companyName: "PT Unggul Dinamika Utama",
    positionName: "Driver OHT",
    departmentName: "Mining Operation",
    messName: "Mess A",
    simperTypeName: "F",
    joinDate: "2022-03-01",
    status: "aktif",
    simperNo: "F-2022-0421",
    simperExp: "2027-03-14",
    skills: ["OHT 777", "OHT 773"],
    license: "SIM BII Umum",
    mcu: "Fit",
    mcuExp: "2027-01-15",
    blood: "O",
    medical: "",
    block: "Blok 1",
    room: "A-12",
    phone: "0812-3456-7890",
    emergency: "Siti Santoso (istri)",
  };

  /** An employee who operates nothing — no permit, no codes, no mess. */
  const sari: EmployeeExisting = {
    ...budi,
    id: "e2",
    nik: "505200233",
    name: "Sari Lestari",
    email: null,
    messName: null,
    simperTypeName: null,
    simperNo: "",
    simperExp: null,
    skills: [],
    license: "",
    block: "",
    room: "",
    phone: "",
    emergency: "",
  };

  test("an export round-trips through its own import, unchanged", async () => {
    const buffer = await employeeWorkbook([budi, sari]);
    const wb = await readWorkbook(
      buffer.buffer.slice(
        buffer.byteOffset,
        buffer.byteOffset + buffer.byteLength
      ) as ArrayBuffer
    );
    if ("code" in wb) throw new Error(wb.message);
    const existing = new Map([
      [budi.nik.toLowerCase(), budi],
      [sari.nik.toLowerCase(), sari],
    ]);
    const result = validateWorkbook(
      "k.xlsx",
      employeeTarget(existing, catalogues, mayCreate),
      wb
    );
    if ("code" in result) throw new Error(result.message);
    // The whole point of one column list serving both directions: an untouched
    // export reads back as "nothing to do", not as "everything changed".
    expect(result.preview.newCount).toBe(0);
    expect(result.preview.updatedCount).toBe(0);
    expect(result.preview.unchangedCount).toBe(2);
    expect(result.preview.errorCount).toBe(0);
    expect(result.preview.newMasters).toEqual([]);
  });

  test("several codes in one cell become several skills", async () => {
    const wb = await sheet(HEADERS, [
      row("601", "Operator Baru", "Driver OHT", "OHT 777; OHT 773"),
    ]);
    const result = validateWorkbook(
      "k.xlsx",
      employeeTarget(empty, catalogues, mayCreate),
      wb
    );
    if ("code" in result) throw new Error(result.message);
    expect(result.preview.errorCount).toBe(0);
    expect(result.accepted[0]!.parsed.skillIds.sort()).toEqual(["s1", "s2"]);
  });

  test("codes are matched ignoring case and surrounding whitespace", async () => {
    const wb = await sheet(HEADERS, [
      row("602", "Operator Dua", "Driver OHT", "  oht 777 ;oht 773"),
    ]);
    const result = validateWorkbook(
      "k.xlsx",
      employeeTarget(empty, catalogues, mayCreate),
      wb
    );
    if ("code" in result) throw new Error(result.message);
    expect(result.preview.errorCount).toBe(0);
    // Stored as the catalogue spells them, not as the sheet did.
    expect(result.accepted[0]!.parsed.skillNames).toEqual([
      "OHT 773",
      "OHT 777",
    ]);
  });

  test("the same code twice in one cell is held once", async () => {
    const wb = await sheet(HEADERS, [
      row("603", "Operator Tiga", "Driver OHT", "OHT 777; oht 777"),
    ]);
    const result = validateWorkbook(
      "k.xlsx",
      employeeTarget(empty, catalogues, mayCreate),
      wb
    );
    if ("code" in result) throw new Error(result.message);
    expect(result.accepted[0]!.parsed.skillIds).toEqual(["s1"]);
  });

  test("an empty skills cell is an employee with no skills, not an error", async () => {
    const wb = await sheet(HEADERS, [
      row("604", "Admin Baru", "Driver OHT", ""),
    ]);
    const result = validateWorkbook(
      "k.xlsx",
      employeeTarget(empty, catalogues, mayCreate),
      wb
    );
    if ("code" in result) throw new Error(result.message);
    expect(result.preview.errorCount).toBe(0);
    expect(result.preview.newCount).toBe(1);
    expect(result.accepted[0]!.parsed.skillIds).toEqual([]);
  });

  test("a blank skills cell on an existing row keeps the codes it has", async () => {
    // The same rule every other optional column follows. Otherwise a file that
    // simply omits the column strips every operator of every qualification —
    // and produces no error at all while doing it.
    const wb = await sheet(["nik", "nama"], [[budi.nik, "Budi Santoso"]]);
    const result = validateWorkbook(
      "k.xlsx",
      employeeTarget(
        new Map([[budi.nik.toLowerCase(), budi]]),
        catalogues,
        mayCreate
      ),
      wb
    );
    if ("code" in result) throw new Error(result.message);
    expect(result.preview.errorCount).toBe(0);
    expect(result.accepted[0]!.parsed.skillIds.sort()).toEqual(["s1", "s2"]);
    expect(result.preview.rows[0]!.kind).toBe("unchanged");
  });

  test("the same NIK on two rows fails the second, naming the first", async () => {
    const wb = await sheet(HEADERS, [row("605", "Satu"), row("605", "Dua")]);
    const result = validateWorkbook(
      "k.xlsx",
      employeeTarget(empty, catalogues, mayCreate),
      wb
    );
    if ("code" in result) throw new Error(result.message);
    expect(result.preview.errorCount).toBe(1);
    expect(result.preview.errors[0]!.row).toBe("3");
    expect(result.preview.errors[0]!.issue).toContain("baris 2");
  });

  /**
   * The one asymmetry in the import (design D11), asserted at the grant level
   * that would make every other column permissive.
   */
  test("an unknown qualification code fails the row even with manage on kode-simper", async () => {
    const wb = await sheet(HEADERS, [
      row("606", "Operator Salah Ketik", "Driver OHT", "OHT 7777"),
    ]);
    const result = validateWorkbook(
      "k.xlsx",
      employeeTarget(empty, catalogues, mayCreate),
      wb
    );
    if ("code" in result) throw new Error(result.message);
    expect(result.preview.errorCount).toBe(1);
    expect(result.preview.errors[0]!.row).toBe("2");
    expect(result.preview.errors[0]!.issue).toContain("OHT 7777");
    // Nothing is offered for creation, at any grant.
    expect(result.preview.newMasters).toEqual([]);
    expect(result.accepted).toEqual([]);
  });

  test("the refusal explains itself rather than saying only 'not found'", async () => {
    const wb = await sheet(HEADERS, [
      row("607", "Operator Salah Ketik", "Driver OHT", "OHT 7777"),
    ]);
    const result = validateWorkbook(
      "k.xlsx",
      employeeTarget(empty, catalogues, mayCreate),
      wb
    );
    if ("code" in result) throw new Error(result.message);
    const issue = result.preview.errors[0]!.issue;
    // Five columns offer an addition and this one refuses; without the reason
    // in place, the refusal reads as a defect.
    expect(issue).toContain("tidak pernah dibuat lewat import");
    expect(issue).toContain("Kode SIMPER");
  });

  /**
   * A position belongs to a department, so an unknown one is not a name
   * nobody has typed yet — it is a pairing that does not exist. Creating it
   * would mean filing it under a department this import inferred.
   */
  test("an unknown position fails its row and is never created", async () => {
    const wb = await sheet(HEADERS, [
      row("608", "Jabatan Baru", "Foreman Pit"),
    ]);
    const result = validateWorkbook(
      "k.xlsx",
      employeeTarget(empty, catalogues, mayCreate),
      wb
    );
    if ("code" in result) throw new Error(result.message);
    expect(result.preview.errorCount).toBe(1);
    // The message names both halves of the pair, because either one may be the
    // typo — and says where to fix it.
    const issue = result.preview.errors[0]!.issue;
    expect(issue).toContain("Foreman Pit");
    expect(issue).toContain("Mining Operation");
    expect(issue).toContain("menu Jabatan");
    expect(result.preview.newMasters).toEqual([]);
    expect(result.accepted).toEqual([]);
  });

  test("the same holds without manage on jabatan — the grant is not the reason", async () => {
    const wb = await sheet(HEADERS, [
      row("609", "Jabatan Baru", "Foreman Pit"),
    ]);
    const result = validateWorkbook(
      "k.xlsx",
      employeeTarget(empty, catalogues, mayNotCreate),
      wb
    );
    if ("code" in result) throw new Error(result.message);
    expect(result.preview.errorCount).toBe(1);
    expect(result.preview.errors[0]!.issue).toContain("Foreman Pit");
    expect(result.preview.newMasters).toEqual([]);
    expect(result.accepted).toEqual([]);
  });

  test("a department under the wrong company fails the row", async () => {
    // The department exists — under a different company. Keyed on the name
    // alone this would have resolved and attached the person to a stranger.
    const wb = await sheet(HEADERS, [
      [
        "611",
        "Perusahaan Salah",
        "PT Lain",
        "Driver OHT",
        "Mining Operation",
        "",
      ],
    ]);
    const result = validateWorkbook(
      "k.xlsx",
      employeeTarget(empty, catalogues, mayCreate),
      wb
    );
    if ("code" in result) throw new Error(result.message);
    expect(result.preview.errorCount).toBe(1);
    expect(result.preview.errors[0]!.issue).toContain("Mining Operation");
    expect(result.accepted).toEqual([]);
  });

  test("a missing required reference on a new row fails it", async () => {
    const wb = await sheet(
      ["nik", "nama", "perusahaan"],
      [["610", "Tanpa Departemen", "PT Unggul Dinamika Utama"]]
    );
    const result = validateWorkbook(
      "k.xlsx",
      employeeTarget(empty, catalogues, mayCreate),
      wb
    );
    if ("code" in result) throw new Error(result.message);
    expect(result.preview.errorCount).toBe(1);
    expect(result.preview.errors[0]!.issue).toContain("wajib diisi");
  });

  test("a status outside the vocabulary fails its row", async () => {
    const wb = await sheet(
      [...HEADERS, "status"],
      [[...row("611", "Cuti Panjang"), "cuti"]]
    );
    const result = validateWorkbook(
      "k.xlsx",
      employeeTarget(empty, catalogues, mayCreate),
      wb
    );
    if ("code" in result) throw new Error(result.message);
    // `cuti` was a status in the static port and is not one any more (D7): it
    // belongs to the roster, which is dated, and this column is not.
    expect(result.preview.errorCount).toBe(1);
    expect(result.preview.errors[0]!.issue).toContain("aktif");
  });

  test("a malformed date fails its row rather than being read as something else", async () => {
    const wb = await sheet(
      [...HEADERS, "tanggal_masuk"],
      [[...row("612", "Tanggal Aneh"), "01/03/2022"]]
    );
    const result = validateWorkbook(
      "k.xlsx",
      employeeTarget(empty, catalogues, mayCreate),
      wb
    );
    if ("code" in result) throw new Error(result.message);
    expect(result.preview.errorCount).toBe(1);
    expect(result.preview.errors[0]!.issue).toContain("YYYY-MM-DD");
  });

  test("a date shaped right but absent from the calendar fails its row", async () => {
    // The shape check alone let "2027-01-32" through: it matches
    // YYYY-MM-DD perfectly and only Postgres knows January has 31 days. The
    // import's whole job is to refuse a bad cell by name, not to hand the
    // driver something it will throw on halfway through a sheet.
    for (const bad of [
      "2027-01-32",
      "2026-02-30",
      "2026-13-01",
      "2026-00-10",
    ]) {
      const wb = await sheet(
        [...HEADERS, "tanggal_masuk"],
        [[...row(`61${bad.slice(-2)}`, "Tanggal Mustahil"), bad]]
      );
      const result = validateWorkbook(
        "k.xlsx",
        employeeTarget(empty, catalogues, mayCreate),
        wb
      );
      if ("code" in result) throw new Error(result.message);
      expect(result.preview.errorCount).toBe(1);
      expect(result.preview.errors[0]!.issue).toContain(bad);
    }
  });

  test("a reordered skills cell is not a change", async () => {
    const wb = await sheet(
      ["nik", "kode_simper"],
      [[budi.nik, "OHT 773; OHT 777"]]
    );
    const result = validateWorkbook(
      "k.xlsx",
      employeeTarget(
        new Map([[budi.nik.toLowerCase(), budi]]),
        catalogues,
        mayCreate
      ),
      wb
    );
    if ("code" in result) throw new Error(result.message);
    expect(result.preview.rows[0]!.kind).toBe("unchanged");
    expect(skillText(["OHT 777", "OHT 773"])).toBe("OHT 773; OHT 777");
  });

  test("names the fields an update would change", async () => {
    const wb = await sheet(
      ["nik", "jabatan", "kamar"],
      [[budi.nik, "Driver OHT", "A-15"]]
    );
    const result = validateWorkbook(
      "k.xlsx",
      employeeTarget(
        new Map([[budi.nik.toLowerCase(), budi]]),
        catalogues,
        mayCreate
      ),
      wb
    );
    if ("code" in result) throw new Error(result.message);
    expect(result.preview.updatedCount).toBe(1);
    expect(result.preview.rows[0]!.changes).toEqual([
      { field: "kamar", from: "A-12", to: "A-15" },
    ]);
  });

  describe("the email column", () => {
    const withBudi = () =>
      employeeTarget(
        new Map([[budi.nik.toLowerCase(), budi]]),
        catalogues,
        mayCreate
      );

    test("takes a company address, stored lowercased", async () => {
      const wb = await sheet(
        [...HEADERS, "email"],
        [[...row("610", "Operator Email"), " Op.Email@UnggulDinamika.co.id "]]
      );
      const result = validateWorkbook(
        "k.xlsx",
        employeeTarget(empty, catalogues, mayCreate),
        wb
      );
      if ("code" in result) throw new Error(result.message);
      expect(result.preview.errorCount).toBe(0);
      expect(result.accepted[0]!.parsed.email).toBe(
        "op.email@ungguldinamika.co.id"
      );
    });

    test("is optional: a new row without it has no email", async () => {
      const wb = await sheet(HEADERS, [row("611", "Tanpa Email")]);
      const result = validateWorkbook(
        "k.xlsx",
        employeeTarget(empty, catalogues, mayCreate),
        wb
      );
      if ("code" in result) throw new Error(result.message);
      expect(result.preview.errorCount).toBe(0);
      expect(result.accepted[0]!.parsed.email).toBeNull();
    });

    test("fails the row for another domain", async () => {
      const wb = await sheet(
        [...HEADERS, "email"],
        [[...row("612", "Email Pribadi"), "budi@gmail.com"]]
      );
      const result = validateWorkbook(
        "k.xlsx",
        employeeTarget(empty, catalogues, mayCreate),
        wb
      );
      if ("code" in result) throw new Error(result.message);
      expect(result.preview.errorCount).toBe(1);
      expect(result.preview.errors[0]!.issue).toBe(
        'Email "budi@gmail.com" bukan alamat @ungguldinamika.co.id'
      );
    });

    test("a blank cell on an existing row keeps the email it has", async () => {
      const wb = await sheet(["nik", "email"], [[budi.nik, ""]]);
      const result = validateWorkbook("k.xlsx", withBudi(), wb);
      if ("code" in result) throw new Error(result.message);
      expect(result.accepted[0]!.parsed.email).toBe(budi.email);
      expect(result.preview.rows[0]!.kind).toBe("unchanged");
    });

    test("a new address on an existing row is a change, case aside", async () => {
      const wb = await sheet(
        ["nik", "email"],
        [[budi.nik, "Budi.S@ungguldinamika.co.id"]]
      );
      const result = validateWorkbook("k.xlsx", withBudi(), wb);
      if ("code" in result) throw new Error(result.message);
      expect(result.preview.rows[0]!.changes).toEqual([
        {
          field: "email",
          from: "budi.santoso@ungguldinamika.co.id",
          to: "budi.s@ungguldinamika.co.id",
        },
      ]);
    });
  });
});
