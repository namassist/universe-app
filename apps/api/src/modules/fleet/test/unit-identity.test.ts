/**
 * What the phone is told about a unit beyond its code: class, type, the kind
 * the type is drawn as, brand and model. Needs the dev Postgres:
 *   bun --env-file=.env test src/modules/fleet/test/unit-identity.test.ts
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";

import { db, schema } from "../../../db/index";
import { unitIdentityByCode, unitIdentitiesByCode } from "../unit-identity";

const tag = `ZZ${crypto.randomUUID().slice(0, 6)}`;
const code = `${tag}-U1`;
const ids = {} as Record<"cls" | "type" | "model" | "brand" | "unit", string>;

beforeAll(async () => {
  const one = async <T extends { id: string }>(q: Promise<T[]>) =>
    (await q)[0]!.id;
  ids.cls = await one(
    db
      .insert(schema.unitClasses)
      .values({ name: `${tag}CLASS` })
      .returning()
  );
  ids.type = await one(
    db
      .insert(schema.unitTypes)
      .values({ name: `${tag} TYPE`, kind: "water-truck" })
      .returning()
  );
  ids.model = await one(
    db
      .insert(schema.unitModels)
      .values({ name: `${tag}M1` })
      .returning()
  );
  ids.brand = await one(
    db
      .insert(schema.unitBrands)
      .values({ name: `${tag} Brand` })
      .returning()
  );
  ids.unit = await one(
    db
      .insert(schema.units)
      .values({
        code,
        classId: ids.cls,
        typeId: ids.type,
        modelId: ids.model,
        brandId: ids.brand,
      })
      .returning()
  );
});

afterAll(async () => {
  await db.delete(schema.units).where(eq(schema.units.id, ids.unit));
  await db.delete(schema.unitClasses).where(eq(schema.unitClasses.id, ids.cls));
  await db.delete(schema.unitTypes).where(eq(schema.unitTypes.id, ids.type));
  await db.delete(schema.unitModels).where(eq(schema.unitModels.id, ids.model));
  await db.delete(schema.unitBrands).where(eq(schema.unitBrands.id, ids.brand));
});

describe("unit identity", () => {
  test("carries the class, the type, its kind, the brand and the model", async () => {
    expect(await unitIdentityByCode(code)).toEqual({
      className: `${tag}CLASS`,
      typeName: `${tag} TYPE`,
      unitKind: "water-truck",
      brandName: `${tag} Brand`,
      modelName: `${tag}M1`,
    });
  });

  test("follows the admin changing the type's kind, with no other change", async () => {
    await db
      .update(schema.unitTypes)
      .set({ kind: "grader" })
      .where(eq(schema.unitTypes.id, ids.type));
    expect((await unitIdentityByCode(code))?.unitKind).toBe("grader");
  });

  test("a code that is not a unit has no identity", async () => {
    expect(await unitIdentityByCode("SPARE")).toBeNull();
    expect(await unitIdentityByCode(`${tag}-NONE`)).toBeNull();
  });

  test("a batch answers by code and leaves the unknown out", async () => {
    const found = await unitIdentitiesByCode([code, `${tag}-NONE`]);
    expect([...found.keys()]).toEqual([code]);
  });
});
