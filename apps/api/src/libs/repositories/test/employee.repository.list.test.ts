/**
 * The employee register's list read, asked of the repository itself (#262):
 * the default order, the page and its total, each filter type with its
 * operators, the caller's scope, and the refusals. Expected rows are this
 * run's fixtures, named; every query searches for the run's tag so the seed's
 * workforce never enters a page.
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { inArray } from "drizzle-orm";
import type { Scope, SessionPrincipal } from "@universe/contracts";
import { BadRequestError } from "@errors";
import { EmployeeRepository } from "@repositories";
import type { DatatableType } from "@types";
import { localDate } from "@utils";

import { db, schema } from "../../../db/index";

const uid = () => crypto.randomUUID().slice(0, 6).toUpperCase();
/** Hex: a text filter in a test must use letters hex never spells (o, u, …). */
const run = uid();
const tag = `ZZ Uji List ${run}`;

const made = {
  employees: [] as string[],
  positions: [] as string[],
  departments: [] as string[],
  companies: [] as string[],
  types: [] as string[],
  codes: [] as string[],
};
const id = new Map<string, string>();
const nikOf = (who: string) => `ZZL${run}${who}`;
const nameOf = (who: string) => `${tag} ${who}`;

/** `days` from the site's today, as an ISO date. */
function fromToday(days: number): string {
  const at = new Date(`${localDate(new Date())}T00:00:00Z`);
  at.setUTCDate(at.getUTCDate() + days);
  return at.toISOString().slice(0, 10);
}

const everyone: SessionPrincipal = {
  kind: "user",
  id: crypto.randomUUID(),
  name: tag,
  email: null,
  nik: null,
  roleId: crypto.randomUUID(),
  roleName: tag,
  scope: "all",
  roles: [],
  mustChangePassword: false,
};
const caller = (scope: Scope, who: string): SessionPrincipal => ({
  ...everyone,
  nik: nikOf(who),
  scope,
});

/** The run's fixtures a request lets through, by short name, in page order. */
async function seen(
  request: Partial<DatatableType> = {},
  principal = everyone
): Promise<string[]> {
  const page = await EmployeeRepository().findAll(
    { page: 1, perPage: 100, search: tag, filter: {}, ...request },
    principal
  );
  return page.data.map((row) => row.name.replace(`${tag} `, ""));
}

beforeAll(async () => {
  const [company] = await db
    .insert(schema.companies)
    .values({ name: tag, code: `ZZ${run}` })
    .returning({ id: schema.companies.id });
  made.companies.push(company!.id);
  const departments = await db
    .insert(schema.departments)
    .values(
      ["A", "B"].map((d) => ({ name: `${tag} ${d}`, companyId: company!.id }))
    )
    .returning({ id: schema.departments.id });
  id.set("deptA", departments[0]!.id).set("deptB", departments[1]!.id);
  made.departments.push(...departments.map((d) => d.id));
  const positions = await db
    .insert(schema.positions)
    .values(departments.map((d) => ({ name: tag, departmentId: d.id })))
    .returning({ id: schema.positions.id });
  id.set("posA", positions[0]!.id).set("posB", positions[1]!.id);
  made.positions.push(...positions.map((p) => p.id));
  const [type] = await db
    .insert(schema.simperTypes)
    .values({ name: `${tag} F` })
    .returning({ id: schema.simperTypes.id });
  id.set("typeF", type!.id);
  made.types.push(type!.id);
  for (const code of ["EXC", "OHT"]) {
    const [row] = await db
      .insert(schema.simperCodes)
      .values({ name: `${tag} ${code}` })
      .returning({ id: schema.simperCodes.id });
    id.set(code, row!.id);
    made.codes.push(row!.id);
  }

  const people = [
    // who, department, status, permit type, expiry, codes, last edited
    [
      "Alice",
      "A",
      "aktif",
      "typeF",
      "1998-01-01",
      ["EXC", "OHT"],
      "2020-01-04",
    ],
    ["Andi", "A", "standby", null, fromToday(10), ["EXC"], "2020-01-03"],
    ["Bob", "B", "nonaktif", "typeF", "2099-01-01", [], "2020-01-05"],
    ["Budi", "B", "aktif", null, null, ["OHT"], "2020-01-02"],
  ] as const;
  for (const [who, dept, status, typeKey, exp, codes, edited] of people) {
    const [row] = await db
      .insert(schema.employees)
      .values({
        nik: nikOf(who),
        name: nameOf(who),
        companyId: company!.id,
        departmentId: id.get(`dept${dept}`)!,
        positionId: id.get(`pos${dept}`)!,
        simperTypeId: typeKey ? id.get(typeKey)! : null,
        simperExp: exp,
        status,
        updatedAt: new Date(`${edited}T00:00:00Z`),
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
  const drop = async (
    table:
      | typeof schema.employees
      | typeof schema.positions
      | typeof schema.departments
      | typeof schema.companies
      | typeof schema.simperTypes
      | typeof schema.simperCodes,
    ids: string[]
  ) => {
    if (ids.length) await db.delete(table).where(inArray(table.id, ids));
  };
  await drop(schema.employees, made.employees);
  await drop(schema.simperCodes, made.codes);
  await drop(schema.simperTypes, made.types);
  await drop(schema.positions, made.positions);
  await drop(schema.departments, made.departments);
  await drop(schema.companies, made.companies);
});

describe("EmployeeRepository().findAll: the page", () => {
  test("reads the active first, most recently edited first, the inactive last", async () => {
    expect(await seen()).toEqual(["Alice", "Andi", "Budi", "Bob"]);
  });

  test("answers one slim row per person, with the codes they hold", async () => {
    const page = await EmployeeRepository().findAll(
      { page: 1, perPage: 1, search: tag, filter: {} },
      everyone
    );

    expect(page.meta).toEqual({ page: 1, limit: 1, totalCount: 4 });
    expect(page.data).toEqual([
      {
        id: made.employees[0]!,
        nik: nikOf("Alice"),
        name: nameOf("Alice"),
        departmentName: `${tag} A`,
        positionName: tag,
        simperTypeName: `${tag} F`,
        simperNo: "",
        simperExp: "1998-01-01",
        status: "aktif",
        inductionHold: false,
        photoFileName: null,
        simperCodes: [`${tag} EXC`, `${tag} OHT`],
      },
    ]);
  });

  test("cuts the page from the whole set, and counts the whole set", async () => {
    const page = await EmployeeRepository().findAll(
      { page: 2, perPage: 3, search: tag, filter: {} },
      everyone
    );

    expect(page.data.map((r) => r.nik)).toEqual([nikOf("Bob")]);
    expect(page.meta).toEqual({ page: 2, limit: 3, totalCount: 4 });
  });

  test("a page past the end is empty, with the true total", async () => {
    const page = await EmployeeRepository().findAll(
      { page: 9, perPage: 3, search: tag, filter: {} },
      everyone
    );

    expect(page.data).toEqual([]);
    expect(page.meta.totalCount).toBe(4);
  });

  test("the default order reverses, the inactive first", async () => {
    expect(await seen({ sort: "recent", sortDirection: "asc" })).toEqual([
      "Bob",
      "Budi",
      "Andi",
      "Alice",
    ]);
  });
});

describe("EmployeeRepository().findAll: filters", () => {
  test.each([
    ["text contains", { name: "contains.ali" }, ["Alice"]],
    [
      "text does not contain",
      { name: "notcontains.ob" },
      ["Alice", "Andi", "Budi"],
    ],
    ["choice not in", { department: "notin.deptA" }, ["Budi", "Bob"]],
    [
      "choice empty on a nullable column",
      { simperCategory: "empty" },
      ["Andi", "Budi"],
    ],
    [
      "choice not in keeps the empty",
      { simperCategory: "notin.typeF" },
      ["Andi", "Budi"],
    ],
    ["enum choice", { status: "in.aktif,standby" }, ["Alice", "Andi", "Budi"]],
    ["set has all of", { simperCode: "all.EXC,OHT" }, ["Alice"]],
    ["set has none of", { simperCode: "none.EXC" }, ["Budi", "Bob"]],
    ["set has none", { simperCode: "empty" }, ["Bob"]],
    ["date already expired", { simperExp: "expired" }, ["Alice"]],
    ["date expires within 30 days", { simperExp: "within.30" }, ["Andi"]],
    ["date empty", { simperExp: "empty" }, ["Budi"]],
    ["date range", { simperExp: "between.1997-12-31,1998-01-02" }, ["Alice"]],
    ["date on a day", { simperExp: "on.2099-01-01" }, ["Bob"]],
  ])("%s", async (_, filter, expected) => {
    /* Fixture names stand in for their ids. */
    const withIds = Object.fromEntries(
      Object.entries(filter).map(([key, value]) => [
        key,
        value.replace(/deptA|typeF|EXC|OHT/g, (k) => id.get(k)!),
      ])
    );

    expect(await seen({ filter: withIds })).toEqual(expected);
  });

  test("filters combine with AND, and with the search", async () => {
    expect(
      await seen({
        filter: { status: "in.aktif", department: `in.${id.get("deptB")}` },
      })
    ).toEqual(["Budi"]);
  });

  test("refuses an unknown key and an unreadable value", async () => {
    await expect(seen({ filter: { colour: "in.red" } })).rejects.toThrow(
      BadRequestError
    );
    await expect(seen({ filter: { status: "in.cuti" } })).rejects.toThrow(
      BadRequestError
    );
    await expect(
      seen({ filter: { department: "in.not-a-uuid" } })
    ).rejects.toThrow(BadRequestError);
  });
});

describe("EmployeeRepository().findAll: scope", () => {
  test("a department caller sees their own department only", async () => {
    expect(await seen({}, caller("dept", "Andi"))).toEqual(["Alice", "Andi"]);
  });

  test("a self caller sees their own record only", async () => {
    expect(await seen({}, caller("self", "Budi"))).toEqual(["Budi"]);
  });

  test("the total counts what the scope lets through", async () => {
    const page = await EmployeeRepository().findAll(
      { page: 1, perPage: 1, search: tag, filter: {} },
      caller("dept", "Bob")
    );

    expect(page.meta.totalCount).toBe(2);
  });

  test("a device sees nobody", async () => {
    const wall: SessionPrincipal = {
      kind: "device",
      id: "ZZ-TV",
      name: tag,
      deviceKind: "fleet",
    };

    expect(await seen({}, wall)).toEqual([]);
  });
});
