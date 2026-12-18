/**
 * Who a caller may see, asked of the repository itself (spec #274).
 *
 * The predicate is judged by the rows it lets through a real query, never by
 * how it is written. Every case that cannot be resolved must come back empty:
 * an empty list is a missing master record, a full one is a leak.
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { and, inArray, type SQL } from "drizzle-orm";
import type { Scope, SessionPrincipal } from "@universe/contracts";

import { EmployeeRepository } from "@repositories";
import { db, schema } from "../../../db/index";

const uid = () => crypto.randomUUID().slice(0, 8);
const tag = `ZZ Uji Repo ${uid()}`;

/** Two people in department A, one in B, and a NIK the register does not hold. */
const alice = `ZZAlice${uid()}`;
const andi = `ZZAndi${uid()}`;
const bob = `ZZBob${uid()}`;
const stranger = `ZZAsing${uid()}`;

let companyId = "";
let departmentA = "";
let departmentB = "";
let roleId = "";

const caller = (scope: Scope, nik: string | null): SessionPrincipal => ({
  kind: "user",
  id: crypto.randomUUID(),
  name: tag,
  email: null,
  nik,
  roleId,
  roleName: tag,
  scope,
  roles: [{ id: roleId, name: tag, scope }],
  mustChangePassword: false,
});

const wall: SessionPrincipal = {
  kind: "device",
  id: "ZZ-TV",
  name: tag,
  deviceKind: "fleet",
};

/** The fixtures' employees a predicate lets through. */
async function employeesSeen(predicate: SQL): Promise<string[]> {
  const rows = await db
    .select({ nik: schema.employees.nik })
    .from(schema.employees)
    .where(
      and(
        inArray(schema.employees.nik, [alice, andi, bob, stranger]),
        predicate
      )
    );
  return rows.map((row) => row.nik).sort();
}

/** The same for a table that knows a person only by NIK: here, the accounts. */
async function accountsSeen(predicate: SQL): Promise<(string | null)[]> {
  const rows = await db
    .select({ nik: schema.users.nik })
    .from(schema.users)
    .where(
      and(inArray(schema.users.nik, [alice, andi, bob, stranger]), predicate)
    );
  return rows.map((row) => row.nik).sort();
}

beforeAll(async () => {
  const [company] = await db
    .insert(schema.companies)
    .values({ name: tag, code: `ZZ${uid()}` })
    .returning({ id: schema.companies.id });
  companyId = company!.id;

  const department = async (name: string) => {
    const [row] = await db
      .insert(schema.departments)
      .values({ name: `${tag} ${name}`, companyId })
      .returning({ id: schema.departments.id });
    const [position] = await db
      .insert(schema.positions)
      .values({ name: tag, departmentId: row!.id })
      .returning({ id: schema.positions.id });
    return { id: row!.id, positionId: position!.id };
  };
  const a = await department("A");
  const b = await department("B");
  departmentA = a.id;
  departmentB = b.id;

  const employee = (nik: string, home: typeof a) => ({
    nik,
    name: `${tag} ${nik}`,
    companyId,
    departmentId: home.id,
    positionId: home.positionId,
  });
  await db
    .insert(schema.employees)
    .values([employee(alice, a), employee(andi, a), employee(bob, b)]);

  const [role] = await db
    .insert(schema.roles)
    .values({ slug: `zz-repo-${uid()}`, name: tag, scope: "dept" })
    .returning({ id: schema.roles.id });
  roleId = role!.id;
  await db.insert(schema.users).values(
    [alice, andi, bob, stranger].map((nik) => ({
      nik,
      name: tag,
      passwordHash: "x",
      roleId,
    }))
  );
});

afterAll(async () => {
  const departments = [departmentA, departmentB].filter(Boolean);
  await db
    .delete(schema.users)
    .where(inArray(schema.users.nik, [alice, andi, bob, stranger]));
  if (roleId)
    await db.delete(schema.roles).where(inArray(schema.roles.id, [roleId]));
  await db
    .delete(schema.employees)
    .where(inArray(schema.employees.nik, [alice, andi, bob]));
  if (departments.length) {
    await db
      .delete(schema.positions)
      .where(inArray(schema.positions.departmentId, departments));
    await db
      .delete(schema.departments)
      .where(inArray(schema.departments.id, departments));
  }
  if (companyId)
    await db
      .delete(schema.companies)
      .where(inArray(schema.companies.id, [companyId]));
});

describe("the department of a NIK", () => {
  test("is the department's id", async () => {
    expect(await EmployeeRepository().departmentIdOfNik(alice)).toBe(
      departmentA
    );
    expect(await EmployeeRepository().departmentIdOfNik(bob)).toBe(departmentB);
  });

  test("is null for a NIK the register does not hold", async () => {
    expect(await EmployeeRepository().departmentIdOfNik(stranger)).toBeNull();
  });
});

describe("scope on a table with a department and a NIK", () => {
  const columns = {
    dept: schema.employees.departmentId,
    self: schema.employees.nik,
  };
  const seenBy = async (principal: SessionPrincipal, on = {}) =>
    employeesSeen(
      await EmployeeRepository().scopeWhere(principal, { ...columns, ...on })
    );

  test("all sees everyone, a NIK or not", async () => {
    expect(await seenBy(caller("all", null))).toEqual([alice, andi, bob]);
  });

  test("dept sees its own department only", async () => {
    expect(await seenBy(caller("dept", alice))).toEqual([alice, andi]);
    expect(await seenBy(caller("dept", bob))).toEqual([bob]);
  });

  test("self sees one person only", async () => {
    expect(await seenBy(caller("self", alice))).toEqual([alice]);
  });

  test("a device sees nobody", async () => {
    expect(await seenBy(wall)).toEqual([]);
  });

  test("an account without a NIK sees nobody", async () => {
    expect(await seenBy(caller("dept", null))).toEqual([]);
    expect(await seenBy(caller("self", null))).toEqual([]);
  });

  test("an account whose NIK is not in the register sees nobody", async () => {
    expect(await seenBy(caller("dept", stranger))).toEqual([]);
    expect(await seenBy(caller("self", stranger))).toEqual([]);
  });

  test("a table without the column the scope needs answers nobody, not everyone", async () => {
    expect(await seenBy(caller("dept", alice), { dept: undefined })).toEqual(
      []
    );
    expect(await seenBy(caller("self", alice), { self: undefined })).toEqual(
      []
    );
  });
});

describe("scope on a table that names a person only by NIK", () => {
  const seenBy = async (principal: SessionPrincipal) =>
    accountsSeen(
      await EmployeeRepository().nikInScope(principal, schema.users.nik)
    );

  test("all sees every row, a NIK outside the register included", async () => {
    expect(await seenBy(caller("all", null))).toEqual(
      [alice, andi, bob, stranger].sort()
    );
  });

  test("dept sees the rows of its own people, self its own", async () => {
    expect(await seenBy(caller("dept", alice))).toEqual([alice, andi]);
    expect(await seenBy(caller("self", bob))).toEqual([bob]);
  });

  test("a device, and an account the register cannot place, see nothing", async () => {
    expect(await seenBy(wall)).toEqual([]);
    for (const scope of ["dept", "self"] as const)
      for (const nik of [null, stranger])
        expect(await seenBy(caller(scope, nik)), `${scope} ${nik}`).toEqual([]);
  });
});
