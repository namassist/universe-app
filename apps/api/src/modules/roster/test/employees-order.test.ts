/**
 * The register reads most recently edited first, the inactive last (owner,
 * 2026-12-02). Driven through the real routes; `updated_at` is observed only
 * through the order of `GET /employees`, never read back from the column.
 * Needs the dev Postgres and Redis:
 *   bun --env-file=.env test src/modules/roster/test/employees-order.test.ts
 *
 * Fixtures write `created_at` / `updated_at` directly to set the scene; the
 * assertions never do.
 */

import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
} from "bun:test";
import { Elysia } from "elysia";
import ExcelJS from "exceljs";
import { eq, inArray } from "drizzle-orm";

import { createSession, SESSION_COOKIE } from "../../auth/service";
import { db, schema } from "../../../db/index";
import { redis } from "../../../libs/redis";
import { deletePhoto } from "../../../libs/storage";
import { reconcileInductionHolds } from "../../allocation/induction-hold";
import { employeesRoutes } from "../employees";

const app = new Elysia().use(employeesRoutes);

const uid = () => crypto.randomUUID().slice(0, 8);
const tag = `ZZ Uji Urutan ${uid()}`;

const made = {
  users: [] as string[],
  roles: [] as string[],
  employees: [] as string[],
  positions: [] as string[],
  companies: [] as string[],
  departments: [] as string[],
};

let companyId = "";
let departmentId = "";
let positionId = "";
let admin: { cookie: string };

type Person = { id: string; nik: string; name: string };
/** Labels sort the way the name tie-break should: A before B. */
let a: Person, b: Person, c: Person, d: Person, gone: Person, clerk: Person;

const DAY = 86_400_000;
const ago = (days: number) => new Date(Date.now() - days * DAY);

/* ------------------------------------------------------------- fixtures */

async function makeEmployee(
  label: string,
  status: "aktif" | "nonaktif" = "aktif"
) {
  const nik = `ZZ${label}${uid()}`;
  const name = `${tag} ${label}`;
  const [row] = await db
    .insert(schema.employees)
    .values({ nik, name, companyId, positionId, departmentId, status })
    .returning({ id: schema.employees.id });
  made.employees.push(row!.id);
  return { id: row!.id, nik, name } satisfies Person;
}

/** The scene every test starts from: d is the freshest edit, `gone` newer still. */
async function settle(
  stamps: Record<string, { created: Date; updated: Date }>
) {
  for (const [id, at] of Object.entries(stamps))
    await db
      .update(schema.employees)
      .set({ createdAt: at.created, updatedAt: at.updated })
      .where(eq(schema.employees.id, id));
}

const baseline = async () => {
  await db
    .update(schema.employees)
    .set({ status: "aktif" })
    .where(inArray(schema.employees.id, [a.id, b.id, c.id, d.id]));
  await settle({
    [clerk.id]: { created: ago(50), updated: ago(50) },
    [a.id]: { created: ago(40), updated: ago(40) },
    [b.id]: { created: ago(30), updated: ago(30) },
    [c.id]: { created: ago(20), updated: ago(20) },
    [d.id]: { created: ago(10), updated: ago(10) },
    [gone.id]: { created: ago(1), updated: ago(1) },
  });
};

async function sessionFor(roleId: string, nik: string | null) {
  const [user] = await db
    .insert(schema.users)
    .values({
      nik,
      email: nik ? null : `zz-${uid()}@uji.local`,
      name: tag,
      passwordHash: "x",
      roleId,
      mustChangePassword: false,
    })
    .returning({ id: schema.users.id });
  made.users.push(user!.id);
  const session = await createSession("user", user!.id, "cookie");
  return { cookie: `${SESSION_COOKIE}=${session.id}` };
}

/* -------------------------------------------------------------- requests */

const send = (method: string, path: string, body?: unknown) =>
  app.handle(
    new Request(`http://localhost${path}`, {
      method,
      headers: body
        ? { cookie: admin.cookie, "content-type": "application/json" }
        : { cookie: admin.cookie },
      ...(body ? { body: JSON.stringify(body) } : {}),
    })
  );

/** The fixture people in register order, by label. The clerk only holds the account. */
async function order(): Promise<string[]> {
  const res = await send("GET", `/employees?q=${encodeURIComponent(tag)}`);
  expect(res.status).toBe(200);
  const { rows } = (await res.json()) as { rows: { name: string }[] };
  return rows
    .map((r) => r.name.slice(tag.length + 1))
    .filter((label) => label !== "Clerk");
}

const upload = (nik: string, file: File | Blob, name: string) => {
  const form = new FormData();
  form.append("file", file, name);
  return app.handle(
    new Request(`http://localhost/employees/${nik}/photo`, {
      method: "POST",
      headers: { cookie: admin.cookie },
      body: form,
    })
  );
};

/** The department's own export, as a workbook the import accepts back. */
async function exported() {
  const res = await send("GET", "/employees/export");
  expect(res.status).toBe(200);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(await res.arrayBuffer());
  return wb;
}

async function importSheet(wb: ExcelJS.Workbook) {
  const form = new FormData();
  form.append(
    "file",
    new File([await wb.xlsx.writeBuffer()], "karyawan.xlsx", {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    })
  );
  const res = await app.handle(
    new Request("http://localhost/employees/import", {
      method: "POST",
      headers: { cookie: admin.cookie },
      body: form,
    })
  );
  expect(res.status).toBe(200);
  return (await res.json()) as { created: number; updated: number };
}

/** Rewrites one cell of the row holding `nik`, by the header's text. */
function setCell(wb: ExcelJS.Workbook, nik: string, header: string, v: string) {
  const ws = wb.worksheets[0]!;
  const headers = ws.getRow(1).values as (string | undefined)[];
  const col = headers.findIndex(
    (h) => String(h ?? "").toLowerCase() === header
  );
  expect(col).toBeGreaterThan(0);
  const nikCol = headers.findIndex(
    (h) => String(h ?? "").toLowerCase() === "nik"
  );
  let touched = false;
  ws.eachRow((row, n) => {
    if (n > 1 && String(row.getCell(nikCol).value) === nik) {
      row.getCell(col).value = v;
      touched = true;
    }
  });
  expect(touched).toBe(true);
}

/* ------------------------------------------------------------- lifecycle */

beforeAll(async () => {
  if (redis.status === "end") await redis.connect();

  const [company] = await db
    .insert(schema.companies)
    .values({ name: tag, code: `ZZ${uid()}` })
    .returning({ id: schema.companies.id });
  companyId = company!.id;
  made.companies.push(companyId);

  const [dept] = await db
    .insert(schema.departments)
    .values({ name: tag, companyId })
    .returning({ id: schema.departments.id });
  departmentId = dept!.id;
  made.departments.push(departmentId);

  const [position] = await db
    .insert(schema.positions)
    .values({ name: tag, departmentId, fleetAllocation: true })
    .returning({ id: schema.positions.id });
  positionId = position!.id;
  made.positions.push(positionId);

  a = await makeEmployee("A");
  b = await makeEmployee("B");
  c = await makeEmployee("C");
  d = await makeEmployee("D");
  gone = await makeEmployee("Gone", "nonaktif");
  clerk = await makeEmployee("Clerk");

  // Department-scoped, so the export (and so the import) holds only fixtures.
  const [role] = await db
    .insert(schema.roles)
    .values({ slug: `zz-urutan-${uid()}`, name: tag, scope: "dept" })
    .returning({ id: schema.roles.id });
  made.roles.push(role!.id);
  await db
    .insert(schema.rolePermissions)
    .values({ roleId: role!.id, menuSlug: "employees", mode: "manage" });
  admin = await sessionFor(role!.id, clerk.nik);
});

beforeEach(baseline);

afterAll(async () => {
  const files = made.employees.length
    ? await db
        .select({ f: schema.employees.photoFileName })
        .from(schema.employees)
        .where(inArray(schema.employees.id, made.employees))
    : [];
  for (const { f } of files) if (f) await deletePhoto(f);
  if (made.employees.length) {
    await db
      .delete(schema.inductionHolds)
      .where(inArray(schema.inductionHolds.employeeId, made.employees));
    await db
      .delete(schema.rosterDays)
      .where(inArray(schema.rosterDays.employeeId, made.employees));
  }
  await db
    .delete(schema.rosterDocuments)
    .where(eq(schema.rosterDocuments.departmentId, departmentId));
  if (made.users.length)
    await db.delete(schema.users).where(inArray(schema.users.id, made.users));
  if (made.roles.length)
    await db.delete(schema.roles).where(inArray(schema.roles.id, made.roles));
  if (made.employees.length)
    await db
      .delete(schema.employees)
      .where(inArray(schema.employees.id, made.employees));
  if (made.positions.length)
    await db
      .delete(schema.positions)
      .where(inArray(schema.positions.id, made.positions));
  if (made.departments.length)
    await db
      .delete(schema.departments)
      .where(inArray(schema.departments.id, made.departments));
  if (made.companies.length)
    await db
      .delete(schema.companies)
      .where(inArray(schema.companies.id, made.companies));
});

/* ------------------------------------------------------------- the order */

describe("the register's order", () => {
  test("the inactive come last, however recently they were edited", async () => {
    // `gone` was edited the most recently of all.
    expect(await order()).toEqual(["D", "C", "B", "A", "Gone"]);
  });

  test("standby sits with the active, not with the inactive", async () => {
    await db
      .update(schema.employees)
      .set({ status: "standby" })
      .where(eq(schema.employees.id, a.id));
    expect(await order()).toEqual(["D", "C", "B", "A", "Gone"]);
  });

  test("an equal edit time falls back to the newest created", async () => {
    await settle({
      [a.id]: { created: ago(40), updated: ago(5) },
      [b.id]: { created: ago(30), updated: ago(5) },
      [c.id]: { created: ago(20), updated: ago(5) },
      [d.id]: { created: ago(10), updated: ago(5) },
    });
    expect(await order()).toEqual(["D", "C", "B", "A", "Gone"]);
  });

  test("then by name", async () => {
    const same = { created: ago(5), updated: ago(5) };
    await settle({ [a.id]: same, [b.id]: same, [c.id]: same, [d.id]: same });
    expect(await order()).toEqual(["A", "B", "C", "D", "Gone"]);
  });
});

/* -------------------------------------------------- what counts as an edit */

describe("an admin's edit moves the employee to the top", () => {
  test("saving the form", async () => {
    const res = await send("PATCH", `/employees/${a.nik}`, { room: "12" });
    expect(res.status).toBe(200);
    expect(await order()).toEqual(["A", "D", "C", "B", "Gone"]);
  });

  test("saving only the skills", async () => {
    const res = await send("PATCH", `/employees/${b.nik}`, { skillIds: [] });
    expect(res.status).toBe(200);
    expect(await order()).toEqual(["B", "D", "C", "A", "Gone"]);
  });

  test("saving a form that changes nothing still counts", async () => {
    const res = await send("PATCH", `/employees/${a.nik}`, { name: a.name });
    expect(res.status).toBe(200);
    expect(await order()).toEqual(["A", "D", "C", "B", "Gone"]);
  });

  test("uploading a photo", async () => {
    const png = new Uint8Array([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    ]);
    const res = await upload(
      a.nik,
      new File([png], "foto.png", { type: "image/png" }),
      "foto.png"
    );
    expect(res.status).toBe(200);
    expect(await order()).toEqual(["A", "D", "C", "B", "Gone"]);
  });

  test("a refused photo does not", async () => {
    const res = await upload(
      a.nik,
      new File(["bukan gambar"], "x.txt", { type: "text/plain" }),
      "x.txt"
    );
    expect(res.status).toBe(422);
    expect(await order()).toEqual(["D", "C", "B", "A", "Gone"]);
  });
});

describe("an import moves only the rows it changes", () => {
  test("re-importing an untouched export moves nobody", async () => {
    const result = await importSheet(await exported());
    expect(result.updated).toBe(0);
    expect(await order()).toEqual(["D", "C", "B", "A", "Gone"]);
  });

  test("a row that changed moves to the top, the unchanged ones stay put", async () => {
    const wb = await exported();
    setCell(wb, b.nik, "kamar", "77");
    const result = await importSheet(wb);
    expect(result.updated).toBe(1);
    expect(await order()).toEqual(["B", "D", "C", "A", "Gone"]);
  });
});

/* ------------------------------------------------------ the induction hold */

describe("the induction hold", () => {
  const FIRST_DAY_BACK = "1999-08-11";

  async function rosterOf(employeeId: string, codes: ("CR" | "D")[]) {
    const [doc] = await db
      .insert(schema.rosterDocuments)
      .values({
        departmentId,
        month: "1999-08-01",
        fileName: tag,
        status: "aktif",
        source: "unggul",
      })
      .returning({ id: schema.rosterDocuments.id });
    for (const [i, code] of codes.entries())
      await db.insert(schema.rosterDays).values({
        documentId: doc!.id,
        employeeId,
        date: `1999-08-${String(10 + i).padStart(2, "0")}`,
        code,
      });
  }

  test("flipping someone to standby and back moves nobody", async () => {
    await rosterOf(a.id, ["CR", "D"]);

    await reconcileInductionHolds(FIRST_DAY_BACK);
    const res = await send("GET", `/employees?q=${encodeURIComponent(a.name)}`);
    const {
      rows: [held],
    } = (await res.json()) as {
      rows: { status: string; inductionHold: boolean }[];
    };
    expect(held).toMatchObject({ status: "standby", inductionHold: true });
    expect(await order()).toEqual(["D", "C", "B", "A", "Gone"]);

    // The day after, the hold ends and the status flips back.
    await reconcileInductionHolds("1999-08-12");
    expect(await order()).toEqual(["D", "C", "B", "A", "Gone"]);
  });
});
