/**
 * The role list's read, asked of the repository itself (#287): the default
 * order and its tie-break, the other sorts, the page and its total, the search,
 * the `scope` and `inUse` filters with their operators, and the refusals.
 * Expected rows are this run's fixtures, named; every query searches for the
 * run's tag so the seed's roles never enter a page.
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { inArray } from "drizzle-orm";
import type { Scope } from "@universe/contracts";
import { BadRequestError } from "@errors";
import { RoleRepository } from "@repositories";
import type { DatatableType } from "@types";

import { db, schema } from "../../../db/index";

const uid = () => crypto.randomUUID().slice(0, 6).toUpperCase();
const run = uid();
const tag = `ZZ Uji Role ${run}`;

const made = { roles: [] as string[], users: [] as string[] };
const id = new Map<string, string>();
const nameOf = (who: string) => `${tag} ${who}`;

/** The run's roles a request lets through, by short name, in page order. */
async function seen(request: Partial<DatatableType> = {}): Promise<string[]> {
  const page = await RoleRepository().findAll({
    page: 1,
    perPage: 100,
    search: tag,
    filter: {},
    ...request,
  });
  return page.data.map((row) => row.name.replace(`${tag} `, ""));
}

async function addUser(roleId: string, extra: string[] = []): Promise<void> {
  const [row] = await db
    .insert(schema.users)
    .values({
      email: `zz-role-${uid().toLowerCase()}@uji.local`,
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
}

beforeAll(async () => {
  const roles: [string, Scope, string, string, string][] = [
    // who, scope, description, created, last changed
    ["alfa", "all", "dipegang sebagai default", "2019-01-01", "2020-01-03"],
    ["bravo", "dept", "hanya tambahan", "2019-01-02", "2020-01-05"],
    ["charlie", "self", `bebas ${run}Unik`, "2019-01-03", "2020-01-02"],
    ["delta", "dept", "", "2019-01-04", "2020-01-04"],
    ["echo", "self", "100% siap", "2019-01-04", "2020-01-04"],
  ];
  for (const [who, scope, description, created, changed] of roles) {
    const [row] = await db
      .insert(schema.roles)
      .values({
        slug: `zz-role-${run.toLowerCase()}-${who}`,
        name: nameOf(who),
        description,
        scope,
        createdAt: new Date(`${created}T00:00:00Z`),
        updatedAt: new Date(`${changed}T00:00:00Z`),
      })
      .returning({ id: schema.roles.id });
    id.set(who, row!.id);
    made.roles.push(row!.id);
  }
  await db.insert(schema.rolePermissions).values([
    { roleId: id.get("alfa")!, menuSlug: "roles", mode: "manage" },
    { roleId: id.get("alfa")!, menuSlug: "users", mode: "view" },
  ]);
  // alfa held as a default; bravo as an extra by one account, and as both the
  // default and an extra by another, who still counts once.
  await addUser(id.get("alfa")!, [id.get("bravo")!]);
  await addUser(id.get("bravo")!, [id.get("bravo")!]);
});

afterAll(async () => {
  if (made.users.length)
    await db.delete(schema.users).where(inArray(schema.users.id, made.users));
  if (made.roles.length)
    await db.delete(schema.roles).where(inArray(schema.roles.id, made.roles));
});

describe("RoleRepository().findAll: the page", () => {
  test("reads the latest change first; equal stamps fall back to the name", async () => {
    expect(await seen()).toEqual(["bravo", "delta", "echo", "alfa", "charlie"]);
  });

  test("answers each role with its permissions and its holder count", async () => {
    const page = await RoleRepository().findAll({
      page: 1,
      perPage: 10,
      search: nameOf("alfa"),
      filter: {},
    });

    expect(page.data).toEqual([
      {
        id: id.get("alfa")!,
        slug: `zz-role-${run.toLowerCase()}-alfa`,
        name: nameOf("alfa"),
        description: "dipegang sebagai default",
        scope: "all",
        locked: false,
        userCount: 1,
        permissions: { roles: "manage", users: "view" },
        createdAt: "2019-01-01T00:00:00.000Z",
      },
    ]);
  });

  test("counts an account once, whether it holds the role by default or as an extra", async () => {
    const page = await RoleRepository().findAll({
      page: 1,
      perPage: 10,
      search: tag,
      filter: {},
    });
    const count = (who: string) =>
      page.data.find((row) => row.id === id.get(who))?.userCount;

    expect([count("bravo"), count("charlie")]).toEqual([2, 0]);
  });

  test("cuts the page from the whole set, and counts the whole set", async () => {
    const page = await RoleRepository().findAll({
      page: 2,
      perPage: 3,
      search: tag,
      filter: {},
    });

    expect(page.data.map((row) => row.id)).toEqual([
      id.get("alfa")!,
      id.get("charlie")!,
    ]);
    expect(page.meta).toEqual({ page: 2, limit: 3, totalCount: 5 });
  });

  test("a page past the end is empty, with the true total", async () => {
    const page = await RoleRepository().findAll({
      page: 9,
      perPage: 3,
      search: tag,
      filter: {},
    });

    expect(page.data).toEqual([]);
    expect(page.meta).toEqual({ page: 9, limit: 3, totalCount: 5 });
  });
});

describe("RoleRepository().findAll: sort", () => {
  test("the default order reverses, the oldest change first", async () => {
    expect(await seen({ sortDirection: "asc" })).toEqual([
      "charlie",
      "alfa",
      "delta",
      "echo",
      "bravo",
    ]);
  });

  test("by name, either way", async () => {
    expect(await seen({ sort: "name", sortDirection: "asc" })).toEqual([
      "alfa",
      "bravo",
      "charlie",
      "delta",
      "echo",
    ]);
    expect(await seen({ sort: "name", sortDirection: "desc" })).toEqual([
      "echo",
      "delta",
      "charlie",
      "bravo",
      "alfa",
    ]);
  });

  test("by creation, equal stamps falling back to the name", async () => {
    expect(await seen({ sort: "createdAt" })).toEqual([
      "delta",
      "echo",
      "charlie",
      "bravo",
      "alfa",
    ]);
  });

  test("refuses a sort the list does not have", async () => {
    await expect(seen({ sort: "colour" })).rejects.toThrow(BadRequestError);
  });
});

describe("RoleRepository().findAll: search", () => {
  test("reaches the name and the description", async () => {
    expect(await seen({ search: nameOf("bravo") })).toEqual(["bravo"]);
    expect(await seen({ search: `${run}Unik` })).toEqual(["charlie"]);
  });

  test("means % and _ literally", async () => {
    expect(await seen({ search: `${tag}%` })).toEqual([]);
    expect(await seen({ search: "100% siap" })).toContain("echo");
  });
});

describe("RoleRepository().findAll: filters", () => {
  test.each([
    ["scope any of", { scope: "in.dept" }, ["bravo", "delta"]],
    [
      "scope any of several",
      { scope: "in.dept,self" },
      ["bravo", "delta", "echo", "charlie"],
    ],
    ["scope none of", { scope: "notin.all,dept" }, ["echo", "charlie"]],
    [
      "in use, as a default or an extra",
      { inUse: "in.yes" },
      ["bravo", "alfa"],
    ],
    ["not in use", { inUse: "in.no" }, ["delta", "echo", "charlie"]],
    [
      "not in use, by negation",
      { inUse: "notin.yes" },
      ["delta", "echo", "charlie"],
    ],
    [
      "in use either way narrows nothing",
      { inUse: "in.yes,no" },
      ["bravo", "delta", "echo", "alfa", "charlie"],
    ],
    ["in use neither way matches nothing", { inUse: "notin.yes,no" }, []],
  ])("%s", async (_, filter, expected) => {
    expect(await seen({ filter })).toEqual(expected);
  });

  test("filters combine with AND, and with the search", async () => {
    expect(
      await seen({ filter: { scope: "in.dept", inUse: "in.yes" } })
    ).toEqual(["bravo"]);
    expect(
      await seen({ search: nameOf("charlie"), filter: { inUse: "in.yes" } })
    ).toEqual([]);
  });

  test("refuses an unknown key and an unreadable value", async () => {
    await expect(seen({ filter: { colour: "in.red" } })).rejects.toThrow(
      BadRequestError
    );
    await expect(seen({ filter: { scope: "in.nowhere" } })).rejects.toThrow(
      BadRequestError
    );
    await expect(seen({ filter: { scope: "garbage" } })).rejects.toThrow(
      BadRequestError
    );
    await expect(seen({ filter: { inUse: "in.maybe" } })).rejects.toThrow(
      BadRequestError
    );
  });
});

describe("RoleRepository().permissionsOf", () => {
  test("maps each role to what it grants, an empty map for none", async () => {
    const held = await RoleRepository().permissionsOf([
      id.get("alfa")!,
      id.get("delta")!,
    ]);

    expect(held).toEqual(
      new Map([
        [id.get("alfa")!, { roles: "manage", users: "view" }],
        [id.get("delta")!, {}],
      ])
    );
  });
});
