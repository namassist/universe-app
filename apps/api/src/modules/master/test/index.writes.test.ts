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
