/**
 * The role list's API (ADR-0012, ADR-0013): the paged read, its search, its
 * Lingkup and Dipakai filters, and the export that follows them. Needs the dev
 * Postgres and Redis:
 *   bun --env-file=.env test src/modules/auth/test/roles-list.test.ts
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Elysia } from "elysia";
import ExcelJS from "exceljs";
import { inArray } from "drizzle-orm";

import { MENU_SLUGS } from "@universe/contracts";

import { invalidateUser } from "../principal";
import { createSession, SESSION_COOKIE } from "../session";
import { db, schema } from "../../../db/index";
import { redis } from "../../../libs/redis";
import { rolesRoutes } from "../roles";

const app = new Elysia().use(rolesRoutes);

const uid = () => crypto.randomUUID().slice(0, 8);
const tag = `ZZRL${uid().toUpperCase()}`;
const made = { roles: [] as string[], users: [] as string[] };

type Row = {
  id: string;
  slug: string;
  createdAt: string;
  name: string;
  description: string;
  scope: string;
  locked: boolean;
  userCount: number;
  permissions: Record<string, string>;
};
type Page = { rows: Row[]; total: number; page: number; pageSize: number };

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

const list = async (query: string, cookie = viewer) => {
  const res = await send(`/roles?${query}`, cookie);
  expect(res.status).toBe(200);
  return (await res.json()) as Page;
};
/** This test's own roles (by name), in the order the list returns them. */
const mine = async (extra = "") =>
  (await list(`q=${tag}&pageSize=25${extra ? `&${extra}` : ""}`)).rows.map(
    (r) => r.name.replace(`${tag} `, "")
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

describe("GET /roles paging", () => {
  test("answers { rows, total, page, pageSize } with the default size 10", async () => {
    const page = await list(`q=${tag}`);
    expect(page.page).toBe(1);
    expect(page.pageSize).toBe(10);
    expect(page.total).toBeGreaterThanOrEqual(7);
    expect(page.rows.length).toBeLessThanOrEqual(10);
  });

  test("rows keep the role shape: permissions, user count, locked", async () => {
    const page = await list(`q=${tag}+alfa`);
    expect(page.rows).toHaveLength(1);
    expect(page.rows[0]).toEqual({
      id: role.dflt,
      slug: expect.any(String),
      name: `${tag} alfa held`,
      description: "dipegang sebagai default",
      scope: "all",
      locked: false,
      userCount: 1,
      permissions: {},
      createdAt: expect.any(String),
    });
  });

  test("pages do not overlap, and a page past the end is empty with the true total", async () => {
    const one = await list(`q=${tag}&pageSize=5&page=1`);
    const two = await list(`q=${tag}&pageSize=5&page=2`);
    expect(one.rows).toHaveLength(5);
    const ids = new Set(one.rows.map((r) => r.id));
    expect(two.rows.some((r) => ids.has(r.id))).toBe(false);
    const past = await list(`q=${tag}&pageSize=5&page=99`);
    expect(past.rows).toEqual([]);
    expect(past.total).toBe(one.total);
    expect(past.page).toBe(99);
  });

  test("no unbounded mode: a pageSize past 100 is refused", async () => {
    expect((await send("/roles?pageSize=5000", viewer)).status).toBe(422);
  });

  test("no session is 401, no grant is 403", async () => {
    expect((await send("/roles")).status).toBe(401);
    expect((await send("/roles", noGrant)).status).toBe(403);
    expect((await send("/roles/export", noGrant)).status).toBe(403);
  });
});

describe("search and filters", () => {
  test("search reaches the name and the description", async () => {
    expect(await mine()).toHaveLength(7);
    const byName = await list(`q=${tag}+bravo`);
    expect(byName.rows.map((r) => r.id)).toEqual([role.extra]);
    const byDescription = await list(`q=${tag}Unik`);
    expect(byDescription.rows.map((r) => r.id)).toEqual([role.free]);
    expect((await list("q=dipegang+sebagai")).rows.map((r) => r.id)).toContain(
      role.dflt
    );
  });

  test("the search means % and _ literally", async () => {
    expect((await list(`q=${tag}%`)).total).toBe(0);
    expect(
      (await list("q=_")).rows.every((r) => /_/.test(r.name + r.description))
    ).toBe(true);
  });

  test("scope in / notin", async () => {
    expect((await mine("scope=in.dept")).sort()).toEqual(
      ["bravo extra", "delta dept"].sort()
    );
    expect((await mine("scope=in.dept,self")).length).toBe(
      (await mine("scope=in.dept")).length +
        (await mine("scope=in.self")).length
    );
    const notAll = await mine("scope=notin.all");
    expect(notAll).not.toContain("alfa held");
    expect(notAll).toContain("echo self");
    expect(await mine("scope=notin.all,dept,self")).toEqual([]);
  });

  test("Dipakai counts the default and the extra holders", async () => {
    const used = await mine("inUse=in.yes");
    expect(used).toContain("alfa held");
    expect(used).toContain("bravo extra");
    expect(used).not.toContain("charlie free");
    const unused = await mine("inUse=in.no");
    expect(unused).toContain("charlie free");
    expect(unused).not.toContain("bravo extra");
    expect(unused).not.toContain("alfa held");
  });

  test("Dipakai negation, and both values mean no narrowing", async () => {
    expect(await mine("inUse=notin.yes")).toEqual(await mine("inUse=in.no"));
    expect(await mine("inUse=notin.no")).toEqual(await mine("inUse=in.yes"));
    expect(await mine("inUse=in.yes,no")).toEqual(await mine());
    expect(await mine("inUse=notin.yes,no")).toEqual([]);
  });

  test("filters combine with AND and with the search", async () => {
    expect(await mine("scope=in.dept&inUse=in.yes")).toEqual(["bravo extra"]);
    const res = await list(`q=${tag}+charlie&inUse=in.no&scope=in.self`);
    expect(res.rows.map((r) => r.id)).toEqual([role.free]);
    expect((await list(`q=${tag}+charlie&inUse=in.yes`)).rows).toEqual([]);
  });

  test("malformed and unknown parameters are ignored", async () => {
    const all = await mine();
    expect(await mine("scope=garbage")).toEqual(all);
    expect(await mine("scope=in.nowhere")).toEqual(all);
    expect(await mine("inUse=in.maybe")).toEqual(all);
    expect(await mine("inUse=whatever")).toEqual(all);
    expect(await mine("bogus=in.x")).toEqual(all);
    expect(await mine("scope=in.dept,nowhere")).toEqual(
      await mine("scope=in.dept")
    );
  });
});

describe("GET /roles/export", () => {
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
