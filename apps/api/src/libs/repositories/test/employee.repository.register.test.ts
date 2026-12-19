/**
 * The three reads of the public integration API, asked of the repository
 * itself (#312): a page of the register in NIK order with its total, one
 * employee by NIK, and an employee's photo file name. Each employee comes with
 * the names of their SIMPER codes, in name order. Expected rows are this run's
 * fixtures; every page query searches for the run's tag.
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { inArray } from "drizzle-orm";
import { EmployeeRepository } from "@repositories";

import { db, schema } from "../../../db/index";

const uid = () => crypto.randomUUID().slice(0, 6).toUpperCase();
const run = uid();
const tag = `ZZ Uji Daftar ${run}`;
const nikOf = (who: string) => `ZZR${run}${who}`;
const nameOf = (who: string) => `${tag} ${who}`;

const made = {
  employees: [] as string[],
  positions: [] as string[],
  departments: [] as string[],
  companies: [] as string[],
  codes: [] as string[],
};
const id = new Map<string, string>();

/** The run's people a request lets through, by short name, in page order. */
async function seen(
  request: {
    page?: number;
    limit?: number;
    status?: "aktif" | "standby" | "nonaktif";
    q?: string;
  } = {}
): Promise<{ who: string[]; total: number }> {
  const { rows, total } = await EmployeeRepository().findRegisterPage({
    page: 1,
    limit: 100,
    q: tag,
    ...request,
  });
  return { who: rows.map((r) => r.name.replace(`${tag} `, "")), total };
}

beforeAll(async () => {
  const [company] = await db
    .insert(schema.companies)
    .values({ name: `${tag} PT`, code: `ZR${run}` })
    .returning({ id: schema.companies.id });
  made.companies.push(company!.id);
  const [department] = await db
    .insert(schema.departments)
    .values({ name: `${tag} Dept`, companyId: company!.id })
    .returning({ id: schema.departments.id });
  made.departments.push(department!.id);
  const [position] = await db
    .insert(schema.positions)
    .values({ name: `${tag} Posisi`, departmentId: department!.id })
    .returning({ id: schema.positions.id });
  made.positions.push(position!.id);
  for (const code of ["OHT 777", "EXC 2600", "DOZ D85"]) {
    const [row] = await db
      .insert(schema.simperCodes)
      .values({ name: `${tag} ${code}` })
      .returning({ id: schema.simperCodes.id });
    id.set(code, row!.id);
    made.codes.push(row!.id);
  }

  const people = [
    // who, status, join date, photo, codes (listed out of name order)
    ["Cakra", "aktif", "2019-04-01", "foto-cakra.jpg", ["OHT 777", "EXC 2600"]],
    ["Bima", "standby", null, null, []],
    ["Arjuna", "nonaktif", "2020-02-29", null, ["DOZ D85"]],
    ["Dewi", "aktif", null, null, ["OHT 777"]],
  ] as const;
  for (const [who, status, joined, photo, codes] of people) {
    const [row] = await db
      .insert(schema.employees)
      .values({
        nik: nikOf(who),
        name: nameOf(who),
        companyId: company!.id,
        departmentId: department!.id,
        positionId: position!.id,
        status,
        joinDate: joined,
        photoFileName: photo,
      })
      .returning({ id: schema.employees.id });
    made.employees.push(row!.id);
    if (codes.length)
      await db
        .insert(schema.employeeSkills)
        .values(
          codes.map((c) => ({ employeeId: row!.id, simperCodeId: id.get(c)! }))
        );
  }
});

afterAll(async () => {
  if (made.employees.length)
    await db
      .delete(schema.employees)
      .where(inArray(schema.employees.id, made.employees));
  if (made.codes.length)
    await db
      .delete(schema.simperCodes)
      .where(inArray(schema.simperCodes.id, made.codes));
  if (made.positions.length)
    await db
      .delete(schema.positions)
      .where(inArray(schema.positions.id, made.positions));
  if (made.departments.length)
    await db
      .delete(schema.departments)
      .where(inArray(schema.departments.id, made.departments));
  if (made.companies.length)
    await db
      .delete(schema.companies)
      .where(inArray(schema.companies.id, made.companies));
});

describe("findRegisterPage", () => {
  test("reads in NIK order with the total of the whole set", async () => {
    expect(await seen()).toEqual({
      who: ["Arjuna", "Bima", "Cakra", "Dewi"],
      total: 4,
    });
  });

  test("a page holds `limit` people and the total still counts them all", async () => {
    expect(await seen({ page: 2, limit: 3 })).toEqual({
      who: ["Dewi"],
      total: 4,
    });
    expect(await seen({ page: 1, limit: 3 })).toEqual({
      who: ["Arjuna", "Bima", "Cakra"],
      total: 4,
    });
  });

  test("a page past the end has no rows and the true total", async () => {
    expect(await seen({ page: 9, limit: 100 })).toEqual({ who: [], total: 4 });
  });

  test("the status filter narrows the page and the total alike", async () => {
    expect(await seen({ status: "aktif" })).toEqual({
      who: ["Cakra", "Dewi"],
      total: 2,
    });
    expect(await seen({ status: "nonaktif" })).toEqual({
      who: ["Arjuna"],
      total: 1,
    });
  });

  test("the search matches the NIK or the name, partially and whatever the case", async () => {
    const byNik = await EmployeeRepository().findRegisterPage({
      page: 1,
      limit: 100,
      q: nikOf("Cak").toLowerCase(),
    });
    expect(byNik.rows.map((r) => r.nik)).toEqual([nikOf("Cakra")]);
    expect(byNik.total).toBe(1);
    expect(await seen({ q: nameOf("bim").toLowerCase() })).toEqual({
      who: ["Bima"],
      total: 1,
    });
  });

  test("a percent sign or an underscore in the search means itself", async () => {
    expect(await seen({ q: `${tag} %` })).toEqual({ who: [], total: 0 });
    expect(await seen({ q: `${tag} _ima` })).toEqual({ who: [], total: 0 });
  });

  test("search and status together both apply", async () => {
    expect(await seen({ q: nameOf("Dewi"), status: "standby" })).toEqual({
      who: [],
      total: 0,
    });
    expect(await seen({ q: nameOf("Dewi"), status: "aktif" })).toEqual({
      who: ["Dewi"],
      total: 1,
    });
  });

  test("each person comes with their SIMPER codes in name order, one query for the page", async () => {
    const { rows } = await EmployeeRepository().findRegisterPage({
      page: 1,
      limit: 100,
      q: tag,
    });
    const codes = Object.fromEntries(
      rows.map((r) => [r.name.replace(`${tag} `, ""), r.skills])
    );
    expect(codes).toEqual({
      Arjuna: [`${tag} DOZ D85`],
      Bima: [],
      Cakra: [`${tag} EXC 2600`, `${tag} OHT 777`],
      Dewi: [`${tag} OHT 777`],
    });
  });

  test("an empty page needs no code read and is empty", async () => {
    expect(
      await EmployeeRepository().findRegisterPage({
        page: 1,
        limit: 10,
        q: `${tag} nobody`,
      })
    ).toEqual({ rows: [], total: 0 });
  });
});

describe("findRegisterByNik", () => {
  test("one employee, the fields chosen one by one", async () => {
    expect(
      await EmployeeRepository().findRegisterByNik(nikOf("Cakra"))
    ).toEqual({
      nik: nikOf("Cakra"),
      name: nameOf("Cakra"),
      company: `${tag} PT`,
      department: `${tag} Dept`,
      position: `${tag} Posisi`,
      status: "aktif",
      joinDate: "2019-04-01",
      skills: [`${tag} EXC 2600`, `${tag} OHT 777`],
      photoFileName: "foto-cakra.jpg",
    });
  });

  test("nothing else of the record leaves with them", async () => {
    const row = await EmployeeRepository().findRegisterByNik(nikOf("Cakra"));
    expect(Object.keys(row!).sort()).toEqual(
      [
        "company",
        "department",
        "joinDate",
        "name",
        "nik",
        "photoFileName",
        "position",
        "skills",
        "status",
      ].sort()
    );
  });

  test("no join date and no photo are null; no codes is empty", async () => {
    expect(
      await EmployeeRepository().findRegisterByNik(nikOf("Bima"))
    ).toMatchObject({ joinDate: null, photoFileName: null, skills: [] });
  });

  test("a NIK that matches no one is null", async () => {
    expect(
      await EmployeeRepository().findRegisterByNik(nikOf("Tidak Ada"))
    ).toBeNull();
  });

  test("a NIK is matched whole and exactly, not as a pattern", async () => {
    expect(
      await EmployeeRepository().findRegisterByNik(nikOf("Cak"))
    ).toBeNull();
    expect(await EmployeeRepository().findRegisterByNik(nikOf("%"))).toBeNull();
  });
});

describe("findPhotoFileName", () => {
  test("the stored file name of an employee with a photo", async () => {
    expect(await EmployeeRepository().findPhotoFileName(nikOf("Cakra"))).toBe(
      "foto-cakra.jpg"
    );
  });

  test("null for an employee with no photo, and for a NIK that matches no one", async () => {
    expect(
      await EmployeeRepository().findPhotoFileName(nikOf("Bima"))
    ).toBeNull();
    expect(
      await EmployeeRepository().findPhotoFileName(nikOf("Tidak Ada"))
    ).toBeNull();
  });
});
