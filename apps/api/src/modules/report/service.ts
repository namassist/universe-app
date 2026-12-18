/**
 * Which departments a caller may read a report for. Peringkat Operator
 * (`modules/points`) narrows by the same rule, so both go through here rather
 * than through this module's controller.
 */

import { asc, eq } from "drizzle-orm";
import type { Filter, SessionPrincipal } from "@universe/contracts";

import { EmployeeRepository } from "@repositories";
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
  const own = await EmployeeRepository().departmentIdOfNik(principal.nik);
  if (!own || (requested && requested !== own)) return { kind: "forbidden" };
  const department = await departmentById(own);
  return department ? { kind: "ok", department } : { kind: "forbidden" };
}

/** The departments a query names: these, or (`negate`) every one but these. */
export type DepartmentFilter = { ids: string[]; negate: boolean };

/** A parsed Departemen filter (ADR-0013) as the scope rule takes it; none
    where it is absent. */
export function departmentFilterOf(
  filter: Filter | undefined
): DepartmentFilter | undefined {
  return filter?.type === "choice"
    ? { ids: filter.values, negate: filter.operator === "notin" }
    : undefined;
}

/** `DepartmentScope` for several departments: what a sheet holds and is named
    by. */
export type SheetDepartments =
  | {
      kind: "ok";
      /** The departments whose rows are kept; null for every row. */
      ids: string[] | null;
      /** The departments the sheet is named by, under `negate` the ones left out. */
      named: Department[];
      negate: boolean;
    }
  | { kind: "forbidden" }
  | { kind: "unknown" };

/** A one-department answer of the rule above, as the report's rows take it. */
export function oneDepartment(scope: DepartmentScope): SheetDepartments {
  if (scope.kind !== "ok") return scope;
  const { department } = scope;
  return {
    kind: "ok",
    ids: department ? [department.id] : null,
    named: department ? [department] : [],
    negate: false,
  };
}

/** The whole register, with the code of the company each belongs to. */
export function departmentsWithCompany(): Promise<
  { id: string; name: string; company: string }[]
> {
  return db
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
    .orderBy(asc(schema.departments.name), asc(schema.companies.code));
}

/**
 * A department's name as a sheet spells it, by id. Companies share department
 * names: one that two of them use carries its company code, in brackets, as
 * " · " parts row 5's department from its other notes.
 */
export function departmentNamesApart(
  departments: readonly { id: string; name: string; company: string }[]
): Map<string, string> {
  return new Map(
    departments.map(({ id, name, company }) => [
      id,
      departments.some((d) => d.id !== id && d.name === name)
        ? `${name} (${company})`
        : name,
    ])
  );
}

/**
 * The web report's departments (#218, ADR-0013 amendment): the rule of
 * `reportDepartment` for several of them. A `dept` role reads its own, and
 * naming any other department, under `in` or `notin`, is refused rather than
 * intersected away: an empty sheet under their own heading would read as
 * "nobody". So is "none of mine".
 */
export async function reportDepartments(
  principal: SessionPrincipal,
  filter: DepartmentFilter | undefined
): Promise<SheetDepartments> {
  const own = oneDepartment(await reportDepartment(principal, undefined));
  if (own.kind !== "ok" || !filter) return own;

  if (own.ids) {
    const [id] = own.ids;
    return filter.negate || filter.ids.some((asked) => asked !== id)
      ? { kind: "forbidden" }
      : own;
  }

  /* The whole register, matched here: an id that is no uuid names no
     department without ever reaching a uuid cast. */
  const departments = await departmentsWithCompany();
  const asked = new Set(filter.ids);
  const picked = departments.filter((d) => asked.has(d.id));
  if (picked.length !== asked.size) return { kind: "unknown" };
  const names = departmentNamesApart(departments);
  const named = picked.map(({ id }) => ({ id, name: names.get(id)! }));
  return {
    kind: "ok",
    ids: (filter.negate
      ? departments.filter((d) => !asked.has(d.id))
      : picked
    ).map((d) => d.id),
    named,
    negate: filter.negate,
  };
}

/** How the sheet names what it was narrowed to; null for the whole site. */
export function departmentsLabel(
  scope: Extract<SheetDepartments, { kind: "ok" }>
): string | null {
  if (!scope.named.length) return null;
  const names = scope.named.map((d) => d.name).join(", ");
  return scope.negate ? `Semua departemen kecuali ${names}` : names;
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
