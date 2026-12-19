/**
 * What a row of an imported catalogue file means, through the preview and the
 * import routes: what is new, changed or unchanged, what a blank cell keeps,
 * the near-duplicate warning, and an owned catalogue's rows matched on their
 * owner as well as their name. The routes' answers and refusals are
 * `index.sheets.test.ts`. Needs the test Postgres and Redis:
 *   bun test src/modules/master/test/index.import-rows.test.ts
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Elysia } from "elysia";
import ExcelJS from "exceljs";
import { and, eq, inArray, like } from "drizzle-orm";
import { MASTER_KINDS, type MasterImportPreview } from "@universe/contracts";

import { createSession, SESSION_COOKIE } from "../../auth/service";
import { db, schema } from "../../../db/index";
import { redis } from "../../../libs/redis";
import { XLSX_TYPE } from "../../../libs/mime";
import { errorHandler } from "../../../plugins/error-handler";
import { MasterModule } from "../index";

const app = new Elysia().use(errorHandler).use(MasterModule);

const uid = () => crypto.randomUUID().slice(0, 8);
/** Short and unspaced, so a near-duplicate is judged on what follows it. */
const T = `ZZUJ${uid().toUpperCase()}`;

let cookie = "";
const made = { users: [] as string[], roles: [] as string[] };

async function send(
  path: string,
  bytes: ArrayBuffer | ExcelJS.Buffer
): Promise<Response> {
  const form = new FormData();
  form.append(
    "file",
    new File([bytes as ArrayBuffer], "berkas.xlsx", { type: XLSX_TYPE })
  );
  return await app.handle(
    new Request(`http://localhost/master/${path}`, {
      method: "POST",
      headers: { cookie },
      body: form,
    })
  );
}

async function sheet(headers: string[], rows: string[][]) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("s");
  ws.addRow(headers);
  for (const row of rows) ws.addRow(row);
  return await wb.xlsx.writeBuffer();
}

/** The preview of `rows` under `headers` for one catalogue. */
async function preview(
  kind: string,
  headers: string[],
  rows: string[][]
): Promise<MasterImportPreview> {
  const res = await send(`${kind}/import/preview`, await sheet(headers, rows));
  expect(res.status).toBe(200);
  return ((await res.json()) as { data: MasterImportPreview }).data;
}

/** Imports `rows` under `headers`, and answers what the import did. */
async function imported(kind: string, headers: string[], rows: string[][]) {
  const res = await send(`${kind}/import`, await sheet(headers, rows));
  expect(res.status).toBe(200);
  return ((await res.json()) as { data: { created: number; updated: number } })
    .data;
}

/** The owners the owned catalogues' tests file their rows under. */
const orgOf = {
  company: { udu: "", rbs: "" },
  dept: { uduMining: "", rbsMining: "", uduHrm: "" },
};

beforeAll(async () => {
  if (redis.status === "end") await redis.connect();
  const [role] = await db
    .insert(schema.roles)
    .values({ slug: `zz-rows-${uid()}`, name: T, scope: "all" })
    .returning({ id: schema.roles.id });
  made.roles.push(role!.id);
  await db.insert(schema.rolePermissions).values(
    MASTER_KINDS.map((menuSlug) => ({
      roleId: role!.id,
      menuSlug,
      mode: "manage" as const,
    }))
  );
  const [user] = await db
    .insert(schema.users)
    .values({
      email: `zz-${uid()}@uji.local`,
      name: T,
      passwordHash: "x",
      roleId: role!.id,
      mustChangePassword: false,
    })
    .returning({ id: schema.users.id });
  made.users.push(user!.id);
  cookie = `${SESSION_COOKIE}=${(await createSession("user", user!.id, "cookie")).id}`;
});

afterAll(async () => {
  for (const table of [
    schema.positions,
    schema.departments,
    schema.companies,
    schema.unitClasses,
    schema.unitTypes,
  ])
    await db.delete(table).where(like(table.name, `${T}%`));
  await db.delete(schema.users).where(inArray(schema.users.id, made.users));
  await db.delete(schema.roles).where(inArray(schema.roles.id, made.roles));
});

/* -------------------------------------------------------------- catalogues */

describe("a catalogue row", () => {
  const BIG = `${T}BIGDIGGER`;
  const DUMP = `${T}DUMPTRUCK30T`;
  const HEADERS = ["nama", "deskripsi", "aktif"];

  beforeAll(async () => {
    await db.insert(schema.unitClasses).values([
      { name: BIG, description: "Excavator besar" },
      { name: DUMP, description: "Dump truck 30T" },
    ]);
  });

  test("a blank description keeps the stored one instead of wiping it", async () => {
    // The column left out entirely, which is what an operator does when they
    // only mean to flip a status. It used to clear every description it saw.
    const result = await preview(
      "kelas-unit",
      ["nama", "aktif"],
      [[BIG, "FALSE"]]
    );
    expect(result.errorCount).toBe(0);
    expect(result.rows[0]!.changes).toEqual([
      { field: "aktif", from: "TRUE", to: "FALSE" },
    ]);
  });

  test("a new name close to an existing one is flagged, not refused", async () => {
    const result = await preview("kelas-unit", HEADERS, [
      [`${T}BIGDIGER`, "Excavator besar", "TRUE"],
    ]);
    expect(result.newCount).toBe(1);
    expect(result.errorCount).toBe(0);
    expect(result.warnings).toHaveLength(1);
    expect(result.warnings[0]!.issue).toContain(BIG);
    expect(result.warnings[0]!.badgeVariant).toBe("warning");
  });

  test("the data column carries the row as typed", async () => {
    const result = await preview("kelas-unit", HEADERS, [
      [BIG, "Excavator besar", "TRUE"],
    ]);
    expect(result.rows[0]!.data).toBe(`${BIG} - Excavator besar - TRUE`);
  });

  test("an unchanged file reports nothing new and nothing changed", async () => {
    const result = await preview("kelas-unit", HEADERS, [
      [BIG, "Excavator besar", "TRUE"],
      [DUMP, "Dump truck 30T", "TRUE"],
    ]);
    expect(result.newCount).toBe(0);
    expect(result.updatedCount).toBe(0);
    expect(result.unchangedCount).toBe(2);
    expect(result.errorCount).toBe(0);
  });

  /**
   * The counts being zero must not mean the preview is blank: an operator who
   * re-uploads an export needs to see that their rows were read, or a file that
   * parsed perfectly is indistinguishable from one that was ignored.
   */
  test("unchanged rows are still listed, marked unchanged", async () => {
    const result = await preview("kelas-unit", HEADERS, [
      [BIG, "Excavator besar", "TRUE"],
      [DUMP, "Dump truck 30T", "TRUE"],
    ]);
    expect(result.rows.map((r) => [r.row, r.kind])).toEqual([
      [2, "unchanged"],
      [3, "unchanged"],
    ]);
    expect(result.rows.every((r) => r.changes.length === 0)).toBe(true);
  });

  test("new, changed, and unchanged rows appear together in file order", async () => {
    const result = await preview("kelas-unit", HEADERS, [
      [BIG, "Excavator besar", "TRUE"], // unchanged
      [`${T}SMALLDIGGER`, "Excavator kecil", "TRUE"], // new
      [DUMP, "Dump truck 35T", "TRUE"], // changed
    ]);
    expect(result.rows.map((r) => [r.row, r.kind])).toEqual([
      [2, "unchanged"],
      [3, "new"],
      [4, "updated"],
    ]);
    expect(result.newCount).toBe(1);
    expect(result.updatedCount).toBe(1);
    expect(result.unchangedCount).toBe(1);
  });

  test("an export round-trips through its own import", async () => {
    const exported = await app.handle(
      new Request(`http://localhost/master/kelas-unit/export?search=${T}`, {
        headers: { cookie },
      })
    );
    const res = await send(
      "kelas-unit/import/preview",
      await exported.arrayBuffer()
    );
    const result = ((await res.json()) as { data: MasterImportPreview }).data;
    expect(result.newCount).toBe(0);
    expect(result.updatedCount).toBe(0);
    expect(result.errorCount).toBe(0);
    expect(result.unchangedCount).toBe(2);
  });

  test("names the fields an update would change", async () => {
    const result = await preview("kelas-unit", HEADERS, [
      [BIG, "Excavator raksasa", "FALSE"],
    ]);
    expect(result.updatedCount).toBe(1);
    expect(result.rows[0]!.changes).toEqual([
      { field: "deskripsi", from: "Excavator besar", to: "Excavator raksasa" },
      { field: "aktif", from: "TRUE", to: "FALSE" },
    ]);
  });

  test("a row named twice in one file is refused with the row that claimed it", async () => {
    const result = await preview("kelas-unit", HEADERS, [
      [`${T}ALPHA`, "satu", "TRUE"],
      [`${T}alpha`, "dua", "TRUE"],
    ]);
    expect(result.errorCount).toBe(1);
    expect(result.errors[0]!.row).toBe("3");
    expect(result.errors[0]!.issue).toContain("baris 2");
  });

  test("a company without a code fails the row", async () => {
    const result = await preview(
      "perusahaan",
      ["nama", "kode", "deskripsi", "aktif"],
      [[`${T} PT BARU`, "", "Kontraktor", "TRUE"]]
    );
    expect(result.errorCount).toBe(1);
    expect(result.errors[0]!.issue).toContain("Kode");
  });
});

/* ------------------------------------------------------------ company code */

describe("a company row's code", () => {
  const HEADERS = ["nama", "kode", "deskripsi", "aktif"];
  const HELD = `${T}KH`;
  const HOLDER = `${T} PT PEMEGANG`;
  const OTHER = `${T} PT LAIN`;

  beforeAll(async () => {
    await db.insert(schema.companies).values([
      { name: HOLDER, code: HELD },
      { name: OTHER, code: `${T}KL` },
    ]);
  });

  test("a new company taking a code another company holds fails the row", async () => {
    const result = await preview("perusahaan", HEADERS, [
      [`${T} PT BARU`, HELD.toLowerCase(), "", "TRUE"],
    ]);
    expect(result.errorCount).toBe(1);
    expect(result.newCount).toBe(0);
    expect(result.errors[0]!.issue).toBe(
      `Kode "${HELD.toLowerCase()}" sudah dipakai perusahaan "${HOLDER}"`
    );
  });

  test("an edit taking a code another company holds fails the row", async () => {
    const result = await preview("perusahaan", HEADERS, [
      [OTHER, HELD, "", "TRUE"],
    ]);
    expect(result.errorCount).toBe(1);
    expect(result.updatedCount).toBe(0);
    expect(result.errors[0]!.issue).toBe(
      `Kode "${HELD}" sudah dipakai perusahaan "${HOLDER}"`
    );
  });

  test("a company keeping its own code passes", async () => {
    const result = await preview("perusahaan", HEADERS, [
      [HOLDER, HELD.toLowerCase(), "", "TRUE"],
    ]);
    expect(result.errorCount).toBe(0);
  });

  test("a name holding | or \\ still finds its own entry, code and all", async () => {
    const name = `${T} PT A|B\\C`;
    await db.insert(schema.companies).values({ name, code: `${T}KP` });
    const result = await preview("perusahaan", HEADERS, [
      [name, "", "", "TRUE"],
    ]);
    expect(result.errors).toEqual([]);
    expect(result.rows.map((r) => [r.kind, r.key])).toEqual([
      ["unchanged", name],
    ]);
  });

  test("two rows with one code, in any case, fail the second, naming the company that claimed it", async () => {
    const result = await preview("perusahaan", HEADERS, [
      [`${T} PT SATU`, `${T}KG`, "", "TRUE"],
      [`${T} PT DUA`, `${T}kg`, "", "TRUE"],
    ]);
    expect(result.errorCount).toBe(1);
    expect(result.newCount).toBe(1);
    expect(result.errors[0]!.row).toBe("3");
    expect(result.errors[0]!.issue).toBe(
      `Kode "${T}kg" ganda dalam file ini — sudah dipakai "${T} PT SATU"`
    );
  });
});

/* ---------------------------------------------------------------- unit type */

describe("a unit type row", () => {
  const MANHAUL = `${T}MANHAUL TRUCK`;
  const HEADERS = ["nama", "jenis_alat", "aktif"];
  const kindOf = async (name: string) =>
    (
      await db
        .select({ kind: schema.unitTypes.kind })
        .from(schema.unitTypes)
        .where(eq(schema.unitTypes.name, name))
    )[0]?.kind;

  beforeAll(async () => {
    await db
      .insert(schema.unitTypes)
      .values({ name: MANHAUL, kind: "manhaul" });
  });

  test("an equipment kind reads as a slug or a label, and a blank column keeps it", async () => {
    // Column left out: the kind survives, and nothing is reported as changed.
    const kept = await preview(
      "jenis-unit",
      ["nama", "aktif"],
      [[MANHAUL, "TRUE"]]
    );
    expect(kept.unchangedCount).toBe(1);

    // A label in any case, and a slug, both resolve; a real edit is reported.
    const rows = [
      [MANHAUL, "water truck", "TRUE"],
      [`${T}DOZER`, "dozer", "TRUE"],
    ];
    const edited = await preview("jenis-unit", HEADERS, rows);
    expect(edited.errorCount).toBe(0);
    expect(edited.updatedCount).toBe(1);
    await imported("jenis-unit", HEADERS, rows);
    expect(await kindOf(MANHAUL)).toBe("water-truck");
    expect(await kindOf(`${T}DOZER`)).toBe("dozer");

    // A new type with no kind is `other`, never an error.
    await imported("jenis-unit", ["nama", "aktif"], [[`${T}BUS`, "TRUE"]]);
    expect(await kindOf(`${T}BUS`)).toBe("other");
  });

  test("an unknown equipment kind is a row error, never a quiet `other`", async () => {
    const result = await preview("jenis-unit", HEADERS, [
      [`${T}CRANE`, "kren", "TRUE"],
    ]);
    expect(result.errorCount).toBe(1);
    expect(result.errors[0]!.issue).toContain("kren");
  });
});

/* ------------------------------------------------------- owned catalogues */

/**
 * Departments and positions are identified by their owner as well as their
 * name, and the whole point of that is the case a flat catalogue could not
 * express: the same name under two different owners.
 */
describe("a catalogue that belongs to another", () => {
  const UDU = `${T} PT UNGGUL DINAMIKA UTAMA`;
  const RBS = `${T} PT REZEKI BORNEO SEBUKU`;
  const MINING = `${T} MINING OPERATION`;
  const HRM = `${T} HRM`;
  const HEADERS = ["perusahaan", "nama", "deskripsi", "aktif"];

  const departmentsNamed = async (name: string) =>
    await db
      .select()
      .from(schema.departments)
      .where(eq(schema.departments.name, name));

  beforeAll(async () => {
    const companies = await db
      .insert(schema.companies)
      .values([
        { name: UDU, code: `ZU${uid()}` },
        { name: RBS, code: `ZR${uid()}` },
      ])
      .returning({ id: schema.companies.id });
    orgOf.company.udu = companies[0]!.id;
    orgOf.company.rbs = companies[1]!.id;
    // One `MINING OPERATION` per company — the pair a flat key would collapse.
    const departments = await db
      .insert(schema.departments)
      .values([
        { name: MINING, description: "UDU", companyId: orgOf.company.udu },
        { name: MINING, description: "RBS", companyId: orgOf.company.rbs },
        { name: HRM, companyId: orgOf.company.udu },
      ])
      .returning({ id: schema.departments.id });
    orgOf.dept.uduMining = departments[0]!.id;
    orgOf.dept.rbsMining = departments[1]!.id;
    orgOf.dept.uduHrm = departments[2]!.id;
    await db.insert(schema.positions).values([
      { name: `${T} ADMIN`, departmentId: orgOf.dept.uduHrm },
      {
        name: `${T} OPERATOR DUMP TRUCK`,
        departmentId: orgOf.dept.uduMining,
        fleetAllocation: true,
      },
    ]);
  });

  test("the same name under two owners updates the right one", async () => {
    const rows = [[RBS, MINING, "Produksi Sebuku", "TRUE"]];
    const result = await preview("departemen", HEADERS, rows);
    expect(result.errorCount).toBe(0);
    expect(result.newCount).toBe(0);
    expect(result.updatedCount).toBe(1);

    await imported("departemen", HEADERS, rows);
    // RBS's, not UDU's — matched on the pair rather than on the name.
    const byCompany = Object.fromEntries(
      (await departmentsNamed(MINING)).map((d) => [d.companyId, d.description])
    );
    expect(byCompany).toEqual({
      [orgOf.company.udu]: "UDU",
      [orgOf.company.rbs]: "Produksi Sebuku",
    });
  });

  test("the same name under a new owner is a new row, not a move", async () => {
    const rows = [[RBS, HRM, "Human Resource", "TRUE"]];
    expect((await preview("departemen", HEADERS, rows)).newCount).toBe(1);

    expect(await imported("departemen", HEADERS, rows)).toMatchObject({
      created: 1,
      updated: 0,
    });
    expect(
      (await departmentsNamed(HRM)).map((d) => d.companyId).sort()
    ).toEqual([orgOf.company.udu, orgOf.company.rbs].sort());
  });

  test("an owner the master does not carry fails the row", async () => {
    const result = await preview("departemen", HEADERS, [
      [`${T} PT TIDAK ADA`, MINING, "", "TRUE"],
    ]);
    expect(result.errorCount).toBe(1);
    expect(result.errors[0]!.issue).toContain(`${T} PT TIDAK ADA`);
  });

  test("a blank owner column fails the row rather than defaulting", async () => {
    const result = await preview("departemen", HEADERS, [
      ["", MINING, "", "TRUE"],
    ]);
    expect(result.errorCount).toBe(1);
    expect(result.errors[0]!.issue).toContain("perusahaan");
  });

  test("a position that exists under another department is a new row, not an edit", async () => {
    // The silent-move bug this key exists to prevent (design D6): `ADMIN`
    // lives under UDU / HRM, and the sheet files one under UDU / MINING
    // OPERATION. Matched on the name alone this would read as an *edit*: the
    // import would move the position, and every employee holding it, to
    // another department.
    const headers = ["perusahaan", "departemen", "nama", "aktif"];
    const rows = [[UDU, MINING, `${T} ADMIN`, "TRUE"]];
    const result = await preview("jabatan", headers, rows);
    expect(result.errorCount).toBe(0);
    expect(result.updatedCount).toBe(0);
    expect(result.newCount).toBe(1);

    await imported("jabatan", headers, rows);
    const admins = await db
      .select({ departmentId: schema.positions.departmentId })
      .from(schema.positions)
      .where(eq(schema.positions.name, `${T} ADMIN`));
    expect(admins.map((p) => p.departmentId).sort()).toEqual(
      [orgOf.dept.uduHrm, orgOf.dept.uduMining].sort()
    );
  });

  test("a position's fleet flag round-trips, and a blank column keeps it", async () => {
    const position = [UDU, MINING, `${T} OPERATOR DUMP TRUCK`];
    // Column left out entirely — the flag must survive rather than be cleared.
    const kept = await preview(
      "jabatan",
      ["perusahaan", "departemen", "nama", "aktif"],
      [[...position, "TRUE"]]
    );
    expect(kept.unchangedCount).toBe(1);

    // Stated false — a real edit, reported as one.
    const headers = [
      "perusahaan",
      "departemen",
      "nama",
      "deskripsi",
      "alokasi_fleet",
      "aktif",
    ];
    const rows = [[...position, "", "FALSE", "TRUE"]];
    const cleared = await preview("jabatan", headers, rows);
    expect(cleared.updatedCount).toBe(1);
    expect(cleared.rows[0]!.changes).toEqual([
      { field: "alokasi_fleet", from: "TRUE", to: "FALSE" },
    ]);

    await imported("jabatan", headers, rows);
    const [row] = await db
      .select({ fleetAllocation: schema.positions.fleetAllocation })
      .from(schema.positions)
      .where(
        and(
          eq(schema.positions.name, `${T} OPERATOR DUMP TRUCK`),
          eq(schema.positions.departmentId, orgOf.dept.uduMining)
        )
      );
    expect(row!.fleetAllocation).toBe(false);
  });
});
