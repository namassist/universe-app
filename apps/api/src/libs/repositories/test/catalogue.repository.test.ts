/**
 * What the master service reads and writes one entry with (#300), asked of the
 * repository itself: the options, the detail, the lookups that can leave one
 * entry out, the owners, the writes and the reference counts.
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { inArray } from "drizzle-orm";
import { CatalogueRepository } from "@repositories";
import type { CatalogueOwner } from "@types";

import { db, schema } from "../../../db/index";

const run = crypto.randomUUID().slice(0, 8).toUpperCase();
const tag = `ZZ Uji Entri ${run}`;
const nameOf = (who: string) => `${tag} ${who}`;
const codeOf = (who: string) => `ZE${run}${who}`;
const missing = crypto.randomUUID();

const company = { a: "", b: "" };
const department = { a: "", b: "" };
const position = { a: "", a2: "", b: "" };
const simper = { active: "", inactive: "" };

beforeAll(async () => {
  const companies = await db
    .insert(schema.companies)
    .values([
      { name: nameOf("PT A"), code: codeOf("A") },
      { name: nameOf("PT B"), code: codeOf("B") },
    ])
    .returning({ id: schema.companies.id });
  company.a = companies[0]!.id;
  company.b = companies[1]!.id;
  // One name under two owners, as ADMIN is in many departments.
  const departments = await db
    .insert(schema.departments)
    .values([
      { name: nameOf("HRM"), companyId: company.a },
      { name: nameOf("HRM"), companyId: company.b },
    ])
    .returning({ id: schema.departments.id });
  department.a = departments[0]!.id;
  department.b = departments[1]!.id;
  const positions = await db
    .insert(schema.positions)
    .values([
      { name: nameOf("ADMIN"), departmentId: department.a },
      { name: nameOf("STAF"), departmentId: department.a },
      { name: nameOf("ADMIN"), departmentId: department.b },
    ])
    .returning({ id: schema.positions.id });
  position.a = positions[0]!.id;
  position.a2 = positions[1]!.id;
  position.b = positions[2]!.id;
  const simpers = await db
    .insert(schema.simperTypes)
    .values([
      { name: nameOf("F"), description: "penuh" },
      { name: nameOf("P"), description: "percobaan", active: false },
    ])
    .returning({ id: schema.simperTypes.id });
  simper.active = simpers[0]!.id;
  simper.inactive = simpers[1]!.id;
});

afterAll(async () => {
  await db
    .delete(schema.positions)
    .where(inArray(schema.positions.id, Object.values(position)));
  await db
    .delete(schema.departments)
    .where(inArray(schema.departments.id, Object.values(department)));
  await db
    .delete(schema.companies)
    .where(inArray(schema.companies.id, Object.values(company)));
  await db
    .delete(schema.simperTypes)
    .where(inArray(schema.simperTypes.id, Object.values(simper)));
});

describe("findOptions", () => {
  test("holds the active entries only; a SIMPER one says its description", async () => {
    const options = await CatalogueRepository().findOptions("simper");

    expect(options.filter((o) => o.name.startsWith(tag))).toEqual([
      { id: simper.active, name: nameOf("F"), description: "penuh" },
    ]);
  });

  test("reads by name, with the owner a picker narrows by", async () => {
    const options = await CatalogueRepository().findOptions("jabatan");
    const own = options.filter((o) => o.departmentId === department.a);

    expect(own).toEqual([
      { id: position.a, name: nameOf("ADMIN"), departmentId: department.a },
      { id: position.a2, name: nameOf("STAF"), departmentId: department.a },
    ]);
  });
});

describe("getDetail", () => {
  test("answers the entry as a list row carries it", async () => {
    const repository = CatalogueRepository();
    const page = await repository.findAll("jabatan", {
      page: 1,
      perPage: 10,
      search: nameOf("STAF"),
      filter: {},
    });
    const detail = await repository.getDetail("jabatan", position.a2);

    expect(detail).toMatchObject({
      id: position.a2,
      departmentName: nameOf("HRM"),
      companyCode: codeOf("A"),
    });
    expect(detail).toEqual(page.data[0]!);
  });

  test("an id the catalogue does not hold is null, another catalogue's included", async () => {
    expect(await CatalogueRepository().getDetail("mess", missing)).toBeNull();
    expect(
      await CatalogueRepository().getDetail("mess", position.a)
    ).toBeNull();
  });
});

describe("findById", () => {
  test("answers the entry's own fields", async () => {
    const found = await CatalogueRepository().findById(
      "departemen",
      department.a
    );

    expect(found).toEqual({
      id: department.a,
      name: nameOf("HRM"),
      active: true,
      createdAt: expect.any(String),
      description: "",
      companyId: company.a,
    });
  });

  test("a miss is null", async () => {
    expect(
      await CatalogueRepository().findById("departemen", missing)
    ).toBeNull();
  });
});

describe("findByName", () => {
  const find = (name: string, ownerId: string | null, excludeId?: string) =>
    CatalogueRepository().findByName("jabatan", name, ownerId, excludeId);

  test("finds the name under its owner, ignoring case", async () => {
    const name = nameOf("ADMIN").toLowerCase();

    expect((await find(name, department.a))?.id).toBe(position.a);
    expect((await find(name, department.b))?.id).toBe(position.b);
    expect(await find(nameOf("STAF"), department.b)).toBeNull();
  });

  test("matches the whole name, with % and _ as themselves", async () => {
    expect(await find(tag, department.a)).toBeNull();
    expect(await find(`${tag}%`, department.a)).toBeNull();
    expect(await find(`${tag}_STAF`, department.a)).toBeNull();
  });

  test("leaves out the entry named by excludeId", async () => {
    const name = nameOf("ADMIN");

    expect(await find(name, department.a, position.a)).toBeNull();
    expect((await find(name, department.a, position.a2))?.id).toBe(position.a);
  });

  test("a catalogue nothing owns is asked by name alone", async () => {
    const repository = CatalogueRepository();

    expect(
      (await repository.findByName("perusahaan", nameOf("pt a"), null))?.id
    ).toBe(company.a);
  });
});

describe("findByCompanyCode", () => {
  const find = (code: string, excludeId?: string) =>
    CatalogueRepository().findByCompanyCode(code, excludeId);

  test("finds the company holding the code, ignoring case", async () => {
    expect((await find(codeOf("a").toLowerCase()))?.id).toBe(company.a);
    expect(await find(codeOf("C"))).toBeNull();
  });

  test("leaves out the company named by excludeId", async () => {
    expect(await find(codeOf("A"), company.a)).toBeNull();
    expect((await find(codeOf("A"), company.b))?.id).toBe(company.a);
  });
});

describe("the owners", () => {
  test("findOwner answers the entry that would own one, null when absent", async () => {
    const repository = CatalogueRepository();

    expect((await repository.findOwner("departemen", company.a))?.name).toBe(
      nameOf("PT A")
    );
    expect((await repository.findOwner("jabatan", department.b))?.name).toBe(
      nameOf("HRM")
    );
    expect(await repository.findOwner("jabatan", company.a)).toBeNull();
    expect(await repository.findOwner("mess", company.a)).toBeNull();
  });

  test("findOwners names every possible owner by its path, outermost first", async () => {
    const repository = CatalogueRepository();
    const ours = (owners: CatalogueOwner[]) =>
      owners.filter((owner) => owner.path[0]!.startsWith(tag));
    const companies = await repository.findOwners("departemen");
    const departments = await repository.findOwners("jabatan");

    expect(ours(companies)).toEqual([
      { id: company.a, path: [nameOf("PT A")] },
      { id: company.b, path: [nameOf("PT B")] },
    ]);
    expect(ours(departments)).toEqual([
      { id: department.a, path: [nameOf("PT A"), nameOf("HRM")] },
      { id: department.b, path: [nameOf("PT B"), nameOf("HRM")] },
    ]);
    expect(await repository.findOwners("mess")).toEqual([]);
  });
});

describe("departmentsOfPositions", () => {
  test("answers each department once, leaving out ids that are gone", async () => {
    const departments = await CatalogueRepository().departmentsOfPositions([
      position.a,
      position.a2,
      position.b,
      missing,
    ]);

    expect(departments.sort()).toEqual([department.a, department.b].sort());
  });

  test("no positions have no department", async () => {
    expect(await CatalogueRepository().departmentsOfPositions([])).toEqual([]);
  });
});
