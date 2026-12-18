/**
 * The register's list read moving to the repository (#262) changes the
 * contract around it, not the rows: for the same search, filters, page and
 * caller, `EmployeeRepository().findAll` answers exactly what today's
 * `GET /v1/employees` answers. Run over the seed's sample workforce, so the
 * comparison sees real variety; it creates only the accounts it asks with.
 * Remove this test with the old route (#247).
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { asc, eq, inArray, isNull } from "drizzle-orm";
import { Elysia } from "elysia";
import type { SessionPrincipal } from "@universe/contracts";
import { EmployeeRepository } from "@repositories";

import { db, schema } from "../db/index";
import { redis } from "../libs/redis";
import { createSession, SESSION_COOKIE } from "../modules/auth/service";
import { employeesRoutes } from "../modules/roster/employees";

const app = new Elysia().use(employeesRoutes);
const tag = `ZZ Uji Parity ${crypto.randomUUID().slice(0, 6)}`;

const made = { users: [] as string[], roles: [] as string[] };
const callers: {
  label: string;
  cookie: string;
  principal: SessionPrincipal;
}[] = [];
let departmentId = "";
/** Two SIMPER code ids, comma-separated; set in `beforeAll`. */
let codes = "";

/** An account of `scope`, its session cookie, and the principal it resolves to. */
async function account(scope: "all" | "dept" | "self", nik: string | null) {
  const [role] = await db
    .insert(schema.roles)
    .values({
      slug: `zz-parity-${crypto.randomUUID().slice(0, 8)}`,
      name: tag,
      scope,
    })
    .returning({ id: schema.roles.id });
  made.roles.push(role!.id);
  await db
    .insert(schema.rolePermissions)
    .values({ roleId: role!.id, menuSlug: "employees", mode: "view" });
  const [user] = await db
    .insert(schema.users)
    .values({
      nik,
      email: nik
        ? null
        : `zz-parity-${crypto.randomUUID().slice(0, 8)}@uji.local`,
      name: tag,
      passwordHash: "x",
      roleId: role!.id,
      mustChangePassword: false,
    })
    .returning({ id: schema.users.id });
  made.users.push(user!.id);
  const session = await createSession("user", user!.id, "cookie");
  const principal: SessionPrincipal = {
    kind: "user",
    id: user!.id,
    name: tag,
    email: null,
    nik,
    roleId: role!.id,
    roleName: tag,
    scope,
    roles: [{ id: role!.id, name: tag, scope }],
    mustChangePassword: false,
  };
  return { cookie: `${SESSION_COOKIE}=${session.id}`, principal };
}

beforeAll(async () => {
  if (redis.status === "end") await redis.connect();
  // Two people with no account yet: an account's NIK is unique.
  const [someone, another] = await db
    .select({
      nik: schema.employees.nik,
      departmentId: schema.employees.departmentId,
    })
    .from(schema.employees)
    .leftJoin(schema.users, eq(schema.users.nik, schema.employees.nik))
    .where(isNull(schema.users.id))
    .orderBy(asc(schema.employees.nik))
    .limit(2);
  if (!someone || !another)
    throw new Error("The seed's sample workforce is missing");
  departmentId = someone.departmentId;
  // Two codes the workforce holds, so `any` / `all` / `none` match someone.
  const held = await db
    .selectDistinct({ id: schema.employeeSkills.simperCodeId })
    .from(schema.employeeSkills)
    .orderBy(asc(schema.employeeSkills.simperCodeId))
    .limit(2);
  codes = held.map((code) => code.id).join(",");
  callers.push(
    { label: "all", ...(await account("all", null)) },
    { label: "dept", ...(await account("dept", someone.nik)) },
    { label: "self", ...(await account("self", another.nik)) }
  );
});

afterAll(async () => {
  if (made.users.length)
    await db.delete(schema.users).where(inArray(schema.users.id, made.users));
  if (made.roles.length)
    await db.delete(schema.roles).where(inArray(schema.roles.id, made.roles));
});

/** The same question in the old dialect and the new. */
const QUESTIONS: [string, Record<string, string>, string?][] = [
  ["no filter", {}],
  ["a search", {}, "a"],
  ["status any of", { status: "in.aktif,standby" }],
  ["permit category empty", { simperCategory: "empty" }],
  ["expiry already expired", { simperExp: "expired" }],
  ["expiry within 60 days", { simperExp: "within.60" }],
  ["expiry empty", { simperExp: "empty" }],
  ["name does not contain", { name: "notcontains.a" }],
  ["no SIMPER code", { simperCode: "empty" }],
  ["holds any of two codes", { simperCode: "any.<codes>" }],
  ["holds both codes", { simperCode: "all.<codes>" }],
  ["holds neither code", { simperCode: "none.<codes>" }],
];

describe("EmployeeRepository().findAll answers what GET /v1/employees answers", () => {
  for (const [label, filter, search] of QUESTIONS)
    test(label, async () => {
      const department = { department: `notin.${departmentId}` };
      for (const extra of [{}, department] as Record<string, string>[])
        for (const { cookie, principal } of callers) {
          const asked: Record<string, string> = Object.fromEntries(
            Object.entries({ ...filter, ...extra }).map(([key, value]) => [
              key,
              value.replace("<codes>", codes),
            ])
          );
          const legacy = new URLSearchParams({ pageSize: "100", ...asked });
          if (search) legacy.set("q", search);
          const response = await app.handle(
            new Request(`http://localhost/employees?${legacy}`, {
              headers: { cookie },
            })
          );
          expect(response.status).toBe(200);
          const old = (await response.json()) as {
            rows: unknown[];
            total: number;
          };

          const page = await EmployeeRepository().findAll(
            { page: 1, perPage: 100, search, filter: asked },
            principal
          );

          if (label === "no filter" && !Object.keys(extra).length)
            expect(old.total).toBeGreaterThan(0);
          expect(page.data).toEqual(old.rows as typeof page.data);
          expect(page.meta.totalCount).toBe(old.total);
        }
    });
});
