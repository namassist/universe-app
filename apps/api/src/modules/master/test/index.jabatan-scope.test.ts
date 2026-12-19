/**
 * A `dept`-scoped caller holding `manage` on `jabatan` may write positions of
 * their own department only, through every route that writes one.
 * Needs the dev Postgres and Redis:
 *   bun --env-file=.env test src/modules/master/test/index.jabatan-scope.test.ts
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Elysia } from "elysia";
import ExcelJS from "exceljs";
import { eq, inArray } from "drizzle-orm";

import { createSession, SESSION_COOKIE } from "../../auth/service";
import { db, schema } from "../../../db/index";
import { redis } from "../../../libs/redis";
import { errorHandler } from "../../../plugins/error-handler";
import { MasterModule } from "../index";
import { XLSX_TYPE } from "../../../libs/mime";

const app = new Elysia().use(errorHandler).use(MasterModule);

const uid = () => crypto.randomUUID().slice(0, 8);
const tag = `ZZ Uji Jabatan ${uid()}`;

const made = {
  users: [] as string[],
  roles: [] as string[],
  employees: [] as string[],
  positions: [] as string[],
  companies: [] as string[],
  departments: [] as string[],
};

let companyId = "";
let companyName = "";
let departmentA = "";
let departmentB = "";
let positionA = "";
let positionB = "";
let deptAdmin: { cookie: string; id: string };
let viewOnly: { cookie: string; id: string };
let noNik: { cookie: string; id: string };
let superAdmin: { cookie: string; id: string };

async function makeRole(
  scope: "all" | "dept",
  grants: [string, "view" | "manage"][]
) {
  const [role] = await db
    .insert(schema.roles)
    .values({ slug: `zz-jab-${uid()}`, name: tag, scope })
    .returning({ id: schema.roles.id });
  made.roles.push(role!.id);
  await db
    .insert(schema.rolePermissions)
    .values(
      grants.map(([menuSlug, mode]) => ({ roleId: role!.id, menuSlug, mode }))
    );
  return role!.id;
}

async function makeUser(roleId: string, nik: string | null) {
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
  return { id: user!.id, cookie: `${SESSION_COOKIE}=${session.id}` };
}

const send = (method: string, path: string, cookie: string, body?: unknown) =>
  app.handle(
    new Request(`http://localhost${path}`, {
      method,
      headers: body
        ? { cookie, "content-type": "application/json" }
        : { cookie },
      ...(body ? { body: JSON.stringify(body) } : {}),
    })
  );

async function upload(
  path: string,
  cookie: string,
  rows: { departemen: string; nama: string }[]
) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("jabatan");
  ws.addRow(["perusahaan", "departemen", "nama"]);
  for (const r of rows) ws.addRow([companyName, r.departemen, r.nama]);
  const form = new FormData();
  form.append(
    "file",
    new File([await wb.xlsx.writeBuffer()], "jabatan.xlsx", {
      type: XLSX_TYPE,
    })
  );
  return app.handle(
    new Request(`http://localhost${path}`, {
      method: "POST",
      headers: { cookie },
      body: form,
    })
  );
}

/** The status and the word `code` of an answer. */
const answer = async (res: Response) => ({
  status: res.status,
  code: ((await res.json()) as { code?: string }).code,
});

const FOREIGN = { status: 403, code: "position_other_department" };
const UNKNOWN = { status: 403, code: "own_department_unknown" };

const exists = async (id: string) =>
  (
    await db
      .select({ id: schema.positions.id })
      .from(schema.positions)
      .where(eq(schema.positions.id, id))
  ).length === 1;

beforeAll(async () => {
  if (redis.status === "end") await redis.connect();

  companyName = `${tag} PT`;
  const [company] = await db
    .insert(schema.companies)
    .values({ name: companyName, code: `ZZ${uid()}` })
    .returning({ id: schema.companies.id });
  companyId = company!.id;
  made.companies.push(companyId);

  const [a] = await db
    .insert(schema.departments)
    .values({ name: `${tag} A`, companyId })
    .returning({ id: schema.departments.id });
  const [b] = await db
    .insert(schema.departments)
    .values({ name: `${tag} B`, companyId })
    .returning({ id: schema.departments.id });
  departmentA = a!.id;
  departmentB = b!.id;
  made.departments.push(departmentA, departmentB);

  const [pa] = await db
    .insert(schema.positions)
    .values({ name: `${tag} pa`, departmentId: departmentA })
    .returning({ id: schema.positions.id });
  const [pb] = await db
    .insert(schema.positions)
    .values({ name: `${tag} pb`, departmentId: departmentB })
    .returning({ id: schema.positions.id });
  positionA = pa!.id;
  positionB = pb!.id;
  made.positions.push(positionA, positionB);

  const nik = `ZZJ${uid()}`;
  const [emp] = await db
    .insert(schema.employees)
    .values({
      nik,
      name: tag,
      companyId,
      positionId: positionA,
      departmentId: departmentA,
    })
    .returning({ id: schema.employees.id });
  made.employees.push(emp!.id);

  const grants: [string, "view" | "manage"][] = [
    ["jabatan", "manage"],
    ["departemen", "view"],
    ["perusahaan", "view"],
  ];
  deptAdmin = await makeUser(await makeRole("dept", grants), nik);
  noNik = await makeUser(await makeRole("dept", grants), null);
  viewOnly = await makeUser(
    await makeRole("dept", [["jabatan", "view"]]),
    null
  );
  superAdmin = await makeUser(await makeRole("all", grants), null);
});

afterAll(async () => {
  if (made.employees.length)
    await db
      .delete(schema.employees)
      .where(inArray(schema.employees.id, made.employees));
  if (made.users.length)
    await db.delete(schema.users).where(inArray(schema.users.id, made.users));
  if (made.roles.length)
    await db.delete(schema.roles).where(inArray(schema.roles.id, made.roles));
  await db
    .delete(schema.positions)
    .where(inArray(schema.positions.departmentId, made.departments));
  if (made.departments.length)
    await db
      .delete(schema.departments)
      .where(inArray(schema.departments.id, made.departments));
  if (made.companies.length)
    await db
      .delete(schema.companies)
      .where(inArray(schema.companies.id, made.companies));
});

describe("reads stay unscoped", () => {
  test("a dept caller lists every department's positions and catalogues", async () => {
    const r = await send(
      "GET",
      `/master/jabatan?search=${encodeURIComponent(tag)}`,
      deptAdmin.cookie
    );
    expect(r.status).toBe(200);
    const ids = (
      (await r.json()) as { data: { data: { id: string }[] } }
    ).data.data.map((x) => x.id);
    expect(ids).toContain(positionA);
    expect(ids).toContain(positionB);
    expect(
      (await send("GET", "/master/departemen", deptAdmin.cookie)).status
    ).toBe(200);
  });
});

describe("create", () => {
  test("own department is allowed", async () => {
    const r = await send("POST", "/master/jabatan", deptAdmin.cookie, {
      name: `${tag} baru`,
      departmentId: departmentA,
    });
    expect(r.status).toBe(201);
  });

  test("another department is refused with 403, nothing written", async () => {
    const r = await send("POST", "/master/jabatan", deptAdmin.cookie, {
      name: `${tag} selundup`,
      departmentId: departmentB,
    });
    expect(await answer(r)).toEqual(FOREIGN);
    const rows = await db
      .select({ id: schema.positions.id })
      .from(schema.positions)
      .where(eq(schema.positions.name, `${tag} selundup`));
    expect(rows.length).toBe(0);
  });

  test("a dept caller whose NIK has no department is refused", async () => {
    const r = await send("POST", "/master/jabatan", noNik.cookie, {
      name: `${tag} x`,
      departmentId: departmentA,
    });
    expect(await answer(r)).toEqual(UNKNOWN);
  });

  test("scope all may create anywhere", async () => {
    const r = await send("POST", "/master/jabatan", superAdmin.cookie, {
      name: `${tag} semua`,
      departmentId: departmentB,
    });
    expect(r.status).toBe(201);
  });

  test("view alone cannot create", async () => {
    const r = await send("POST", "/master/jabatan", viewOnly.cookie, {
      name: `${tag} v`,
      departmentId: departmentA,
    });
    expect(await answer(r)).toEqual({ status: 403, code: "forbidden" });
  });
});

describe("update", () => {
  test("own department's position may be edited", async () => {
    const r = await send(
      "PATCH",
      `/master/jabatan/${positionA}`,
      deptAdmin.cookie,
      {
        description: "ok",
      }
    );
    expect(r.status).toBe(200);
  });

  test("another department's position is refused with 403 and unchanged", async () => {
    const r = await send(
      "PATCH",
      `/master/jabatan/${positionB}`,
      deptAdmin.cookie,
      {
        name: `${tag} diubah`,
      }
    );
    expect(await answer(r)).toEqual(FOREIGN);
    const [row] = await db
      .select({ name: schema.positions.name })
      .from(schema.positions)
      .where(eq(schema.positions.id, positionB));
    expect(row!.name).toBe(`${tag} pb`);
  });

  test("a dept caller whose NIK has no department is refused", async () => {
    const r = await send(
      "PATCH",
      `/master/jabatan/${positionA}`,
      noNik.cookie,
      {
        description: "x",
      }
    );
    expect(await answer(r)).toEqual(UNKNOWN);
  });

  test("an id that names no position is a 404, not another department's", async () => {
    const r = await send(
      "PATCH",
      `/master/jabatan/${crypto.randomUUID()}`,
      deptAdmin.cookie,
      { description: "x" }
    );
    expect(await answer(r)).toEqual({ status: 404, code: "master_not_found" });
  });

  test("a department id in the body never moves a position", async () => {
    await send("PATCH", `/master/jabatan/${positionA}`, deptAdmin.cookie, {
      description: "pindah",
      departmentId: departmentB,
    });
    const [row] = await db
      .select({ d: schema.positions.departmentId })
      .from(schema.positions)
      .where(eq(schema.positions.id, positionA));
    expect(row!.d).toBe(departmentA);
  });

  test("scope all may edit any", async () => {
    const r = await send(
      "PATCH",
      `/master/jabatan/${positionB}`,
      superAdmin.cookie,
      {
        description: "ok",
      }
    );
    expect(r.status).toBe(200);
  });
});

describe("delete", () => {
  test("another department's position is refused with 403 and kept", async () => {
    const r = await send(
      "DELETE",
      `/master/jabatan/${positionB}`,
      deptAdmin.cookie
    );
    expect(await answer(r)).toEqual(FOREIGN);
    expect(await exists(positionB)).toBe(true);
  });

  test("an id that names no position is a 404, and a caller without a department a 403", async () => {
    const missing = await send(
      "DELETE",
      `/master/jabatan/${crypto.randomUUID()}`,
      deptAdmin.cookie
    );
    expect(await answer(missing)).toEqual({
      status: 404,
      code: "master_not_found",
    });
    const r = await send(
      "DELETE",
      `/master/jabatan/${positionA}`,
      noNik.cookie
    );
    expect(await answer(r)).toEqual(UNKNOWN);
    expect(await exists(positionA)).toBe(true);
  });

  test("own department's position may be deleted", async () => {
    const [p] = await db
      .insert(schema.positions)
      .values({ name: `${tag} hapus`, departmentId: departmentA })
      .returning({ id: schema.positions.id });
    const r = await send(
      "DELETE",
      `/master/jabatan/${p!.id}`,
      deptAdmin.cookie
    );
    expect(r.status).toBe(200);
    expect(await exists(p!.id)).toBe(false);
  });

  test("bulk delete naming one foreign position refuses the whole call", async () => {
    const [p] = await db
      .insert(schema.positions)
      .values({ name: `${tag} bulk`, departmentId: departmentA })
      .returning({ id: schema.positions.id });
    const r = await send(
      "POST",
      "/master/jabatan/bulk-delete",
      deptAdmin.cookie,
      {
        ids: [p!.id, positionB],
      }
    );
    expect(await answer(r)).toEqual(FOREIGN);
    expect(await exists(p!.id)).toBe(true);
    expect(await exists(positionB)).toBe(true);
  });

  test("bulk delete by a caller without a department refuses the whole call", async () => {
    const r = await send("POST", "/master/jabatan/bulk-delete", noNik.cookie, {
      ids: [positionA],
    });
    expect(await answer(r)).toEqual(UNKNOWN);
    expect(await exists(positionA)).toBe(true);
  });

  test("bulk delete of own positions works", async () => {
    const [p] = await db
      .insert(schema.positions)
      .values({ name: `${tag} bulk2`, departmentId: departmentA })
      .returning({ id: schema.positions.id });
    const r = await send(
      "POST",
      "/master/jabatan/bulk-delete",
      deptAdmin.cookie,
      {
        ids: [p!.id],
      }
    );
    expect(r.status).toBe(200);
    expect(await exists(p!.id)).toBe(false);
  });
});

describe("import", () => {
  test("a sheet touching another department is refused and writes nothing", async () => {
    const rows = [
      { departemen: `${tag} A`, nama: `${tag} imp-a` },
      { departemen: `${tag} B`, nama: `${tag} imp-b` },
    ];
    const r = await upload("/master/jabatan/import", deptAdmin.cookie, rows);
    expect(await answer(r)).toEqual(FOREIGN);
    const written = await db
      .select({ id: schema.positions.id })
      .from(schema.positions)
      .where(inArray(schema.positions.name, [`${tag} imp-a`, `${tag} imp-b`]));
    expect(written.length).toBe(0);
    const p = await upload(
      "/master/jabatan/import/preview",
      deptAdmin.cookie,
      rows
    );
    expect(await answer(p)).toEqual(FOREIGN);
  });

  test("a sheet within the own department imports", async () => {
    const r = await upload("/master/jabatan/import", deptAdmin.cookie, [
      { departemen: `${tag} A`, nama: `${tag} imp-ok` },
    ]);
    expect(r.status).toBe(200);
  });

  test("a path that joins to a foreign position's never reaches it", async () => {
    // Own department "<tag> HR|OPS" and a foreign "<tag> HR" holding
    // "OPS|<tag> sopir": joined with "|", both rows read
    // `PT|<tag> HR|OPS|<tag> sopir`, and the row once updated the foreign one.
    const [own, foreign] = await db
      .insert(schema.departments)
      .values([
        { name: `${tag} HR|OPS`, companyId },
        { name: `${tag} HR`, companyId },
      ])
      .returning({ id: schema.departments.id });
    made.departments.push(own!.id, foreign!.id);
    const [victim] = await db
      .insert(schema.positions)
      .values({ name: `OPS|${tag} sopir`, departmentId: foreign!.id })
      .returning({ id: schema.positions.id });
    const nik = `ZZJ${uid()}`;
    const [emp] = await db
      .insert(schema.employees)
      .values({
        nik,
        name: tag,
        companyId,
        positionId: positionA,
        departmentId: own!.id,
      })
      .returning({ id: schema.employees.id });
    made.employees.push(emp!.id);
    const caller = await makeUser(
      await makeRole("dept", [["jabatan", "manage"]]),
      nik
    );

    const r = await upload("/master/jabatan/import", caller.cookie, [
      { departemen: `${tag} HR|OPS`, nama: `${tag} sopir` },
    ]);

    // A new position of the caller's own department, not an edit of the other.
    expect(r.status).toBe(200);
    expect(((await r.json()) as { data: unknown }).data).toEqual({
      created: 1,
      updated: 0,
      mastersCreated: 0,
    });
    const [untouched] = await db
      .select({ name: schema.positions.name })
      .from(schema.positions)
      .where(eq(schema.positions.id, victim!.id));
    expect(untouched!.name).toBe(`OPS|${tag} sopir`);
    const mine = await db
      .select({ departmentId: schema.positions.departmentId })
      .from(schema.positions)
      .where(eq(schema.positions.name, `${tag} sopir`));
    expect(mine).toEqual([{ departmentId: own!.id }]);
  });

  test("scope all imports into any department", async () => {
    const r = await upload("/master/jabatan/import", superAdmin.cookie, [
      { departemen: `${tag} B`, nama: `${tag} imp-all` },
    ]);
    expect(r.status).toBe(200);
  });
});
