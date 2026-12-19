/**
 * The role lookups the roles service decides with (#288), asked of the
 * repository itself: the slug lookup that can leave one role out, and the
 * accounts holding a role as their default or as an extra one.
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { inArray } from "drizzle-orm";
import { RoleRepository } from "@repositories";

import { db, schema } from "../../../db/index";

const uid = () => crypto.randomUUID().slice(0, 6).toLowerCase();
const run = uid();
const tag = `ZZ Uji Role Lookup ${run}`;

const made = { roles: [] as string[], users: [] as string[] };
const role = { taken: "", held: "", free: "", other: "" };
const user = { asDefault: "", asExtra: "", asBoth: "" };

async function addRole(who: string): Promise<string> {
  const [row] = await db
    .insert(schema.roles)
    .values({
      slug: `zz-lookup-${run}-${who}`,
      name: `${tag} ${who}`,
      scope: "all",
    })
    .returning({ id: schema.roles.id });
  made.roles.push(row!.id);
  return row!.id;
}

async function addUser(roleId: string, extra: string[] = []): Promise<string> {
  const [row] = await db
    .insert(schema.users)
    .values({
      email: `zz-lookup-${uid()}@uji.local`,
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

beforeAll(async () => {
  role.taken = await addRole("taken");
  role.held = await addRole("held");
  role.free = await addRole("free");
  role.other = await addRole("other");
  user.asDefault = await addUser(role.held);
  user.asExtra = await addUser(role.other, [role.held]);
  // A hand-written row may store the default as an extra too.
  user.asBoth = await addUser(role.held, [role.held]);
});

afterAll(async () => {
  if (made.users.length)
    await db.delete(schema.users).where(inArray(schema.users.id, made.users));
  if (made.roles.length)
    await db.delete(schema.roles).where(inArray(schema.roles.id, made.roles));
});

describe("findBySlug", () => {
  test("finds the role holding the slug", async () => {
    const found = await RoleRepository().findBySlug(`zz-lookup-${run}-taken`);
    expect(found?.id).toBe(role.taken);
  });

  test("a slug nobody holds is null", async () => {
    expect(
      await RoleRepository().findBySlug(`zz-lookup-${run}-nobody`)
    ).toBeNull();
  });

  test("leaves out the role named by excludeId", async () => {
    const slug = `zz-lookup-${run}-taken`;
    expect(await RoleRepository().findBySlug(slug, role.taken)).toBeNull();
    expect((await RoleRepository().findBySlug(slug, role.free))?.id).toBe(
      role.taken
    );
  });
});

describe("holderIds", () => {
  test("counts default and extra holders, each account once", async () => {
    const ids = await RoleRepository().holderIds(role.held);
    expect([...ids].sort()).toEqual(
      [user.asDefault, user.asExtra, user.asBoth].sort()
    );
  });

  test("a role nobody holds has no holders", async () => {
    expect(await RoleRepository().holderIds(role.free)).toEqual([]);
  });
});

describe("getDetail", () => {
  test("inside a transaction, reads the grants written in it", async () => {
    const rolledBack = new Error("roll back");
    let seen: unknown;
    await db
      .transaction(async (tx) => {
        await RoleRepository().replacePermissions(
          role.free,
          { roles: "view" },
          tx
        );
        seen = (await RoleRepository().getDetail(role.free, tx))?.permissions;
        throw rolledBack;
      })
      .catch((error: unknown) => {
        if (error !== rolledBack) throw error;
      });
    expect(seen).toEqual({ roles: "view" });
  });
});
