/**
 * One catalogue entry by its id, and the fields each catalogue's entry has:
 * the list row and the detail are the same, in all ten. Needs the test
 * Postgres and Redis:
 *   bun test src/modules/master/test/index.detail.test.ts
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Elysia } from "elysia";
import { eq, inArray } from "drizzle-orm";
import { MASTER_KINDS, type MasterKind, type Scope } from "@universe/contracts";

import { createSession, SESSION_COOKIE } from "../../auth/service";
import { db, schema } from "../../../db/index";
import { redis } from "../../../libs/redis";
import { errorHandler } from "../../../plugins/error-handler";
import { MasterModule } from "../index";

const app = new Elysia().use(errorHandler).use(MasterModule);
const uid = () => crypto.randomUUID().slice(0, 8);
const tag = `ZZDetail${uid()}`;
const CREATED = new Date("1998-03-04T05:06:07.000Z");

const made = { users: [] as string[], roles: [] as string[] };
/** The one entry this run made in each catalogue, as the API must answer it. */
const entries = {} as Record<
  MasterKind,
  Record<string, unknown> & { id: string }
>;

let reader = "";
let deptReader = "";

async function signIn(scope: Scope): Promise<string> {
  const [role] = await db
    .insert(schema.roles)
    .values({ slug: `zz-detail-${uid()}`, name: tag, scope })
    .returning({ id: schema.roles.id });
  made.roles.push(role!.id);
  await db.insert(schema.rolePermissions).values(
    MASTER_KINDS.map((menuSlug) => ({
      roleId: role!.id,
      menuSlug,
      mode: "view" as const,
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
  const session = await createSession("user", user!.id, "cookie");
  return `${SESSION_COOKIE}=${session.id}`;
}

const get = (path: string, cookie: string): Promise<Response> =>
  app.handle(
    new Request(`http://localhost/master/${path}`, { headers: { cookie } })
  );

const dataOf = async (res: Response): Promise<unknown> =>
  ((await res.json()) as { data: unknown }).data;

beforeAll(async () => {
  if (redis.status === "end") await redis.connect();
  reader = await signIn("all");
  deptReader = await signIn("dept");

  const row = { name: tag, createdAt: CREATED };
  const described = { ...row, description: "uraian" };
  const common = {
    name: tag,
    active: true,
    createdAt: "1998-03-04T05:06:07.000Z",
  };
  const idOf = (rows: { id: string }[]): string => rows[0]!.id;

  for (const [kind, table] of [
    ["model-unit", schema.unitModels],
    ["merk-unit", schema.unitBrands],
    ["mess", schema.mess],
  ] as const)
    entries[kind] = {
      id: idOf(await db.insert(table).values(row).returning({ id: table.id })),
      ...common,
    };
  for (const [kind, table] of [
    ["kelas-unit", schema.unitClasses],
    ["simper", schema.simperTypes],
    ["kode-simper", schema.simperCodes],
  ] as const)
    entries[kind] = {
      id: idOf(
        await db.insert(table).values(described).returning({ id: table.id })
      ),
      ...common,
      description: "uraian",
    };

  entries["jenis-unit"] = {
    id: idOf(
      await db
        .insert(schema.unitTypes)
        .values({ ...row, kind: "grader" })
        .returning({ id: schema.unitTypes.id })
    ),
    ...common,
    unitKind: "grader",
  };

  const code = `ZD${tag.slice(-6)}`;
  const companyId = idOf(
    await db
      .insert(schema.companies)
      .values({ ...described, code })
      .returning({ id: schema.companies.id })
  );
  entries.perusahaan = {
    id: companyId,
    ...common,
    code,
    description: "uraian",
  };

  const departmentId = idOf(
    await db
      .insert(schema.departments)
      .values({ ...described, companyId })
      .returning({ id: schema.departments.id })
  );
  entries.departemen = {
    id: departmentId,
    ...common,
    companyId,
    companyName: tag,
    description: "uraian",
  };

  entries.jabatan = {
    id: idOf(
      await db
        .insert(schema.positions)
        .values({ ...described, departmentId, fleetAllocation: true })
        .returning({ id: schema.positions.id })
    ),
    ...common,
    departmentId,
    departmentName: tag,
    companyCode: code,
    description: "uraian",
    fleetAllocation: true,
  };
});

afterAll(async () => {
  // Positions, then departments, then the companies that own them.
  for (const table of [
    schema.positions,
    schema.departments,
    schema.companies,
    schema.unitModels,
    schema.unitBrands,
    schema.mess,
    schema.unitClasses,
    schema.simperTypes,
    schema.simperCodes,
    schema.unitTypes,
  ])
    await db.delete(table).where(eq(table.name, tag));
  await db.delete(schema.users).where(inArray(schema.users.id, made.users));
  await db.delete(schema.roles).where(inArray(schema.roles.id, made.roles));
});

describe("an entry's fields, none lost on the way", () => {
  for (const kind of MASTER_KINDS) {
    test(`${kind} by its id`, async () => {
      const res = await get(`${kind}/${entries[kind].id}`, reader);
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({
        status: 200,
        success: true,
        message: expect.any(String),
        data: entries[kind],
      });
    });

    test(`${kind} as a list row`, async () => {
      const res = await get(`${kind}?search=${tag}`, reader);
      expect(res.status).toBe(200);
      expect(await dataOf(res)).toEqual({
        data: [entries[kind]],
        meta: { page: 1, limit: 10, totalCount: 1 },
      });
    });
  }
});

describe("the detail route", () => {
  test("an inactive entry is answered too", async () => {
    const { id } = entries.mess;
    await db
      .update(schema.mess)
      .set({ active: false })
      .where(eq(schema.mess.id, id));
    const res = await get(`mess/${id}`, reader);
    await db
      .update(schema.mess)
      .set({ active: true })
      .where(eq(schema.mess.id, id));
    expect(res.status).toBe(200);
    expect(await dataOf(res)).toMatchObject({ id, active: false });
  });

  test("an id the catalogue does not hold is a 404", async () => {
    // The second is a real entry, of another catalogue.
    for (const id of [crypto.randomUUID(), entries.perusahaan.id]) {
      const res = await get(`mess/${id}`, reader);
      expect(res.status).toBe(404);
      expect(await res.json()).toMatchObject({
        status: 404,
        success: false,
        code: "master_not_found",
      });
    }
  });

  test("an id that is not one is a 422 on the id", async () => {
    const res = await get("mess/bukan-uuid", reader);
    expect(res.status).toBe(422);
    expect(await res.json()).toMatchObject({
      code: "validation_failed",
      errors: [{ field: "id" }],
    });
  });

  test("a dept-scoped caller reads an entry of any department", async () => {
    const { id } = entries.jabatan;
    const res = await get(`jabatan/${id}`, deptReader);
    expect(res.status).toBe(200);
    expect(await dataOf(res)).toEqual(entries.jabatan);
  });
});
