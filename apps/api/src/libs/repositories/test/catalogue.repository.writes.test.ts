/**
 * The catalogues' writes and what holds an entry (#300), asked of the
 * repository itself: the create of each shape, the edit and the stamp it
 * leaves or leaves alone, the delete, the transaction each can join, and the
 * reference counts. The stamp is read from the table: no method answers it.
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { eq, inArray, like } from "drizzle-orm";
import { CatalogueRepository } from "@repositories";
import type { CatalogueReference } from "@types";

import {
  db,
  isForeignKeyViolation,
  isUniqueViolation,
  schema,
} from "../../../db/index";

const run = crypto.randomUUID().slice(0, 8).toUpperCase();
const tag = `ZZ Uji Tulis ${run}`;
const nameOf = (who: string) => `${tag} ${who}`;
const codeOf = (who: string) => `ZT${run}${who}`;
const stamp = new Date("2020-01-01T00:00:00Z");

const held = {
  company: "",
  department: "",
  position: "",
  mess: "",
  simper: "",
  simperCode: "",
  unitClass: "",
  unitType: "",
  unitBrand: "",
  unitModel: "",
};

/** Adds one entry of the run and answers its id. */
async function add(
  table:
    | typeof schema.mess
    | typeof schema.simperTypes
    | typeof schema.simperCodes
    | typeof schema.unitClasses
    | typeof schema.unitTypes
    | typeof schema.unitBrands
    | typeof schema.unitModels,
  who: string
): Promise<string> {
  const [row] = await db
    .insert(table)
    .values({ name: nameOf(who), createdAt: stamp, updatedAt: stamp })
    .returning({ id: table.id });
  return row!.id;
}

async function addCompany(who: string): Promise<string> {
  const [row] = await db
    .insert(schema.companies)
    .values({ name: nameOf(who), code: codeOf(who), updatedAt: stamp })
    .returning({ id: schema.companies.id });
  return row!.id;
}

async function addDepartment(who: string, companyId: string): Promise<string> {
  const [row] = await db
    .insert(schema.departments)
    .values({ name: nameOf(who), companyId, updatedAt: stamp })
    .returning({ id: schema.departments.id });
  return row!.id;
}

const messStamp = async (id: string): Promise<Date | undefined> => {
  const [row] = await db
    .select({ updatedAt: schema.mess.updatedAt })
    .from(schema.mess)
    .where(eq(schema.mess.id, id));
  return row?.updatedAt;
};

beforeAll(async () => {
  held.company = await addCompany("H");
  held.department = await addDepartment("held", held.company);
  const [position] = await db
    .insert(schema.positions)
    .values({ name: nameOf("held"), departmentId: held.department })
    .returning({ id: schema.positions.id });
  held.position = position!.id;
  held.mess = await add(schema.mess, "held");
  held.simper = await add(schema.simperTypes, "held");
  held.simperCode = await add(schema.simperCodes, "held");
  held.unitClass = await add(schema.unitClasses, "held");
  held.unitType = await add(schema.unitTypes, "held");
  held.unitBrand = await add(schema.unitBrands, "held");
  held.unitModel = await add(schema.unitModels, "held");

  // Two units and three employees hold every entry above; two of the three
  // employees hold the SIMPER code, so no two counts can be mixed up.
  await db.insert(schema.units).values(
    ["1", "2"].map((n) => ({
      code: codeOf(n),
      classId: held.unitClass,
      typeId: held.unitType,
      modelId: held.unitModel,
      brandId: held.unitBrand,
      simperCodeId: held.simperCode,
      departmentId: held.department,
    }))
  );
  const employees = await db
    .insert(schema.employees)
    .values(
      ["1", "2", "3"].map((n) => ({
        nik: codeOf(n),
        name: nameOf(n),
        companyId: held.company,
        departmentId: held.department,
        positionId: held.position,
        messId: held.mess,
        simperTypeId: held.simper,
      }))
    )
    .returning({ id: schema.employees.id });
  await db
    .insert(schema.employeeSkills)
    .values(
      employees
        .slice(0, 2)
        .map((e) => ({ employeeId: e.id, simperCodeId: held.simperCode }))
    );
  // Four uploaded months of the department, and one settled shift credited to
  // the unit type.
  await db.insert(schema.rosterDocuments).values(
    ["01", "02", "03", "04"].map((month) => ({
      departmentId: held.department,
      month: `1998-${month}-01`,
      fileName: nameOf(month),
    }))
  );
  await db.insert(schema.operatorPoints).values({
    date: "1998-01-01",
    shift: "day",
    employeeId: employees[0]!.id,
    nik: codeOf("1"),
    name: nameOf("1"),
    unitTypeId: held.unitType,
    outcome: "operated",
    base: 0,
    onTime: 0,
    sleep: 0,
    streakBonus: 0,
    total: 0,
    streak: 0,
  });
});

afterAll(async () => {
  // Codes and points go with their employees (cascade); the rest from the
  // outside in.
  await db
    .delete(schema.rosterDocuments)
    .where(like(schema.rosterDocuments.fileName, `${tag}%`));
  await db
    .delete(schema.employees)
    .where(like(schema.employees.name, `${tag}%`));
  await db.delete(schema.units).where(like(schema.units.code, `ZT${run}%`));
  for (const table of [
    schema.positions,
    schema.departments,
    schema.companies,
    schema.mess,
    schema.simperTypes,
    schema.simperCodes,
    schema.unitClasses,
    schema.unitTypes,
    schema.unitBrands,
    schema.unitModels,
  ])
    await db.delete(table).where(like(table.name, `${tag}%`));
});

describe("create", () => {
  test("writes a company with its code and description", async () => {
    const repository = CatalogueRepository();
    await repository.create("perusahaan", {
      name: nameOf("PT Baru"),
      code: codeOf("N"),
      description: "baru",
    });

    expect(await repository.findByCompanyCode(codeOf("N"))).toMatchObject({
      name: nameOf("PT Baru"),
      code: codeOf("N"),
      description: "baru",
      active: true,
    });
  });

  test("writes a position under its department, with its fleet flag", async () => {
    const repository = CatalogueRepository();
    const owner = await addDepartment("pemilik", await addCompany("P"));
    await repository.create("jabatan", {
      name: nameOf("operator"),
      departmentId: owner,
      fleetAllocation: true,
      active: false,
    });

    expect(
      await repository.findByName("jabatan", nameOf("operator"), owner)
    ).toMatchObject({
      departmentId: owner,
      fleetAllocation: true,
      active: false,
      description: "",
    });
  });

  test("writes a unit type with its unit kind, other when none is given", async () => {
    const repository = CatalogueRepository();
    const kindOf = async (who: string) =>
      (await repository.findByName("jenis-unit", nameOf(who), null))?.unitKind;
    await repository.create("jenis-unit", {
      name: nameOf("exca"),
      unitKind: "excavator",
    });
    await repository.create("jenis-unit", { name: nameOf("polos") });

    expect(await kindOf("exca")).toBe("excavator");
    expect(await kindOf("polos")).toBe("other");
  });

  test("ignores a field the catalogue does not have", async () => {
    const repository = CatalogueRepository();
    await repository.create("mess", {
      name: nameOf("mess baru"),
      description: "tidak ada kolomnya",
      fleetAllocation: true,
    });

    expect(
      Object.keys(
        (await repository.findByName("mess", nameOf("mess baru"), null))!
      ).sort()
    ).toEqual(["active", "createdAt", "id", "name"]);
  });

  test("lets the unique index's refusal through", async () => {
    const error = await CatalogueRepository()
      .create("mess", { name: nameOf("HELD") })
      .catch((e: unknown) => e);

    expect(isUniqueViolation(error)).toBe(true);
  });
});

describe("update", () => {
  test("writes what changed and stamps the entry", async () => {
    const repository = CatalogueRepository();
    const id = await add(schema.mess, "lama");
    await repository.update("mess", id, {
      name: nameOf("diganti"),
      active: true,
    });

    expect((await repository.findById("mess", id))?.name).toBe(
      nameOf("diganti")
    );
    expect((await messStamp(id))!.getTime()).toBeGreaterThan(stamp.getTime());
  });

  test("an edit that changes nothing leaves the stamp alone", async () => {
    const id = await add(schema.mess, "tetap");
    await CatalogueRepository().update("mess", id, {
      name: nameOf("tetap"),
      active: true,
    });
    await CatalogueRepository().update("mess", id, {});

    expect(await messStamp(id)).toEqual(stamp);
  });

  test("a field the catalogue does not have is no change", async () => {
    const id = await add(schema.mess, "asing");
    await CatalogueRepository().update("mess", id, { description: "x" });

    expect(await messStamp(id)).toEqual(stamp);
  });

  test("a change of case alone is a change", async () => {
    const id = await add(schema.mess, "huruf");
    await CatalogueRepository().update("mess", id, { name: nameOf("HURUF") });

    expect((await messStamp(id))!.getTime()).toBeGreaterThan(stamp.getTime());
  });

  test("writes the fields only some catalogues have", async () => {
    const repository = CatalogueRepository();
    const type = await add(schema.unitTypes, "jenis");
    await repository.update("jenis-unit", type, { unitKind: "dozer" });
    await repository.update("jabatan", held.position, {
      fleetAllocation: true,
      description: "diisi",
    });

    expect((await repository.findById("jenis-unit", type))?.unitKind).toBe(
      "dozer"
    );
    expect(await repository.findById("jabatan", held.position)).toMatchObject({
      fleetAllocation: true,
      description: "diisi",
    });
  });

  test("never moves an entry to another owner", async () => {
    const repository = CatalogueRepository();
    const other = await addCompany("L");
    const department = await addDepartment("pindah", other);
    const changes = { name: nameOf("pindah 2"), companyId: held.company };
    await repository.update("departemen", department, changes);

    expect(await repository.findById("departemen", department)).toMatchObject({
      name: nameOf("pindah 2"),
      companyId: other,
    });
  });
});

describe("delete", () => {
  test("removes the entry; one already gone is no error", async () => {
    const repository = CatalogueRepository();
    const id = await add(schema.mess, "hapus");
    await repository.delete("mess", id);
    await repository.delete("mess", id);

    expect(await repository.findById("mess", id)).toBeNull();
  });

  test("lets the foreign key's refusal through, the entry still there", async () => {
    const repository = CatalogueRepository();
    const error = await repository
      .delete("mess", held.mess)
      .catch((e: unknown) => e);

    expect(isForeignKeyViolation(error)).toBe(true);
    expect((await repository.findById("mess", held.mess))?.id).toBe(held.mess);
  });
});

describe("the writes inside a transaction", () => {
  test("are seen by its lookups and undone with it", async () => {
    const repository = CatalogueRepository();
    const edited = await add(schema.mess, "tx edit");
    const removed = await add(schema.mess, "tx hapus");
    const rolledBack = new Error("roll back");
    let seen: unknown;
    await db
      .transaction(async (tx) => {
        await repository.create("mess", { name: nameOf("tx baru") }, tx);
        await repository.update("mess", edited, { active: false }, tx);
        await repository.delete("mess", removed, tx);
        seen = [
          (
            await repository.findByName(
              "mess",
              nameOf("tx baru"),
              null,
              undefined,
              tx
            )
          )?.name,
          (await repository.findById("mess", edited, tx))?.active,
          await repository.getDetail("mess", removed, tx),
        ];
        throw rolledBack;
      })
      .catch((error: unknown) => {
        if (error !== rolledBack) throw error;
      });

    expect(seen).toEqual([nameOf("tx baru"), false, null]);
    expect(
      await repository.findByName("mess", nameOf("tx baru"), null)
    ).toBeNull();
    expect(
      await db.$count(schema.mess, inArray(schema.mess.id, [edited, removed]))
    ).toBe(2);
    expect((await repository.findById("mess", edited))?.active).toBe(true);
  });
});

describe("referenceCounts", () => {
  const units: CatalogueReference = { referrer: "units", count: 2 };
  const employees: CatalogueReference = { referrer: "employees", count: 3 };

  test("counts each referrer of each catalogue", async () => {
    const counts = CatalogueRepository().referenceCounts;

    expect(await counts("jenis-unit", held.unitType)).toEqual([
      units,
      { referrer: "operatorPoints", count: 1 },
    ]);
    expect(await counts("model-unit", held.unitModel)).toEqual([units]);
    expect(await counts("merk-unit", held.unitBrand)).toEqual([units]);
    expect(await counts("kelas-unit", held.unitClass)).toEqual([units]);
    expect(await counts("simper", held.simper)).toEqual([employees]);
    expect(await counts("mess", held.mess)).toEqual([employees]);
    expect(await counts("jabatan", held.position)).toEqual([employees]);
    expect(await counts("kode-simper", held.simperCode)).toEqual([
      units,
      { referrer: "employees", count: 2 },
    ]);
    expect(await counts("perusahaan", held.company)).toEqual([
      employees,
      { referrer: "departments", count: 1 },
    ]);
    expect(await counts("departemen", held.department)).toEqual([
      units,
      employees,
      { referrer: "positions", count: 1 },
      { referrer: "rosterDocuments", count: 4 },
    ]);
  });

  test("a referrer holding nothing counts zero", async () => {
    const id = await add(schema.mess, "bebas");

    expect(await CatalogueRepository().referenceCounts("mess", id)).toEqual([
      { referrer: "employees", count: 0 },
    ]);
  });
});
