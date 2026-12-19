/**
 * The catalogue sheets over HTTP (#303): the export, the blank template, the
 * import preview and the import. The export is the list's own query without
 * its paging and answers the file; preview and import answer in the envelope
 * and refuse a file by throwing. What a row of a file means is
 * `index.import-rows.test.ts`; a department's own positions are
 * `index.jabatan-scope.test.ts`. Needs the test Postgres and Redis:
 *   bun test src/modules/master/test/index.sheets.test.ts
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Elysia } from "elysia";
import ExcelJS from "exceljs";
import { eq, inArray, like, sql } from "drizzle-orm";
import { MASTER_IMPORT_COLUMNS, MASTER_KINDS } from "@universe/contracts";

import { createSession, SESSION_COOKIE } from "../../auth/service";
import { db, schema, type Transaction } from "../../../db/index";
import { redis } from "../../../libs/redis";
import { XLSX_TYPE } from "../../../libs/mime";
import { errorHandler } from "../../../plugins/error-handler";
import { MasterModule } from "../index";

const app = new Elysia().use(errorHandler).use(MasterModule);

const uid = () => crypto.randomUUID().slice(0, 8);
const tag = `ZZ Uji Sheet ${uid()}`;
const nameOf = (who: string) => `${tag} ${who}`;

let cookie = "";
const made = { users: [] as string[], roles: [] as string[] };
/** One company, two of its departments, three positions under them. */
const org = { company: "", deptA: "", deptB: "" };

const get = (path: string) =>
  app.handle(
    new Request(`http://localhost/master/${path}`, { headers: { cookie } })
  );

/** Uploads `rows` under `headers` as the one sheet of a workbook. */
async function upload(
  path: string,
  headers: string[],
  rows: string[][]
): Promise<Response> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("s");
  ws.addRow(headers);
  for (const row of rows) ws.addRow(row);
  return await uploadBytes(path, await wb.xlsx.writeBuffer());
}

async function uploadBytes(
  path: string,
  bytes: ArrayBuffer | ExcelJS.Buffer | string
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

/** The sheet's rows below the header, each as its cells by column name. */
async function sheetOf(res: Response): Promise<Record<string, string>[]> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(await res.arrayBuffer());
  const ws = wb.worksheets[0]!;
  const header = (ws.getRow(1).values as ExcelJS.CellValue[])
    .slice(1)
    .map(String);
  const rows: Record<string, string>[] = [];
  ws.eachRow((row, n) => {
    if (n === 1) return;
    rows.push(
      Object.fromEntries(
        header.map((column, i) => [
          column,
          String(row.getCell(i + 1).value ?? ""),
        ])
      )
    );
  });
  return rows;
}

/** The status, word `code` and fields of a refusal. */
async function refusalOf(res: Response) {
  const body = (await res.json()) as {
    status: number;
    success: boolean;
    code: string;
    errors?: { field: string }[];
  };
  expect(body.success).toBe(false);
  expect(body.status).toBe(res.status);
  return {
    status: res.status,
    code: body.code,
    fields: (body.errors ?? []).map((e) => e.field),
  };
}

/**
 * Resolves once another connection is waiting on a lock: the request under
 * test has passed its lookups and is blocked on the row this test holds.
 */
async function blockedOnLock(): Promise<void> {
  for (let i = 0; i < 200; i++) {
    const rows = (await db.execute(
      sql`select count(*)::int as waiting from pg_stat_activity
          where wait_event_type = 'Lock' and datname = current_database()`
    )) as unknown as { waiting: number }[];
    if ((rows[0]?.waiting ?? 0) > 0) return;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error("the request never waited on the held lock");
}

/**
 * The answer to a request that another write overtakes: `write` is uncommitted
 * while the request reads the file, so only the constraint can refuse it.
 */
async function overtaken(
  write: (tx: Transaction) => Promise<unknown>,
  request: () => Promise<Response>
): Promise<Response> {
  let pending: Promise<Response> | undefined;
  await db.transaction(async (tx) => {
    await write(tx);
    pending = request();
    await blockedOnLock();
  });
  return await pending!;
}

const companyNamed = async (name: string) =>
  await db
    .select()
    .from(schema.companies)
    .where(eq(schema.companies.name, name));

const unitClassNamed = async (name: string) =>
  await db
    .select()
    .from(schema.unitClasses)
    .where(eq(schema.unitClasses.name, name));

beforeAll(async () => {
  if (redis.status === "end") await redis.connect();
  const [role] = await db
    .insert(schema.roles)
    .values({ slug: `zz-sheet-${uid()}`, name: tag, scope: "all" })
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
      name: tag,
      passwordHash: "x",
      roleId: role!.id,
      mustChangePassword: false,
    })
    .returning({ id: schema.users.id });
  made.users.push(user!.id);
  cookie = `${SESSION_COOKIE}=${(await createSession("user", user!.id, "cookie")).id}`;

  const [company] = await db
    .insert(schema.companies)
    .values({ name: nameOf("PT"), code: `ZQ${uid()}` })
    .returning({ id: schema.companies.id });
  org.company = company!.id;
  const [a, b] = await db
    .insert(schema.departments)
    .values([
      { name: nameOf("ALPHA"), companyId: org.company },
      { name: nameOf("BETA"), companyId: org.company },
    ])
    .returning({ id: schema.departments.id });
  org.deptA = a!.id;
  org.deptB = b!.id;
  await db.insert(schema.positions).values([
    {
      name: nameOf("p1"),
      departmentId: org.deptA,
      fleetAllocation: true,
      description: "satu",
    },
    { name: nameOf("p2"), departmentId: org.deptA, active: false },
    { name: nameOf("p3"), departmentId: org.deptB },
  ]);
  await db.insert(schema.unitClasses).values([
    { name: nameOf("KEEP"), description: "tetap" },
    { name: nameOf("EDIT"), description: "lama" },
  ]);
});

afterAll(async () => {
  for (const table of [
    schema.positions,
    schema.departments,
    schema.companies,
    schema.unitClasses,
  ])
    await db.delete(table).where(like(table.name, `${tag}%`));
  await db.delete(schema.users).where(inArray(schema.users.id, made.users));
  await db.delete(schema.roles).where(inArray(schema.roles.id, made.roles));
});

/* ------------------------------------------------------------------ export */

describe("GET /master/:kind/export", () => {
  test("answers the file, not an envelope", async () => {
    const res = await get(`jabatan/export?search=${tag}`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe(XLSX_TYPE);
    expect(res.headers.get("content-disposition")).toBe(
      'attachment; filename="jabatan.xlsx"'
    );
  });

  test("holds what the list shows for the same search, filters and sort, without its paging", async () => {
    for (const query of [
      `search=${tag}`,
      `search=${tag}&sort=name&sortDirection=desc`,
      `search=${tag}&filter[department]=in.${org.deptA}&sort=createdAt`,
      `search=${tag}&filter[status]=in.active&filter[fleet]=in.no`,
    ]) {
      const list = (await (
        await get(`jabatan?${query}&perPage=100`)
      ).json()) as {
        data: { data: { name: string }[] };
      };
      const exported = await sheetOf(
        await get(`jabatan/export?${query}&page=2&perPage=1`)
      );
      expect([query, exported.map((row) => row.nama)]).toEqual([
        query,
        list.data.data.map((row) => row.name),
      ]);
    }
  });

  test("writes a position's owners by name, its flag and its status", async () => {
    const rows = await sheetOf(
      await get(`jabatan/export?search=${tag}&sort=name&sortDirection=asc`)
    );
    expect(rows[0]).toEqual({
      perusahaan: nameOf("PT"),
      departemen: nameOf("ALPHA"),
      nama: nameOf("p1"),
      deskripsi: "satu",
      alokasi_fleet: "TRUE",
      aktif: "TRUE",
    });
  });

  test("a filter the catalogue does not have is a 400, an unknown sort a 422", async () => {
    expect(
      await refusalOf(await get(`departemen/export?filter[fleet]=in.yes`))
    ).toMatchObject({ status: 400, code: "filter_unknown" });
    expect(
      await refusalOf(await get(`departemen/export?sort=nope`))
    ).toMatchObject({ status: 422 });
  });
});

/* ---------------------------------------------------------------- template */

describe("GET /master/:kind/import/template", () => {
  test("answers a file with the import's columns and one example row", async () => {
    for (const kind of MASTER_KINDS) {
      const res = await get(`${kind}/import/template`);
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toBe(XLSX_TYPE);
      expect(res.headers.get("content-disposition")).toBe(
        `attachment; filename="template_${kind}.xlsx"`
      );
      const rows = await sheetOf(res);
      expect([kind, Object.keys(rows[0]!)]).toEqual([
        kind,
        [...MASTER_IMPORT_COLUMNS[kind]],
      ]);
      expect([kind, rows.length, rows[0]!.aktif]).toEqual([kind, 1, "TRUE"]);
    }
  });
});

/* ----------------------------------------------------------------- preview */

describe("POST /master/:kind/import/preview", () => {
  test("answers the preview in the envelope and writes nothing", async () => {
    const res = await upload(
      "kelas-unit/import/preview",
      ["nama", "deskripsi", "aktif"],
      [
        [nameOf("NEW"), "baru", "TRUE"],
        [nameOf("EDIT"), "baru", "TRUE"],
        [nameOf("KEEP"), "tetap", "TRUE"],
      ]
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      status: 200,
      success: true,
      data: {
        fileName: "berkas.xlsx",
        newCount: 1,
        updatedCount: 1,
        unchangedCount: 1,
        errorCount: 0,
        newMasters: [],
      },
    });
    expect(await unitClassNamed(nameOf("NEW"))).toEqual([]);
    expect(await unitClassNamed(nameOf("EDIT"))).toMatchObject([
      { description: "lama" },
    ]);
  });

  test("lists wrong rows rather than refusing them", async () => {
    const res = await upload(
      "kelas-unit/import/preview",
      ["nama", "deskripsi"],
      [["", "tanpa nama"]]
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { data: { errorCount: number } };
    expect(body.data.errorCount).toBe(1);
  });
});

/* ------------------------------------------------------------------ import */

describe("POST /master/:kind/import", () => {
  test("writes the whole file, skips unchanged rows, and answers what it did", async () => {
    const [kept] = await unitClassNamed(nameOf("KEEP"));
    const res = await upload(
      "kelas-unit/import",
      ["nama", "deskripsi", "aktif"],
      [
        [nameOf("FRESH"), "segar", "FALSE"],
        [nameOf("EDIT"), "ubah", "TRUE"],
        [nameOf("KEEP"), "tetap", "TRUE"],
      ]
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      status: 200,
      success: true,
      data: { created: 1, updated: 1, mastersCreated: 0 },
    });
    expect(await unitClassNamed(nameOf("FRESH"))).toMatchObject([
      { description: "segar", active: false },
    ]);
    expect(await unitClassNamed(nameOf("EDIT"))).toMatchObject([
      { description: "ubah" },
    ]);
    // Unchanged, so not rewritten: its place in the list stays where it was.
    expect((await unitClassNamed(nameOf("KEEP")))[0]!.updatedAt).toEqual(
      kept!.updatedAt
    );
  });

  test("an untouched export re-imports with zero changes", async () => {
    for (const kind of ["perusahaan", "departemen", "jabatan"]) {
      const exported = await get(`${kind}/export?search=${tag}`);
      const res = await uploadBytes(
        `${kind}/import`,
        await exported.arrayBuffer()
      );
      expect([kind, res.status]).toEqual([kind, 200]);
      expect([kind, ((await res.json()) as { data: unknown }).data]).toEqual([
        kind,
        { created: 0, updated: 0, mastersCreated: 0 },
      ]);
    }
  });

  test("a file with wrong rows is a 422 on the file, and nothing is written", async () => {
    const res = await upload(
      "kelas-unit/import",
      ["nama", "deskripsi", "aktif"],
      [
        [nameOf("NEVER"), "tidak", "TRUE"],
        ["", "tanpa nama", "TRUE"],
      ]
    );
    expect(await refusalOf(res)).toEqual({
      status: 422,
      code: "import_has_errors",
      fields: ["file"],
    });
    expect(await unitClassNamed(nameOf("NEVER"))).toEqual([]);
  });

  test("a company code another company holds, or one an earlier row claimed, is refused whole", async () => {
    const [held] = await db
      .select({ code: schema.companies.code })
      .from(schema.companies)
      .where(eq(schema.companies.id, org.company));
    const fresh = `ZQ${uid()}`;
    for (const rows of [
      [[nameOf("KODE DIPAKAI"), held!.code.toLowerCase(), "TRUE"]],
      [
        [nameOf("KODE SATU"), fresh, "TRUE"],
        [nameOf("KODE DUA"), fresh.toLowerCase(), "TRUE"],
      ],
    ]) {
      const res = await upload(
        "perusahaan/import",
        ["nama", "kode", "aktif"],
        rows
      );
      expect(await refusalOf(res)).toEqual({
        status: 422,
        code: "import_has_errors",
        fields: ["file"],
      });
    }
    for (const who of ["KODE DIPAKAI", "KODE SATU", "KODE DUA"])
      expect(await companyNamed(nameOf(who))).toEqual([]);
  });

  test("a code only the index catches is the same refusal, and no row of the file is applied", async () => {
    // The race: another write takes the code after the file was read, so the
    // preview passes and the second row's insert is refused mid-transaction.
    const code = `ZQ${uid()}`;
    const res = await overtaken(
      (tx) =>
        tx.insert(schema.companies).values({ name: nameOf("CEPAT"), code }),
      () =>
        upload(
          "perusahaan/import",
          ["nama", "kode", "aktif"],
          [
            [nameOf("LEBIH DULU"), `ZQ${uid()}`, "TRUE"],
            [nameOf("LAMBAT"), code, "TRUE"],
          ]
        )
    );

    expect(await refusalOf(res)).toEqual({
      status: 422,
      code: "import_has_errors",
      fields: ["file"],
    });
    expect(await companyNamed(nameOf("LAMBAT"))).toEqual([]);
    // The earlier row was written inside the same transaction, and went with it.
    expect(await companyNamed(nameOf("LEBIH DULU"))).toEqual([]);
  });
});

/* ------------------------------------------------------ a file it can't read */

describe("a file the import cannot read", () => {
  const noSheet = async () => await new ExcelJS.Workbook().xlsx.writeBuffer();
  const sheet = async (headers: string[]) => {
    const wb = new ExcelJS.Workbook();
    wb.addWorksheet("s").addRow(headers);
    return await wb.xlsx.writeBuffer();
  };
  const FILES: [
    string,
    () => Promise<ArrayBuffer | ExcelJS.Buffer | string>,
  ][] = [
    ["unreadable_file", async () => "bukan xlsx"],
    ["empty_file", noSheet],
    ["unknown_columns", () => sheet(["nama", "warna"])],
    ["missing_columns", () => sheet(["deskripsi", "aktif"])],
  ];

  for (const path of ["import/preview", "import"])
    for (const [code, file] of FILES)
      test(`${path}: ${code} is a 400 on the file, nothing written`, async () => {
        const res = await uploadBytes(`kelas-unit/${path}`, await file());
        expect(await refusalOf(res)).toEqual({
          status: 400,
          code,
          fields: ["file"],
        });
      });
});
