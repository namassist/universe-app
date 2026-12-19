/**
 * Creating, editing and deleting a catalogue entry: what each answers, every
 * refusal with its status, code and field, and that a refused write wrote
 * nothing. A department's own positions are `index.jabatan-scope.test.ts`.
 * Needs the test Postgres and Redis:
 *   bun test src/modules/master/test/index.writes.test.ts
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Elysia } from "elysia";
import { eq, like, sql } from "drizzle-orm";
import { MASTER_KINDS } from "@universe/contracts";

import { createSession, SESSION_COOKIE } from "../../auth/service";
import { db, schema, type Transaction } from "../../../db/index";
import { redis } from "../../../libs/redis";
import { errorHandler } from "../../../plugins/error-handler";
import { MasterModule } from "../index";

const app = new Elysia().use(errorHandler).use(MasterModule);
const uid = () => crypto.randomUUID().slice(0, 8);
const run = uid().toUpperCase();
const tag = `ZZ Uji Simpan ${run}`;
const nameOf = (who: string) => `${tag} ${who}`;
const codeOf = (who: string) => `ZS${run}${who}`;

let cookie = "";
let userId = "";
let roleId = "";
/** The owners every test may use: two companies, one department. */
const owner = { companyA: "", companyB: "", department: "" };

const send = (method: string, path: string, body?: unknown) =>
  app.handle(
    new Request(`http://localhost/master/${path}`, {
      method,
      headers: body
        ? { cookie, "content-type": "application/json" }
        : { cookie },
      ...(body ? { body: JSON.stringify(body) } : {}),
    })
  );

type Refusal = {
  status: number;
  success: boolean;
  code: string;
  message: string;
  errors?: { field: string; message: string }[];
};

/** The refusal's status, code and fields: what the caller branches on. */
async function refusalOf(
  res: Response
): Promise<{ status: number; code: string; fields: string[] }> {
  const body = (await res.json()) as Refusal;
  expect(body.success).toBe(false);
  expect(body.status).toBe(res.status);
  return {
    status: res.status,
    code: body.code,
    fields: [...new Set((body.errors ?? []).map((e) => e.field))],
  };
}

/** The success a write answers: the envelope with nothing in it. */
async function expectWritten(res: Response, status: 200 | 201): Promise<void> {
  expect(res.status).toBe(status);
  expect(await res.json()).toMatchObject({ status, success: true, data: null });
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
 * while the request looks, so only the constraint can refuse it.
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

const messNamed = async (name: string) =>
  await db.select().from(schema.mess).where(eq(schema.mess.name, name));

async function addMess(who: string): Promise<string> {
  const [row] = await db
    .insert(schema.mess)
    .values({ name: nameOf(who) })
    .returning({ id: schema.mess.id });
  return row!.id;
}

async function addCompany(who: string): Promise<string> {
  const [row] = await db
    .insert(schema.companies)
    .values({ name: nameOf(who), code: codeOf(who) })
    .returning({ id: schema.companies.id });
  return row!.id;
}

async function addDepartment(who: string, companyId: string): Promise<string> {
  const [row] = await db
    .insert(schema.departments)
    .values({ name: nameOf(who), companyId })
    .returning({ id: schema.departments.id });
  return row!.id;
}

beforeAll(async () => {
  if (redis.status === "end") await redis.connect();
  const [role] = await db
    .insert(schema.roles)
    .values({ slug: `zz-simpan-${uid()}`, name: tag, scope: "all" })
    .returning({ id: schema.roles.id });
  roleId = role!.id;
  await db.insert(schema.rolePermissions).values(
    MASTER_KINDS.map((menuSlug) => ({
      roleId,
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
      roleId,
      mustChangePassword: false,
    })
    .returning({ id: schema.users.id });
  userId = user!.id;
  cookie = `${SESSION_COOKIE}=${(await createSession("user", userId, "cookie")).id}`;
  owner.companyA = await addCompany("PT A");
  owner.companyB = await addCompany("PT B");
  owner.department = await addDepartment("dept", owner.companyA);
});

afterAll(async () => {
  // From the outside in; the name is the run's own on every row.
  for (const table of [
    schema.positions,
    schema.departments,
    schema.companies,
    schema.mess,
    schema.unitTypes,
  ])
    await db.delete(table).where(like(table.name, `${tag}%`));
  await db.delete(schema.users).where(eq(schema.users.id, userId));
  await db.delete(schema.roles).where(eq(schema.roles.id, roleId));
});

describe("POST /master/:kind", () => {
  test("creates the entry, answers 201 with no data, and trims what was typed", async () => {
    const res = await send("POST", "perusahaan", {
      name: `  ${nameOf("baru")} `,
      code: ` ${codeOf("N")} `,
      description: " uraian ",
      active: false,
    });

    await expectWritten(res, 201);
    expect(await companyNamed(nameOf("baru"))).toMatchObject([
      { code: codeOf("N"), description: "uraian", active: false },
    ]);
  });

  test("a field the catalogue does not have is ignored", async () => {
    const res = await send("POST", "mess", {
      name: nameOf("asing"),
      code: codeOf("X"),
      description: "x",
      companyId: owner.companyA,
    });

    await expectWritten(res, 201);
    expect(await messNamed(nameOf("asing"))).toHaveLength(1);
  });

  test("a name that differs only in case is master_exists, on the name", async () => {
    await addMess("ganda");
    const res = await send("POST", "mess", { name: nameOf("GANDA") });

    expect(await refusalOf(res)).toEqual({
      status: 422,
      code: "master_exists",
      fields: ["name"],
    });
    expect(await messNamed(nameOf("GANDA"))).toHaveLength(0);
  });

  test("a name under one owner is taken there and free under another", async () => {
    await addDepartment("HRM", owner.companyA);
    const taken = await send("POST", "departemen", {
      name: nameOf("hrm"),
      companyId: owner.companyA,
    });
    const free = await send("POST", "departemen", {
      name: nameOf("hrm"),
      companyId: owner.companyB,
    });

    expect(await refusalOf(taken)).toEqual({
      status: 422,
      code: "master_exists",
      fields: ["name"],
    });
    await expectWritten(free, 201);
  });

  test("a name only the index catches is the same refusal", async () => {
    const name = nameOf("balapan");
    const res = await overtaken(
      (tx) => tx.insert(schema.mess).values({ name }),
      () => send("POST", "mess", { name: name.toUpperCase() })
    );

    expect(await refusalOf(res)).toEqual({
      status: 422,
      code: "master_exists",
      fields: ["name"],
    });
    expect(await messNamed(name.toUpperCase())).toHaveLength(0);
  });

  test("a company code already taken is master_code_exists, on the code", async () => {
    await addCompany("KODE");
    const res = await send("POST", "perusahaan", {
      name: nameOf("kode lain"),
      code: codeOf("kode").toLowerCase(),
    });

    expect(await refusalOf(res)).toEqual({
      status: 422,
      code: "master_code_exists",
      fields: ["code"],
    });
    expect(await companyNamed(nameOf("kode lain"))).toHaveLength(0);
  });

  test("a code only the index catches is the same refusal", async () => {
    const code = codeOf("R");
    const res = await overtaken(
      (tx) =>
        tx.insert(schema.companies).values({ name: nameOf("cepat"), code }),
      () => send("POST", "perusahaan", { name: nameOf("lambat"), code })
    );

    expect(await refusalOf(res)).toEqual({
      status: 422,
      code: "master_code_exists",
      fields: ["code"],
    });
    expect(await companyNamed(nameOf("lambat"))).toHaveLength(0);
  });

  test("a company without a code is master_code_required, on the code", async () => {
    const res = await send("POST", "perusahaan", { name: nameOf("tanpa") });

    expect(await refusalOf(res)).toEqual({
      status: 400,
      code: "master_code_required",
      fields: ["code"],
    });
    expect(await companyNamed(nameOf("tanpa"))).toHaveLength(0);
  });

  for (const [kind, field, table] of [
    ["departemen", "companyId", schema.departments],
    ["jabatan", "departmentId", schema.positions],
  ] as const) {
    test(`${kind} without an owner is master_parent_required, on ${field}`, async () => {
      const name = nameOf("yatim");
      const res = await send("POST", kind, { name });

      expect(await refusalOf(res)).toEqual({
        status: 400,
        code: "master_parent_required",
        fields: [field],
      });
      expect(await db.$count(table, eq(table.name, name))).toBe(0);
    });

    test(`${kind} under an owner that does not exist is master_parent_not_found, on ${field}`, async () => {
      const name = nameOf("salah induk");
      const res = await send("POST", kind, {
        name,
        [field]: crypto.randomUUID(),
      });

      expect(await refusalOf(res)).toEqual({
        status: 400,
        code: "master_parent_not_found",
        fields: [field],
      });
      expect(await db.$count(table, eq(table.name, name))).toBe(0);
    });
  }

  test("an owner deleted while the entry is being written is the same refusal", async () => {
    const companyId = await addCompany("HILANG");
    const name = nameOf("terlambat");
    const res = await overtaken(
      (tx) =>
        tx.delete(schema.companies).where(eq(schema.companies.id, companyId)),
      () => send("POST", "departemen", { name, companyId })
    );

    expect(await refusalOf(res)).toEqual({
      status: 400,
      code: "master_parent_not_found",
      fields: ["companyId"],
    });
    expect(
      await db.$count(schema.departments, eq(schema.departments.name, name))
    ).toBe(0);
  });

  test("a blank name or a blank code is refused by the schema, on its field", async () => {
    const before = await db.$count(schema.companies);
    for (const [body, field] of [
      [{ code: codeOf("B") }, "name"],
      [{ name: "", code: codeOf("B") }, "name"],
      [{ name: "  \t", code: codeOf("B") }, "name"],
      [{ name: nameOf("kosong"), code: "" }, "code"],
      [{ name: nameOf("kosong"), code: "   " }, "code"],
    ] as const)
      expect(await refusalOf(await send("POST", "perusahaan", body))).toEqual({
        status: 422,
        code: "validation_failed",
        fields: [field],
      });
    expect(await db.$count(schema.companies)).toBe(before);
  });
});

describe("PATCH /master/:kind/:id", () => {
  const stampOf = async (id: string): Promise<Date> => {
    const [row] = await db
      .select({ updatedAt: schema.mess.updatedAt })
      .from(schema.mess)
      .where(eq(schema.mess.id, id));
    return row!.updatedAt;
  };

  test("changes what was sent, trimmed, and answers 200 with no data", async () => {
    const id = await addCompany("UBAH");
    const res = await send("PATCH", `perusahaan/${id}`, {
      name: ` ${nameOf("diubah")} `,
      code: ` ${codeOf("U2")} `,
      description: " baru ",
    });

    await expectWritten(res, 200);
    expect(await companyNamed(nameOf("diubah"))).toMatchObject([
      { id, code: codeOf("U2"), description: "baru", active: true },
    ]);
  });

  test("an id the catalogue does not hold is master_not_found", async () => {
    const id = await addMess("bukan perusahaan");
    for (const path of [`perusahaan/${id}`, `mess/${crypto.randomUUID()}`]) {
      const res = await send("PATCH", path, { name: nameOf("x") });
      expect(await refusalOf(res)).toEqual({
        status: 404,
        code: "master_not_found",
        fields: [],
      });
    }
  });

  test("a name another entry holds is master_exists; its own name in another case is not", async () => {
    await addMess("dipakai");
    const id = await addMess("milik");
    const taken = await send("PATCH", `mess/${id}`, {
      name: nameOf("DIPAKAI"),
    });
    expect(await refusalOf(taken)).toEqual({
      status: 422,
      code: "master_exists",
      fields: ["name"],
    });
    expect(await messNamed(nameOf("milik"))).toHaveLength(1);

    await expectWritten(
      await send("PATCH", `mess/${id}`, { name: nameOf("MILIK") }),
      200
    );
    expect(await messNamed(nameOf("MILIK"))).toHaveLength(1);
  });

  test("a name taken under the entry's own owner only", async () => {
    await addDepartment("OPS", owner.companyB);
    const id = await addDepartment("ENG", owner.companyA);
    await expectWritten(
      await send("PATCH", `departemen/${id}`, { name: nameOf("OPS") }),
      200
    );
    await addDepartment("HSE", owner.companyA);
    const taken = await send("PATCH", `departemen/${id}`, {
      name: nameOf("hse"),
    });
    expect(await refusalOf(taken)).toEqual({
      status: 422,
      code: "master_exists",
      fields: ["name"],
    });
  });

  test("a name only the index catches is the same refusal, and nothing changes", async () => {
    const id = await addMess("lama");
    const name = nameOf("rebutan");
    const res = await overtaken(
      (tx) => tx.insert(schema.mess).values({ name }),
      () => send("PATCH", `mess/${id}`, { name: name.toLowerCase() })
    );

    expect(await refusalOf(res)).toEqual({
      status: 422,
      code: "master_exists",
      fields: ["name"],
    });
    expect(await messNamed(nameOf("lama"))).toHaveLength(1);
  });

  test("a company code another holds is master_code_exists, from the lookup and from the index", async () => {
    await addCompany("PUNYA");
    const id = await addCompany("GANTI");
    const taken = await send("PATCH", `perusahaan/${id}`, {
      code: codeOf("punya"),
    });
    expect(await refusalOf(taken)).toEqual({
      status: 422,
      code: "master_code_exists",
      fields: ["code"],
    });

    const code = codeOf("RACE2");
    const raced = await overtaken(
      (tx) =>
        tx.insert(schema.companies).values({ name: nameOf("kilat"), code }),
      () => send("PATCH", `perusahaan/${id}`, { code })
    );
    expect(await refusalOf(raced)).toEqual({
      status: 422,
      code: "master_code_exists",
      fields: ["code"],
    });
    expect(await companyNamed(nameOf("GANTI"))).toMatchObject([
      { code: codeOf("GANTI") },
    ]);
  });

  test("a blank name or a blank code is refused by the schema, and nothing changes", async () => {
    const id = await addCompany("KOSONG");
    for (const [body, field] of [
      [{ name: "" }, "name"],
      [{ name: "   " }, "name"],
      [{ code: "" }, "code"],
      [{ code: " \t " }, "code"],
    ] as const)
      expect(
        await refusalOf(await send("PATCH", `perusahaan/${id}`, body))
      ).toEqual({ status: 422, code: "validation_failed", fields: [field] });
    expect(await companyNamed(nameOf("KOSONG"))).toMatchObject([
      { code: codeOf("KOSONG") },
    ]);
  });

  test("an edit that changes nothing leaves the entry's place alone", async () => {
    const id = await addMess("tetap");
    await db
      .update(schema.mess)
      .set({ updatedAt: new Date("1998-01-01T00:00:00Z") })
      .where(eq(schema.mess.id, id));
    const before = await stampOf(id);

    await expectWritten(
      await send("PATCH", `mess/${id}`, {
        name: ` ${nameOf("tetap")}`,
        active: true,
        description: "mess tidak punya deskripsi",
      }),
      200
    );
    expect(await stampOf(id)).toEqual(before);
  });

  test("the owner is not a field of an edit", async () => {
    const id = await addDepartment("DIAM", owner.companyA);
    await expectWritten(
      await send("PATCH", `departemen/${id}`, { companyId: owner.companyB }),
      200
    );
    const [row] = await db
      .select({ companyId: schema.departments.companyId })
      .from(schema.departments)
      .where(eq(schema.departments.id, id));
    expect(row!.companyId).toBe(owner.companyA);
  });
});

describe("DELETE /master/:kind/:id", () => {
  test("deletes the entry and answers 200 with no data", async () => {
    const id = await addMess("hapus");
    await expectWritten(await send("DELETE", `mess/${id}`), 200);
    expect(await messNamed(nameOf("hapus"))).toHaveLength(0);
  });

  test("an id the catalogue does not hold is master_not_found", async () => {
    const res = await send("DELETE", `mess/${crypto.randomUUID()}`);
    expect(await refusalOf(res)).toEqual({
      status: 404,
      code: "master_not_found",
      fields: [],
    });
  });

  test("an entry still in use is master_in_use, naming what holds it", async () => {
    const companyId = await addCompany("INDUK");
    const departmentId = await addDepartment("ANAK", companyId);
    await db.insert(schema.positions).values({
      name: nameOf("cucu"),
      departmentId,
    });
    await db.insert(schema.rosterDocuments).values(
      ["1998-05-01", "1998-06-01"].map((month) => ({
        departmentId,
        month,
        fileName: `${tag} roster`,
      }))
    );

    try {
      const res = await send("DELETE", `departemen/${departmentId}`);
      const body = (await res.clone().json()) as Refusal;
      expect(await refusalOf(res)).toEqual({
        status: 422,
        code: "master_in_use",
        fields: ["id"],
      });
      expect(body.message).toContain("1 jabatan dan 2 dokumen roster");
      expect(
        await db.$count(
          schema.departments,
          eq(schema.departments.id, departmentId)
        )
      ).toBe(1);
    } finally {
      await db
        .delete(schema.rosterDocuments)
        .where(eq(schema.rosterDocuments.departmentId, departmentId));
    }
  });
});

describe("POST /master/:kind/bulk-delete", () => {
  test("deletes what it can, names what it could not, counts a gone id as deleted", async () => {
    const free = await addMess("bebas");
    const companyId = await addCompany("TERPAKAI");
    await addDepartment("PEGANG", companyId);
    const freeCompany = await addCompany("LEPAS");
    const gone = crypto.randomUUID();

    const freeRes = await send("POST", "mess/bulk-delete", {
      ids: [free, free, gone],
    });
    expect(freeRes.status).toBe(200);
    expect(await freeRes.json()).toMatchObject({
      status: 200,
      success: true,
      data: { deleted: 2, blocked: [] },
    });
    expect(await messNamed(nameOf("bebas"))).toHaveLength(0);

    const res = await send("POST", "perusahaan/bulk-delete", {
      ids: [companyId, freeCompany],
    });
    expect(res.status).toBe(200);
    expect(((await res.json()) as { data: unknown }).data).toEqual({
      deleted: 1,
      blocked: [{ id: companyId, name: nameOf("TERPAKAI"), references: 1 }],
    });
    expect(await companyNamed(nameOf("TERPAKAI"))).toHaveLength(1);
    expect(await companyNamed(nameOf("LEPAS"))).toHaveLength(0);
  });

  test("no ids, or one that is not an id, is refused by the schema", async () => {
    for (const ids of [[], ["bukan-id"]])
      expect(
        (await refusalOf(await send("POST", "mess/bulk-delete", { ids })))
          .status
      ).toBe(422);
  });
});
