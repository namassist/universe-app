/**
 * The role list over HTTP (#287): the envelope and its page, the search, the
 * `filter[scope]` and `filter[inUse]` filters, the sorts, the access check,
 * and the refusals (an unknown filter key or value is a 400, a sort the list
 * does not have a 422).
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Elysia } from "elysia";
import { inArray } from "drizzle-orm";

import { invalidateUser } from "@utils";
import { createSession, SESSION_COOKIE } from "../../auth/service";
import { db, schema } from "../../../db/index";
import { redis } from "../../../libs/redis";
import { errorHandler } from "../../../plugins/error-handler";
import { RolesModule } from "../index";

const app = new Elysia().use(errorHandler).use(RolesModule);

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
type Page = {
  status: number;
  success: boolean;
  message: string;
  data: {
    data: Row[];
    meta: { page: number; limit: number; totalCount: number };
  };
};

let viewer = "";
let noGrant = "";
const role = { dflt: "", extra: "", free: "" };

const send = (path: string, cookie?: string) =>
  app.handle(
    new Request(`http://localhost${path}`, {
      headers: cookie ? { cookie } : {},
    })
  );

const list = async (query: string, cookie = viewer): Promise<Page> => {
  const res = await send(`/roles/?${query}`, cookie);
  expect(res.status).toBe(200);
  return (await res.json()) as Page;
};
/** This test's own roles (by name), in the order the list returns them. */
const mine = async (extra = ""): Promise<string[]> =>
  (await list(`search=${tag}&perPage=25${extra ? `&${extra}` : ""}`)).data.data
    .filter((r) => !r.name.includes("grant"))
    .map((r) => r.name.replace(`${tag} `, ""));
const codeOf = async (res: Response): Promise<string> =>
  ((await res.json()) as { code: string }).code;

async function addRole(
  name: string,
  scope: "all" | "dept" | "self",
  description = ""
): Promise<string> {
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

async function addUser(roleId: string, extra: string[] = []): Promise<string> {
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
): Promise<string> {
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

describe("GET /roles/: the page", () => {
  test("answers { data, meta } in the envelope, 10 rows by default", async () => {
    const page = await list(`search=${tag}`);

    expect(page.status).toBe(200);
    expect(page.success).toBe(true);
    expect(page.data.meta).toEqual({ page: 1, limit: 10, totalCount: 5 });
    expect(page.data.data).toHaveLength(5);
  });

  test("each row keeps the role shape: permissions, holder count, locked", async () => {
    const page = await list(`search=${tag}+alfa`);

    expect(page.data.data).toEqual([
      {
        id: role.dflt,
        slug: expect.any(String),
        name: `${tag} alfa held`,
        description: "dipegang sebagai default",
        scope: "all",
        locked: false,
        userCount: 1,
        permissions: {},
        createdAt: expect.any(String),
      },
    ]);
  });

  test("a page past the end is empty, with the true total", async () => {
    const page = await list(`search=${tag}&perPage=5&page=99`);

    expect(page.data.data).toEqual([]);
    expect(page.data.meta).toEqual({ page: 99, limit: 5, totalCount: 5 });
  });

  test("no unbounded mode: a perPage past 100 is refused", async () => {
    const res = await send("/roles/?perPage=5000", viewer);

    expect(res.status).toBe(422);
    expect(await codeOf(res)).toBe("validation_failed");
  });

  test("no session is 401, no grant is 403", async () => {
    expect((await send("/roles/")).status).toBe(401);
    expect((await send("/roles/", noGrant)).status).toBe(403);
  });
});

describe("GET /roles/: search, filters and sort", () => {
  test("the search reaches the name and the description", async () => {
    expect(await mine()).toHaveLength(3);
    expect(await mine(`search=${tag}+bravo`)).toEqual(["bravo extra"]);
    expect(
      (await list(`search=${tag}Unik`)).data.data.map((r) => r.id)
    ).toEqual([role.free]);
  });

  test("filters by scope and by use, with their operators", async () => {
    expect(await mine("filter[scope]=in.dept")).toEqual(["bravo extra"]);
    expect((await mine("filter[scope]=notin.all")).sort()).toEqual([
      "bravo extra",
      "charlie free",
    ]);
    expect((await mine("filter[inUse]=in.yes")).sort()).toEqual([
      "alfa held",
      "bravo extra",
    ]);
    expect(await mine("filter[inUse]=notin.yes")).toEqual(["charlie free"]);
    expect(await mine("filter[scope]=in.dept&filter[inUse]=in.yes")).toEqual([
      "bravo extra",
    ]);
  });

  test("sorts by an allowed key and direction", async () => {
    expect(await mine("sort=name&sortDirection=desc")).toEqual([
      "charlie free",
      "bravo extra",
      "alfa held",
    ]);
  });

  test("an unknown filter key is a 400", async () => {
    const res = await send(`/roles/?filter[colour]=in.red`, viewer);

    expect(res.status).toBe(400);
    expect(await codeOf(res)).toBe("filter_unknown");
  });

  test("an unreadable filter value is a 400", async () => {
    const res = await send(`/roles/?filter[scope]=in.nowhere`, viewer);

    expect(res.status).toBe(400);
    expect(await codeOf(res)).toBe("filter_invalid");
  });

  test("a sort the list does not have is a 422", async () => {
    const res = await send("/roles/?sort=colour", viewer);

    expect(res.status).toBe(422);
    expect(await codeOf(res)).toBe("validation_failed");
  });
});
