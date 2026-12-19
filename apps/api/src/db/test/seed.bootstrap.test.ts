/**
 * Re-running the bootstrap over roles an administrator has renamed (#292). The
 * seed finds its roles by `key`, so a rename never makes it a second role.
 *
 * These tests move the seeded roles of the shared test database around; each
 * puts them back as it found them.
 */

import { afterEach, beforeAll, expect, test } from "bun:test";
import { and, eq, notInArray } from "drizzle-orm";

import { redis } from "../../libs/redis";
import { db, schema, type RoleRow } from "../index";
import { bootstrap } from "../seed";

const uid = () => crypto.randomUUID().slice(0, 8);

let before: RoleRow[] = [];
let grantsBefore: (typeof schema.rolePermissions.$inferSelect)[] = [];

const roleOf = (key: string): RoleRow => before.find((r) => r.key === key)!;

const stored = async (id: string): Promise<RoleRow> =>
  (await db.select().from(schema.roles).where(eq(schema.roles.id, id)))[0]!;

const grantsOfRole = async (id: string): Promise<string[]> =>
  (
    await db
      .select()
      .from(schema.rolePermissions)
      .where(eq(schema.rolePermissions.roleId, id))
  )
    .map((g) => `${g.menuSlug}:${g.mode}`)
    .sort();

const change = (id: string, changes: Partial<RoleRow>) =>
  db.update(schema.roles).set(changes).where(eq(schema.roles.id, id));

/** Takes one menu down to `view`, as an administrator would on the screen. */
const narrowGrant = (id: string, menuSlug: string) =>
  db
    .update(schema.rolePermissions)
    .set({ mode: "view" })
    .where(
      and(
        eq(schema.rolePermissions.roleId, id),
        eq(schema.rolePermissions.menuSlug, menuSlug)
      )
    );

const made = () =>
  db
    .select()
    .from(schema.roles)
    .where(
      notInArray(
        schema.roles.id,
        before.map((r) => r.id)
      )
    );

beforeAll(async () => {
  if (redis.status === "end") await redis.connect();
  before = await db.select().from(schema.roles);
  grantsBefore = await db.select().from(schema.rolePermissions);
});

afterEach(async () => {
  await db.transaction(async (tx) => {
    for (const row of await made())
      await tx.delete(schema.roles).where(eq(schema.roles.id, row.id));
    // Out of each other's way first: two roles may have swapped a slug.
    for (const { id } of before)
      await tx
        .update(schema.roles)
        .set({ slug: id, key: null })
        .where(eq(schema.roles.id, id));
    for (const { id, ...row } of before)
      await tx.update(schema.roles).set(row).where(eq(schema.roles.id, id));
    await tx.delete(schema.rolePermissions);
    await tx.insert(schema.rolePermissions).values(grantsBefore);
  });
});

test("a renamed role is kept as it is, and no second one is made", async () => {
  const manajer = roleOf("manajer");
  const name = `zz-seed-${uid()}`;
  await change(manajer.id, { name, slug: name, scope: "all" });
  await narrowGrant(manajer.id, "roster-data");
  const renamed = await stored(manajer.id);
  const grants = await grantsOfRole(manajer.id);
  expect(grants).toContain("roster-data:view");

  const roleIds = await bootstrap();

  expect(roleIds.get("manajer")).toBe(manajer.id);
  expect(await stored(manajer.id)).toEqual(renamed);
  expect(await grantsOfRole(manajer.id)).toEqual(grants);
  expect(await made()).toEqual([]);
});

test("a role with no key that holds a seeded role's slug is adopted, not changed", async () => {
  const manajer = roleOf("manajer");
  await change(manajer.id, { key: null, description: "diubah admin" });
  await narrowGrant(manajer.id, "roster-data");
  const unkeyed = await stored(manajer.id);
  const grants = await grantsOfRole(manajer.id);
  expect(grants).toContain("roster-data:view");

  await bootstrap();

  expect(await stored(manajer.id)).toEqual({ ...unkeyed, key: "manajer" });
  expect(await grantsOfRole(manajer.id)).toEqual(grants);
  expect(await made()).toEqual([]);
});

test("a seeded role whose slug another seeded role took is skipped", async () => {
  // Manajer is gone, and Medic was renamed to "Manajer".
  const manajer = roleOf("manajer");
  const medic = roleOf("medic");
  const away = `zz-seed-${uid()}`;
  await change(manajer.id, { key: null, name: away, slug: away });
  await change(medic.id, { name: "Manajer", slug: "manajer" });
  const renamed = await stored(medic.id);
  const grants = await grantsOfRole(medic.id);

  const roleIds = await bootstrap();

  expect(roleIds.has("manajer")).toBe(false);
  expect(roleIds.get("medic")).toBe(medic.id);
  expect(await stored(medic.id)).toEqual(renamed);
  expect(await grantsOfRole(medic.id)).toEqual(grants);
  expect(await made()).toEqual([]);
});

test("a seeded role that is absent is made, with its key", async () => {
  const manajer = roleOf("manajer");
  const away = `zz-seed-${uid()}`;
  await change(manajer.id, { key: null, name: away, slug: away });

  const roleIds = await bootstrap();

  const [role, ...others] = await made();
  expect(others).toEqual([]);
  expect(role).toMatchObject({
    id: roleIds.get("manajer"),
    key: "manajer",
    slug: "manajer",
    name: "Manajer",
    locked: false,
  });
  expect((await grantsOfRole(role!.id)).length).toBeGreaterThan(0);
});

test("the locked superadmin is reconciled on every run", async () => {
  const superadmin = roleOf("superadmin");
  const grants = await grantsOfRole(superadmin.id);
  await change(superadmin.id, { description: "diubah", locked: false });
  await db
    .delete(schema.rolePermissions)
    .where(eq(schema.rolePermissions.roleId, superadmin.id));

  await bootstrap();

  expect(await stored(superadmin.id)).toEqual(superadmin);
  expect(await grantsOfRole(superadmin.id)).toEqual(grants);
});
