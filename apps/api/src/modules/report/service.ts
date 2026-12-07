/**
 * Which departments a caller may read a report for. Peringkat Operator
 * (`modules/points`) narrows by the same rule, so both go through here rather
 * than through this module's controller.
 */

import { asc, eq } from "drizzle-orm";
import type { SessionPrincipal } from "@universe/contracts";

import { departmentIdOfNik } from "../../auth/scope";
import { db, schema } from "../../db/index";

export type Department = { id: string; name: string };

export type DepartmentScope =
  | { kind: "ok"; department: Department | null }
  | { kind: "forbidden" }
  | { kind: "unknown" };

export async function departmentById(id: string): Promise<Department | null> {
  const [row] = await db
    .select({ id: schema.departments.id, name: schema.departments.name })
    .from(schema.departments)
    .where(eq(schema.departments.id, id))
    .limit(1);
  return row ?? null;
}

/**
 * The department a caller's report is narrowed to — never wider than theirs.
 * Peringkat Operator narrows by the same rule (`modules/points/index.ts`).
 */
export async function reportDepartment(
  principal: SessionPrincipal,
  requested: string | undefined
): Promise<DepartmentScope> {
  if (principal.kind !== "user") return { kind: "forbidden" };

  if (principal.scope === "all") {
    if (!requested) return { kind: "ok", department: null };
    const department = await departmentById(requested);
    return department ? { kind: "ok", department } : { kind: "unknown" };
  }

  /* `self`, or a `dept` account whose NIK names nobody: closed, the way
     `scopeWhere` fails for the same accounts. */
  if (principal.scope !== "dept" || !principal.nik)
    return { kind: "forbidden" };
  const own = await departmentIdOfNik(principal.nik);
  if (!own || (requested && requested !== own)) return { kind: "forbidden" };
  const department = await departmentById(own);
  return department ? { kind: "ok", department } : { kind: "forbidden" };
}

/**
 * The departments a caller may narrow a report to — every one for a site-wide
 * role, their own for a `dept` role, none otherwise. Peringkat Operator's
 * filter offers the same list.
 */
export async function departmentsFor(
  principal: SessionPrincipal
): Promise<{ id: string; name: string; company: string }[]> {
  if (principal.kind !== "user") return [];
  const base = db
    .select({
      id: schema.departments.id,
      name: schema.departments.name,
      company: schema.companies.code,
    })
    .from(schema.departments)
    .innerJoin(
      schema.companies,
      eq(schema.companies.id, schema.departments.companyId)
    )
    .$dynamic();
  if (principal.scope === "all")
    return base.orderBy(
      asc(schema.departments.name),
      asc(schema.companies.code)
    );
  const scope = await reportDepartment(principal, undefined);
  if (scope.kind !== "ok" || !scope.department) return [];
  return base.where(eq(schema.departments.id, scope.department.id));
}
