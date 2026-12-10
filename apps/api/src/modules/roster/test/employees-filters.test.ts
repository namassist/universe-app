/**
 * The employee list's `name` and `nik` text filters (ADR-0013): each operator,
 * AND across fields, literal wildcards, a total that equals the filtered set,
 * the caller's scope under a filter, and malformed parameters ignored.
 *
 *   bun --env-file=.env test src/modules/roster/test/employees-filters.test.ts
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Elysia } from "elysia";
import { eq, inArray } from "drizzle-orm";

import { createSession, SESSION_COOKIE } from "../../auth/service";
import { db, schema } from "../../../db/index";
import { redis } from "../../../libs/redis";
import { employeesRoutes } from "../employees";

const app = new Elysia().use(employeesRoutes);

const uid = () => crypto.randomUUID().slice(0, 6).toUpperCase();
const run = uid();
const tag = `ZZ Filter ${run}`;

const made = {
  users: [] as string[],
  roles: [] as string[],
  employees: [] as string[],
  positions: [] as string[],
  departments: [] as string[],
  companies: [] as string[],
  simperTypes: [] as string[],
};
let typeF = "";
let typeP = "";
let adminCookie = "";
let deptCookie = "";
let companyId = "";
let deptA = "";
let deptB = "";
let posA = "";
let posB = "";

type Row = { nik: string; name: string };
type Page = { rows: Row[]; total: number };

/** The fixtures' own niks come back, sorted, for one query string. */
async function ask(query: string, cookie = adminCookie): Promise<Page> {
  const res = await app.handle(
    new Request(`http://localhost/employees?${query}`, {
      headers: { cookie },
    })
  );
  expect(res.status).toBe(200);
  return (await res.json()) as Page;
}

/** Filter by name within this run's fixtures only, so the real data never shows. */
const names = async (query: string, cookie = adminCookie) =>
  (
    await ask(
      `pageSize=100&${query.includes("nik=") ? "" : `nik=contains.${run}&`}${query}`,
      cookie
    )
  ).rows
    .map((r) => r.name.replace(`${tag} `, ""))
    .sort();

async function makeEmployee(
  label: string,
  name: string,
  dept = deptA,
  pos = posA
) {
  const nik = `ZZF${run}${label}`;
  const [row] = await db
    .insert(schema.employees)
    .values({
      nik,
      name: `${tag} ${name}`,
      companyId,
      departmentId: dept,
      positionId: pos,
    })
    .returning({ id: schema.employees.id });
  made.employees.push(row!.id);
  return nik;
}

async function makeAccount(scope: "all" | "dept", nik: string | null) {
  const [role] = await db
    .insert(schema.roles)
    .values({ slug: `zz-filter-${uid()}`, name: tag, scope })
    .returning({ id: schema.roles.id });
  made.roles.push(role!.id);
  await db
    .insert(schema.rolePermissions)
    .values({ roleId: role!.id, menuSlug: "employees", mode: "view" });
  const [user] = await db
    .insert(schema.users)
    .values({
      nik,
      email: nik ? null : `zz-${uid()}@uji.local`,
      name: tag,
      passwordHash: "x",
      roleId: role!.id,
      mustChangePassword: false,
    })
    .returning({ id: schema.users.id });
  made.users.push(user!.id);
  const session = await createSession("user", user!.id, "cookie");
  return `${SESSION_COOKIE}=${session.id}`;
}

beforeAll(async () => {
  if (redis.status === "end") await redis.connect();
  const [company] = await db
    .insert(schema.companies)
    .values({ name: tag, code: `ZZ${run}` })
    .returning({ id: schema.companies.id });
  companyId = company!.id;
  made.companies.push(companyId);
  const depts = await db
    .insert(schema.departments)
    .values([
      { name: `${tag} A`, companyId },
      { name: `${tag} B`, companyId },
    ])
    .returning({ id: schema.departments.id });
  deptA = depts[0]!.id;
  deptB = depts[1]!.id;
  made.departments.push(deptA, deptB);
  const poss = await db
    .insert(schema.positions)
    .values([
      { name: `${tag} A`, departmentId: deptA },
      { name: `${tag} B`, departmentId: deptB },
    ])
    .returning({ id: schema.positions.id });
  posA = poss[0]!.id;
  posB = poss[1]!.id;
  made.positions.push(posA, posB);

  const types = await db
    .insert(schema.simperTypes)
    .values([{ name: `${tag} F` }, { name: `${tag} P` }])
    .returning({ id: schema.simperTypes.id });
  typeF = types[0]!.id;
  typeP = types[1]!.id;
  made.simperTypes.push(typeF, typeP);

  await makeEmployee("01", "Budi Santoso");
  await makeEmployee("02", "BUDIMAN Hakim");
  await makeEmployee("03", "Siti Aminah");
  await makeEmployee("04", "Rate 50% off");
  await makeEmployee("05", "Rate 50 off");
  await makeEmployee("06", "Under_score");
  await makeEmployee("07", "UnderXscore");
  await makeEmployee("08", "Budi Outsider", deptB, posB);
  const clerk = await makeEmployee("09", "Clerk");
  for (const [label, status] of [
    ["03", "standby"],
    ["04", "nonaktif"],
  ] as const)
    await db
      .update(schema.employees)
      .set({ status })
      .where(eq(schema.employees.nik, `ZZF${run}${label}`));

  // 01 and 02 hold F, 03 holds P, the rest hold none.
  for (const [label, simperTypeId] of [
    ["01", typeF],
    ["02", typeF],
    ["03", typeP],
  ] as const)
    await db
      .update(schema.employees)
      .set({ simperTypeId })
      .where(eq(schema.employees.nik, `ZZF${run}${label}`));

  adminCookie = await makeAccount("all", null);
  deptCookie = await makeAccount("dept", clerk);
});

afterAll(async () => {
  if (made.employees.length)
    await db
      .delete(schema.employees)
      .where(inArray(schema.employees.id, made.employees));
  if (made.users.length)
    await db.delete(schema.users).where(inArray(schema.users.id, made.users));
  if (made.roles.length)
    await db.delete(schema.roles).where(inArray(schema.roles.id, made.roles));
  if (made.simperTypes.length)
    await db
      .delete(schema.simperTypes)
      .where(inArray(schema.simperTypes.id, made.simperTypes));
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

describe("name filter", () => {
  test("contains is case-insensitive", async () => {
    expect(await names("name=contains.budi")).toEqual([
      "BUDIMAN Hakim",
      "Budi Outsider",
      "Budi Santoso",
    ]);
  });

  test("notcontains excludes", async () => {
    const got = await names("name=notcontains.budi");
    expect(got).not.toContain("Budi Santoso");
    expect(got).not.toContain("BUDIMAN Hakim");
    expect(got).toContain("Siti Aminah");
  });

  test("eq matches the whole name, ignoring case", async () => {
    expect(
      await names(`name=eq.${encodeURIComponent(`${tag} siti aminah`)}`)
    ).toEqual(["Siti Aminah"]);
    expect(await names("name=eq.siti")).toEqual([]);
  });

  test("percent and underscore match themselves", async () => {
    expect(await names(`name=contains.${encodeURIComponent("50%")}`)).toEqual([
      "Rate 50% off",
    ]);
    expect(await names("name=contains.a_e")).toEqual([]);
    expect(await names("name=contains.under_")).toEqual(["Under_score"]);
    expect(await names("name=eq.under_score")).toEqual([]);
  });
});

describe("nik filter", () => {
  test("eq, contains and notcontains", async () => {
    expect(
      (await ask(`nik=eq.zzf${run.toLowerCase()}03`)).rows.map((r) => r.nik)
    ).toEqual([`ZZF${run}03`]);
    expect((await ask(`nik=contains.${run}`)).total).toBe(9);
    const rest = await ask(`nik=notcontains.${run}&q=${run}`);
    expect(rest.rows.filter((r) => r.nik.includes(run))).toEqual([]);
  });
});

describe("filters combine", () => {
  test("name and nik are ANDed", async () => {
    expect(await names(`name=contains.budi&nik=eq.ZZF${run}01`)).toEqual([
      "Budi Santoso",
    ]);
    expect(await names(`name=contains.siti&nik=eq.ZZF${run}01`)).toEqual([]);
  });

  test("the total is the filtered set, not the page", async () => {
    const page = await ask(`nik=contains.${run}&name=contains.budi&pageSize=1`);
    expect(page.rows).toHaveLength(1);
    expect(page.total).toBe(3);
  });
});

describe("scope under a filter", () => {
  test("a department caller never sees another department", async () => {
    const page = await ask(
      `name=contains.budi&nik=contains.${run}`,
      deptCookie
    );
    expect(page.rows.map((r) => r.name.replace(`${tag} `, "")).sort()).toEqual([
      "BUDIMAN Hakim",
      "Budi Santoso",
    ]);
    expect(page.total).toBe(2);
  });
});

describe("malformed parameters", () => {
  test("are ignored one by one", async () => {
    const base = `nik=contains.${run}`;
    const all = (await ask(base)).total;
    for (const bad of [
      "name=contains.",
      "name=budi",
      "name=starts.budi",
      "name=.budi",
      "name=",
    ])
      expect((await ask(`${base}&${bad}`)).total).toBe(all);
    // A good one beside a bad one still applies.
    expect((await ask(`name=zzz&nik=contains.${run}03`)).total).toBe(1);
  });

  test("an undeclared field does not filter", async () => {
    const base = `nik=contains.${run}`;
    const all = (await ask(base)).total;
    expect((await ask(`${base}&position=in.x&email=eq.y`)).total).toBe(all);
  });
});

describe("department filter", () => {
  test("in keeps the listed departments", async () => {
    expect(await names(`department=in.${deptB}`)).toEqual(["Budi Outsider"]);
    expect((await names(`department=in.${deptA},${deptB}`)).length).toBe(9);
  });

  test("notin drops them", async () => {
    expect(await names(`department=notin.${deptA}`)).toEqual(["Budi Outsider"]);
    expect((await names(`department=notin.${deptA},${deptB}`)).length).toBe(0);
  });

  test("ANDs with name and nik, and the total is the filtered set", async () => {
    expect(
      await names(
        `department=in.${deptA}&name=contains.budi&nik=contains.${run}`
      )
    ).toEqual(["BUDIMAN Hakim", "Budi Santoso"]);
    const page = await ask(
      `department=in.${deptA}&nik=contains.${run}&pageSize=2`
    );
    expect(page.rows).toHaveLength(2);
    expect(page.total).toBe(8);
  });
});

describe("status filter", () => {
  test("in and notin over the three statuses", async () => {
    expect(await names("status=in.standby")).toEqual(["Siti Aminah"]);
    expect(await names("status=in.standby,nonaktif")).toEqual([
      "Rate 50% off",
      "Siti Aminah",
    ]);
    const notActive = await names("status=notin.aktif");
    expect(notActive).toEqual(["Rate 50% off", "Siti Aminah"]);
    expect((await names("status=notin.nonaktif")).length).toBe(8);
  });

  test("combines with department", async () => {
    expect(await names(`status=in.aktif&department=in.${deptB}`)).toEqual([
      "Budi Outsider",
    ]);
    expect(await names(`status=in.standby&department=in.${deptB}`)).toEqual([]);
  });

  test("the old selects' parameters no longer filter", async () => {
    const all = (await ask(`nik=contains.${run}`)).total;
    expect(all).toBe(9);
    expect((await ask(`nik=contains.${run}&status=standby`)).total).toBe(all);
    expect((await ask(`nik=contains.${run}&status=nonaktif`)).total).toBe(all);
    expect((await ask(`nik=contains.${run}&departmentId=${deptB}`)).total).toBe(
      all
    );
  });
});

describe("a department caller under a choice filter", () => {
  test("notin on their own department shows nothing outside it", async () => {
    const page = await ask(
      `department=notin.${deptA}&nik=contains.${run}`,
      deptCookie
    );
    expect(page.rows).toEqual([]);
    expect(page.total).toBe(0);
  });

  test("in on another department shows nothing either", async () => {
    const page = await ask(
      `department=in.${deptB}&nik=contains.${run}`,
      deptCookie
    );
    expect(page.total).toBe(0);
  });
});

describe("malformed choice values", () => {
  test("are ignored, and the rest still applies", async () => {
    const base = `nik=contains.${run}`;
    const all = (await ask(base)).total;
    for (const bad of [
      "department=",
      "department=in.",
      "department=deptB",
      "department=in.not-a-uuid",
      "department=any.x",
      "department=empty",
      "department=notempty",
      "status=in.bogus",
      "status=in.",
      "status=empty",
      "status=standby",
    ])
      expect((await ask(`${base}&${bad}`)).total).toBe(all);
    expect((await ask(`${base}&status=in.bogus,standby`)).total).toBe(1);
  });
});

describe("position filter", () => {
  test("in keeps the listed positions", async () => {
    expect(await names(`position=in.${posB}`)).toEqual(["Budi Outsider"]);
    expect((await names(`position=in.${posA},${posB}`)).length).toBe(9);
  });

  test("notin drops them", async () => {
    expect(await names(`position=notin.${posA}`)).toEqual(["Budi Outsider"]);
    expect((await names(`position=notin.${posA},${posB}`)).length).toBe(0);
  });

  test("ANDs with department and name, and the total is the filtered set", async () => {
    expect(await names(`position=in.${posA}&department=in.${deptB}`)).toEqual(
      []
    );
    expect(await names(`position=in.${posA}&name=contains.budi`)).toEqual([
      "BUDIMAN Hakim",
      "Budi Santoso",
    ]);
    const page = await ask(
      `position=in.${posA}&nik=contains.${run}&pageSize=2`
    );
    expect(page.rows).toHaveLength(2);
    expect(page.total).toBe(8);
  });

  test("a department caller still sees only their department", async () => {
    const page = await ask(
      `position=in.${posB}&nik=contains.${run}`,
      deptCookie
    );
    expect(page.total).toBe(0);
    const own = await ask(
      `position=notin.${posB}&nik=contains.${run}`,
      deptCookie
    );
    expect(own.total).toBe(8);
  });

  test("empty and notempty are ignored: a position is never empty", async () => {
    const all = (await ask(`nik=contains.${run}`)).total;
    expect((await ask(`nik=contains.${run}&position=empty`)).total).toBe(all);
    expect(
      (await ask(`nik=contains.${run}&position=in.not-a-uuid`)).total
    ).toBe(all);
  });
});

describe("simperCategory filter", () => {
  test("in and notin", async () => {
    expect(await names(`simperCategory=in.${typeF}`)).toEqual([
      "BUDIMAN Hakim",
      "Budi Santoso",
    ]);
    expect(await names(`simperCategory=in.${typeF},${typeP}`)).toHaveLength(3);
    // notin keeps people with no category, as `not in` over a nullable column
    // would silently drop them otherwise.
    expect(await names(`simperCategory=notin.${typeF}`)).toHaveLength(7);
  });

  test("empty finds people with no category, notempty the rest", async () => {
    expect(await names("simperCategory=empty")).toHaveLength(6);
    expect(await names("simperCategory=notempty")).toEqual([
      "BUDIMAN Hakim",
      "Budi Santoso",
      "Siti Aminah",
    ]);
  });

  test("ANDs with the other fields, and the total is the filtered set", async () => {
    expect(
      await names(`simperCategory=in.${typeF}&name=contains.budiman`)
    ).toEqual(["BUDIMAN Hakim"]);
    const page = await ask(
      `simperCategory=empty&nik=contains.${run}&pageSize=2`
    );
    expect(page.rows).toHaveLength(2);
    expect(page.total).toBe(6);
  });

  test("scope holds under empty", async () => {
    const page = await ask(
      `simperCategory=empty&nik=contains.${run}`,
      deptCookie
    );
    // Eight fixtures sit in the caller's department, three of them with one.
    expect(page.total).toBe(5);
  });

  test("malformed values are ignored", async () => {
    const all = (await ask(`nik=contains.${run}`)).total;
    for (const bad of [
      "simperCategory=in.x",
      "simperCategory=in.",
      "simperCategory=any.x",
    ])
      expect((await ask(`nik=contains.${run}&${bad}`)).total).toBe(all);
  });
});
