/**
 * People for the notice suites: a company, a department, a position, the
 * employees and their accounts, and the cleanup. Each suite makes its own,
 * under its own tag and NIK range, so the suites can run in any order and
 * beside each other.
 */

import { eq, inArray } from "drizzle-orm";
import type { RosterCode } from "@universe/contracts";

import { db, schema } from "../../../db/index";

export type PersonSpec = {
  nik: string;
  /** The account's default role slug; null for an employee with no account. */
  role?: string | null;
  /** Further roles the account holds (`user_roles`). */
  extraRoles?: string[];
  status?: "aktif" | "standby" | "nonaktif";
  /** False for a position outside fleet allocation (a clerk). Default true. */
  allocated?: boolean;
  simperExp?: string | null;
};

export type People = {
  tag: string;
  departmentId: string;
  positionId: string;
  /** NIK → employee id. */
  ids: Map<string, string>;
  /** NIK → user id, for those with an account. */
  users: Map<string, string>;
  id(nik: string): string;
  /**
   * Roster these days in a document of the fixture's department for the
   * month of the first date; `archived` files it in an archived one.
   */
  roster(
    days: { nik: string; date: string; code: RosterCode }[],
    archived?: boolean
  ): Promise<void>;
  cleanup(): Promise<void>;
};

const uid = () => crypto.randomUUID().slice(0, 8);

async function roleId(slug: string): Promise<string> {
  const [role] = await db
    .select({ id: schema.roles.id })
    .from(schema.roles)
    .where(eq(schema.roles.slug, slug))
    .limit(1);
  if (!role) throw new Error(`no seeded role "${slug}"`);
  return role.id;
}

export async function makePeople(
  label: string,
  specs: PersonSpec[]
): Promise<People> {
  const tag = `ZZ Uji ${label} ${uid()}`;
  const [company] = await db
    .insert(schema.companies)
    .values({ name: `${tag} PT`, code: `ZQ${uid().slice(0, 4)}` })
    .returning({ id: schema.companies.id });
  const [department] = await db
    .insert(schema.departments)
    .values({ name: `${tag} Dept`, companyId: company!.id })
    .returning({ id: schema.departments.id });
  const [position] = await db
    .insert(schema.positions)
    .values({
      name: `${tag} Operator`,
      departmentId: department!.id,
      fleetAllocation: true,
    })
    .returning({ id: schema.positions.id });
  const [clerkPosition] = await db
    .insert(schema.positions)
    .values({
      name: `${tag} Clerk`,
      departmentId: department!.id,
      fleetAllocation: false,
    })
    .returning({ id: schema.positions.id });

  const employees = await db
    .insert(schema.employees)
    .values(
      specs.map((spec) => ({
        nik: spec.nik,
        name: `${tag} ${spec.nik}`,
        companyId: company!.id,
        departmentId: department!.id,
        positionId: spec.allocated === false ? clerkPosition!.id : position!.id,
        status: spec.status ?? ("aktif" as const),
        simperExp: spec.simperExp ?? null,
      }))
    )
    .returning({ id: schema.employees.id, nik: schema.employees.nik });
  const ids = new Map(employees.map((e) => [e.nik, e.id]));

  const users = new Map<string, string>();
  for (const spec of specs) {
    if (!spec.role) continue;
    const [user] = await db
      .insert(schema.users)
      .values({
        nik: spec.nik,
        name: `${tag} ${spec.nik}`,
        passwordHash: "x",
        roleId: await roleId(spec.role),
        mustChangePassword: false,
      })
      .returning({ id: schema.users.id });
    users.set(spec.nik, user!.id);
    for (const extra of spec.extraRoles ?? [])
      await db
        .insert(schema.userRoles)
        .values({ userId: user!.id, roleId: await roleId(extra) });
  }

  const documents: string[] = [];
  const idOf = (nik: string) => {
    const found = ids.get(nik);
    if (!found) throw new Error(`no employee ${nik} in this fixture`);
    return found;
  };

  return {
    tag,
    departmentId: department!.id,
    positionId: position!.id,
    ids,
    users,
    id: idOf,
    async roster(days, archived = false) {
      if (!days.length) return;
      const [doc] = await db
        .insert(schema.rosterDocuments)
        .values({
          departmentId: department!.id,
          month: `${days[0]!.date.slice(0, 7)}-01`,
          fileName: `${tag}.xlsx`,
          status: archived ? "arsip" : "aktif",
        })
        .returning({ id: schema.rosterDocuments.id });
      documents.push(doc!.id);
      await db.insert(schema.rosterDays).values(
        days.map((d) => ({
          documentId: doc!.id,
          employeeId: idOf(d.nik),
          date: d.date,
          code: d.code,
        }))
      );
    },
    async cleanup() {
      if (documents.length)
        await db
          .delete(schema.rosterDocuments)
          .where(inArray(schema.rosterDocuments.id, documents));
      if (users.size)
        await db
          .delete(schema.users)
          .where(inArray(schema.users.id, [...users.values()]));
      if (ids.size)
        await db
          .delete(schema.employees)
          .where(inArray(schema.employees.id, [...ids.values()]));
      await db
        .delete(schema.positions)
        .where(inArray(schema.positions.id, [position!.id, clerkPosition!.id]));
      await db
        .delete(schema.departments)
        .where(eq(schema.departments.id, department!.id));
      await db
        .delete(schema.companies)
        .where(eq(schema.companies.id, company!.id));
    },
  };
}

/** Every notice of one employee, oldest first. */
export const noticesOf = (employeeId: string) =>
  db
    .select()
    .from(schema.personNotifications)
    .where(eq(schema.personNotifications.employeeId, employeeId))
    .orderBy(schema.personNotifications.createdAt);
