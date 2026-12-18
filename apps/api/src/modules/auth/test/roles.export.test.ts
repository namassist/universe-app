/**
 * The role export (ADR-0013): the sheet follows the search and the Lingkup and
 * Dipakai filters, with no paging. The list itself is tested in the roles
 * module (`modules/roles/test/index.list.test.ts`).
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Elysia } from "elysia";
import ExcelJS from "exceljs";
import { inArray } from "drizzle-orm";

import { MENU_SLUGS } from "@universe/contracts";

import { invalidateUser } from "@utils";
import { createSession, SESSION_COOKIE } from "../session";
import { db, schema } from "../../../db/index";
import { redis } from "../../../libs/redis";
import { rolesRoutes } from "../roles";

const app = new Elysia().use(rolesRoutes);

const uid = () => crypto.randomUUID().slice(0, 8);
const tag = `ZZRL${uid().toUpperCase()}`;
const made = { roles: [] as string[], users: [] as string[] };

let viewer = "";
let noGrant = "";
// Own roles by what they are: held as default, held as extra, held by nobody.
const role = { dflt: "", extra: "", free: "", dept: "", self: "" };

const send = (path: string, cookie?: string) =>
  app.handle(
    new Request(`http://localhost${path}`, {
      headers: cookie ? { cookie } : {},
    })
  );

async function addRole(
  name: string,
  scope: "all" | "dept" | "self",
  description = ""
) {
  const [row] = await db
    .insert(schema.roles)
    .values({
      slug: `zz-rl-${uid()}`,
      name: `${tag} ${name}`,
      scope,
      description,
    })
    .returning({ id: schema.roles.id });
  made.roles.push(row!.id);
  return row!.id;
}

async function addUser(roleId: string, extra: string[] = []) {
  const [row] = await db
    .insert(schema.users)
    .values({
      email: `zz-rl-${uid()}@uji.local`,
      name: tag,
      passwordHash: "x",
      mustChangePassword: false,
      roleId,
    })
    .returning({ id: schema.users.id });
  made.users.push(row!.id);
  if (extra.length)
    await db
      .insert(schema.userRoles)
      .values(extra.map((r) => ({ userId: row!.id, roleId: r })));
  return row!.id;
}

async function sessionWith(
  grants: { menu: string; mode: "view" | "manage" }[]
) {
  const roleId = await addRole(`grant ${uid()}`, "all");
  if (grants.length)
    await db
      .insert(schema.rolePermissions)
      .values(grants.map((g) => ({ roleId, menuSlug: g.menu, mode: g.mode })));
  const userId = await addUser(roleId);
  return `${SESSION_COOKIE}=${(await createSession("user", userId, "cookie")).id}`;
}

beforeAll(async () => {
  if (redis.status === "end") await redis.connect();
  viewer = await sessionWith([{ menu: "roles", mode: "view" }]);
  noGrant = await sessionWith([{ menu: "dashboard", mode: "view" }]);

  role.dflt = await addRole("alfa held", "all", "dipegang sebagai default");
  role.extra = await addRole("bravo extra", "dept", "hanya tambahan");
  role.free = await addRole("charlie free", "self", `bebas ${tag}Unik`);
  role.dept = await addRole("delta dept", "dept");
  role.self = await addRole("echo self", "self");
  // One account holds `dflt` by default and `extra` as an extra role.
  await addUser(role.dflt, [role.extra]);
});

afterAll(async () => {
  await Promise.all(made.users.map(invalidateUser));
  if (made.users.length)
    await db.delete(schema.users).where(inArray(schema.users.id, made.users));
  if (made.roles.length)
    await db.delete(schema.roles).where(inArray(schema.roles.id, made.roles));
});

describe("GET /roles/export", () => {
  test("no session is 401, no grant is 403", async () => {
    expect((await send("/roles/export")).status).toBe(401);
    expect((await send("/roles/export", noGrant)).status).toBe(403);
  });

  async function sheet(query: string) {
    const res = await send(`/roles/export?${query}`, viewer);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("spreadsheetml.sheet");
    expect(res.headers.get("content-disposition")).toContain(".xlsx");
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await res.arrayBuffer());
    const ws = wb.worksheets[0]!;
    const header = (ws.getRow(1).values as unknown[]).slice(1).map(String);
    const rows: string[][] = [];
    ws.eachRow((row, n) => {
      if (n > 1)
        rows.push(
          (row.values as unknown[]).slice(1).map((v) => String(v ?? ""))
        );
    });
    return { header, rows };
  }

  test("writes today's columns: role, description, scope, one per menu", async () => {
    const { header } = await sheet(`q=${tag}`);
    expect(header).toEqual(["role", "deskripsi", "lingkup", ...MENU_SLUGS]);
  });

  test("follows the search and filters, with no paging", async () => {
    const all = await sheet(`q=${tag}`);
    expect(all.rows.length).toBe(7);
    const scoped = await sheet(`q=${tag}&scope=in.dept&inUse=in.yes`);
    expect(scoped.rows.map((r) => r[0])).toEqual([`${tag} bravo extra`]);
    expect(scoped.rows[0]![1]).toBe("hanya tambahan");
    expect(scoped.rows[0]![2]).toBe("dept");
  });

  test("a menu column holds none, view or manage", async () => {
    const { header, rows } = await sheet(`q=${tag}+grant`);
    const at = header.indexOf("roles");
    expect(rows.some((r) => r[at] === "view")).toBe(true);
    expect(rows.every((r) => ["none", "view", "manage"].includes(r[at]!))).toBe(
      true
    );
  });
});
