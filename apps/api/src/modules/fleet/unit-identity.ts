/**
 * What the phone is told about a unit beyond its code (owner, 2026-11-30):
 * the class, the type, the kind the type is drawn as, the brand and the model.
 *
 * `unitKind` is the unit *type's* (`unit_types.kind`, set on Master → Jenis
 * Unit), never guessed from the class or the code. The phone draws from it and
 * from nothing else.
 */

import { eq, inArray } from "drizzle-orm";
import type { UnitKind } from "@universe/contracts";

import { db, schema } from "../../db/index";

export type UnitIdentity = {
  className: string;
  typeName: string;
  unitKind: UnitKind;
  brandName: string;
  modelName: string;
};

const identityColumns = {
  code: schema.units.code,
  className: schema.unitClasses.name,
  typeName: schema.unitTypes.name,
  unitKind: schema.unitTypes.kind,
  brandName: schema.unitBrands.name,
  modelName: schema.unitModels.name,
};

/** The units' identities by code; a code that is not a unit is left out. */
export async function unitIdentitiesByCode(
  codes: string[]
): Promise<Map<string, UnitIdentity>> {
  if (!codes.length) return new Map();
  const rows = await db
    .select(identityColumns)
    .from(schema.units)
    .innerJoin(
      schema.unitClasses,
      eq(schema.unitClasses.id, schema.units.classId)
    )
    .innerJoin(schema.unitTypes, eq(schema.unitTypes.id, schema.units.typeId))
    .innerJoin(
      schema.unitBrands,
      eq(schema.unitBrands.id, schema.units.brandId)
    )
    .innerJoin(
      schema.unitModels,
      eq(schema.unitModels.id, schema.units.modelId)
    )
    .where(inArray(schema.units.code, codes));
  return new Map(
    rows.map(({ code, ...identity }) => [code, identity as UnitIdentity])
  );
}

/** One unit's identity, or null for a code that is not a unit (`SPARE`). */
export async function unitIdentityByCode(
  code: string
): Promise<UnitIdentity | null> {
  return (await unitIdentitiesByCode([code])).get(code) ?? null;
}
