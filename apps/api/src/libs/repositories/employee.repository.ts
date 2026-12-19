/**
 * The employee register, and the question most of the API puts to it: which
 * rows may this caller see?
 *
 * Scope is only enforceable server-side, so it belongs in the where clause of
 * every scoped read and write (design D8) — not in the UI, and not in a filter
 * applied after the rows have already been fetched. A repository method that
 * reads or writes scoped rows takes the caller's `principal` and builds its
 * predicate here (`.claude/rules/rbac.md`).
 */

import {
  and,
  asc,
  count,
  eq,
  exists,
  ilike,
  inArray,
  notExists,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import type { AnyPgColumn, PgSelect } from "drizzle-orm/pg-core";
import {
  EMPLOYEE_FILTER_SPEC,
  EMPLOYEE_STATUSES,
  type EmployeeStatus,
  type Filter,
  type SessionPrincipal,
} from "@universe/contracts";
import type {
  DatatableType,
  DefaultSort,
  EmployeeList,
  EmployeeRegisterEntry,
  PaginationResponse,
} from "@types";
import { DatatableToolkit, localDate } from "@utils";

import { db, schema } from "../../db/index";
import { choiceWhere, dateWhere, textWhere } from "../filter-where";
import { literalPattern } from "../like";

/** Matches nothing. The shape every unresolvable scope collapses to. */
const NOTHING: SQL = sql`false`;
/** Matches everything — the `all` scope adds no filter. */
const EVERYTHING: SQL = sql`true`;

export type ScopeColumns = {
  /**
   * The departemen column on the target table, when it has one.
   *
   * A `department_id`, not a department *name* (design D9). The distinction
   * matters more than it looks: comparing a name against a uuid column raises
   * no error, it simply never matches — and the symptom is a `dept` caller
   * seeing an empty set, which is indistinguishable from the feature not being
   * finished yet.
   */
  dept?: AnyPgColumn;
  /** The NIK column identifying whose record a row is, when it has one. */
  self?: AnyPgColumn;
};

const emp = schema.employees;
const cmp = schema.companies;
const pos = schema.positions;
const dpt = schema.departments;
const spt = schema.simperTypes;
const skills = schema.employeeSkills;

/**
 * The register's sort keys. `recent` is its own order (owner, 2026-12-02): the
 * active and standby first, then the most recently edited, `created_at` for
 * rows older than `updated_at`. Compound, so it reads in one direction.
 */
const employeeOrderableColumns = {
  recent: [sql`(${emp.status} <> 'nonaktif')`, emp.updatedAt, emp.createdAt],
};

export const employeeSortableFields = Object.keys(employeeOrderableColumns);

export const employeeDefaultSort: DefaultSort = {
  sort: "recent",
  direction: "desc",
};

/**
 * `choiceWhere` drops values its check refuses; `readFilters` has already
 * refused them with a 400 (ids are uuids, the status in its enum).
 */
const checked = (): boolean => true;

/** Equal rows never swap places between pages. */
const employeeTieBreakers = [asc(emp.name), asc(emp.id)];

/**
 * The register's filters, as the screen declares them in
 * `@universe/contracts`: catalogue keys are ids, the status a closed set.
 */
export const employeeFilterableFields = DatatableToolkit.fieldsOf(
  EMPLOYEE_FILTER_SPEC,
  {
    simperCode: { kind: "id" },
    department: { kind: "id" },
    position: { kind: "id" },
    simperCategory: { kind: "id" },
    status: { enum: EMPLOYEE_STATUSES },
  }
);

export const employeeFilterExample: Record<
  keyof typeof EMPLOYEE_FILTER_SPEC,
  string
> = {
  name: "contains.budi",
  nik: "contains.1203",
  simperCode: "any.<simper code id>",
  simperExp: "within.30",
  department: "in.<department id>,<department id>",
  position: "notin.<position id>",
  simperCategory: "empty",
  status: "in.aktif,standby",
};

/** What the register's table shows, one slim row per person. */
const listColumns = {
  id: emp.id,
  nik: emp.nik,
  name: emp.name,
  departmentName: dpt.name,
  positionName: pos.name,
  simperTypeName: spt.name,
  simperNo: emp.simperNo,
  simperExp: emp.simperExp,
  status: emp.status,
  /* Standby because the system held them for induction today, not because an
     admin put them there — the screens colour the two apart. Read with the
     status so the two can never disagree on the row. */
  inductionHold: sql<boolean>`(${emp.status} = 'standby' and exists (
    select 1 from ${schema.inductionHolds}
    where ${schema.inductionHolds.employeeId} = ${emp.id}
      and ${schema.inductionHolds.releasedAt} is null
  ))`,
  photoFileName: emp.photoFileName,
};

/**
 * The joins the search reaches through: company, position and department,
 * inner joins on not-null keys, so they never drop a person. The page and its
 * count share it, so the total cannot describe a different set than the rows.
 */
function registerSource<T extends PgSelect>(query: T) {
  return query
    .innerJoin(cmp, eq(cmp.id, emp.companyId))
    .innerJoin(pos, eq(pos.id, emp.positionId))
    .innerJoin(dpt, eq(dpt.id, emp.departmentId));
}

/**
 * The SIMPER code set filter as existence checks on the person's codes, so a
 * page never multiplies rows and the count stays a count of people. `all`
 * counts the distinct listed codes held (the key is unique per person and code).
 */
function simperCodeWhere(filter: Filter | undefined): SQL | undefined {
  if (filter?.type !== "set") return undefined;
  const held = (...extra: (SQL | undefined)[]) =>
    db
      .select({ one: sql`1` })
      .from(skills)
      .where(and(eq(skills.employeeId, emp.id), ...extra));
  if (filter.operator === "empty") return notExists(held());
  const listed = inArray(skills.simperCodeId, filter.values);
  switch (filter.operator) {
    case "any":
      return exists(held(listed));
    case "none":
      return notExists(held(listed));
    case "all":
      return sql`(select count(*) from ${skills} where ${skills.employeeId} = ${emp.id} and ${listed}) = ${filter.values.length}`;
  }
}

/**
 * The register as the public integration API reads it, field by field: what
 * is not listed here never leaves (the mess, phone, emergency contact,
 * medical notes, blood type, the SIMPER card's number).
 */
const registerColumns = {
  id: emp.id,
  nik: emp.nik,
  name: emp.name,
  company: cmp.name,
  department: dpt.name,
  position: pos.name,
  status: emp.status,
  joinDate: emp.joinDate,
  photoFileName: emp.photoFileName,
};

/** A register read's row with the codes of its person, the id left behind. */
function toRegisterEntry(
  { id, ...row }: Omit<EmployeeRegisterEntry, "skills"> & { id: string },
  codes: Map<string, string[]>
): EmployeeRegisterEntry {
  return { ...row, skills: codes.get(id) ?? [] };
}

/** The names of the codes each person on a page holds, in one query. */
async function simperCodesOf(ids: string[]): Promise<Map<string, string[]>> {
  const byEmployee = new Map<string, string[]>();
  if (!ids.length) return byEmployee;
  const rows = await db
    .select({ employeeId: skills.employeeId, name: schema.simperCodes.name })
    .from(skills)
    .innerJoin(
      schema.simperCodes,
      eq(schema.simperCodes.id, skills.simperCodeId)
    )
    .where(inArray(skills.employeeId, ids))
    .orderBy(asc(schema.simperCodes.name));
  for (const row of rows)
    byEmployee.set(row.employeeId, [
      ...(byEmployee.get(row.employeeId) ?? []),
      row.name,
    ]);
  return byEmployee;
}

export const EmployeeRepository = () => {
  /**
   * Departemen belongs to the employee record, never to the account — a transfer
   * between departments must not have to be written in two places. That makes the
   * NIK the only link, and its absence a closed door rather than an open one.
   *
   * Named for what it returns: the department's **id** (design D9). Departemen
   * has been a uuid since the master-data change, and returning the name here
   * would compile, run, raise nothing, and match no row ever — a bug whose
   * symptom is identical to this function not being implemented at all.
   *
   * The operational consequence, which belongs in the release notes rather than
   * only here: an `admin` account whose NIK is not in the employee register is
   * still blind. Provisioning order is employees first, accounts second.
   *
   * A method of its own because a scoped *write* needs the same answer as a scoped read: a
   * roster upload's department is resolved from the caller's own record rather
   * than read from the request body (roster D6), and resolving it a second way
   * would be a second thing to keep true.
   */
  async function departmentIdOfNik(nik: string): Promise<string | null> {
    const [row] = await db
      .select({ departmentId: schema.employees.departmentId })
      .from(schema.employees)
      .where(eq(schema.employees.nik, nik))
      .limit(1);
    return row?.departmentId ?? null;
  }

  /**
   * Build the predicate for a caller against one table.
   *
   * Fails closed throughout: a scope with no meaningful column on the target
   * table yields an empty set rather than the full collection, so a future role
   * that reaches a table nobody anticipated leaks nothing. Devices never reach
   * scoped collections at all.
   */
  async function scopeWhere(
    principal: SessionPrincipal,
    columns: ScopeColumns
  ): Promise<SQL> {
    if (principal.kind === "device") return NOTHING;

    switch (principal.scope) {
      case "all":
        return EVERYTHING;

      case "self": {
        // No NIK, or no per-account dimension on this table (units, fleets):
        // empty, not unfiltered.
        if (!principal.nik || !columns.self) return NOTHING;
        return eq(columns.self, principal.nik);
      }

      case "dept": {
        if (!principal.nik || !columns.dept) return NOTHING;
        const departemenId = await departmentIdOfNik(principal.nik);
        // A NIK that matches no employee still yields an empty set rather than
        // everything. That fail-closed posture is unchanged by the employee table
        // landing; what changed is only that some NIKs now resolve.
        if (departemenId === null) return NOTHING;
        return eq(columns.dept, departemenId);
      }
    }
  }

  /**
   * Scope for a table that names a person only by NIK.
   *
   * FTW and finger readings carry the NIK their source spelled and nothing of
   * the register's: their `department` is savera's own text, not a department
   * id. So the question is put to the register instead — this NIK belongs to
   * somebody the caller may see — with the same `scopeWhere` every other read
   * uses. A NIK the register does not hold is outside every scope but `all`,
   * which is the fail-closed answer (security review, 2026-10-17: the FTW and
   * attendance lists answered every caller for everyone).
   */
  async function nikInScope(
    principal: SessionPrincipal,
    nik: AnyPgColumn
  ): Promise<SQL> {
    if (principal.kind === "user" && principal.scope === "all")
      return EVERYTHING;
    const allowed = await scopeWhere(principal, {
      dept: schema.employees.departmentId,
      self: schema.employees.nik,
    });
    return inArray(
      nik,
      db
        .select({ nik: schema.employees.nik })
        .from(schema.employees)
        .where(allowed)
    );
  }

  /**
   * A page of the register for `principal`: their scope, the search over the
   * person's own columns and the catalogue names the table shows, and the
   * filters, on the page and on its count alike. An unknown filter key or an
   * unreadable value is a `BadRequestError`, as is an unknown sort.
   */
  async function findAll(
    queryParam: DatatableType,
    principal: SessionPrincipal
  ): Promise<PaginationResponse<EmployeeList>> {
    const filters = DatatableToolkit.readFilters(
      queryParam.filter,
      employeeFilterableFields
    );
    const orderBy = DatatableToolkit.parseSort(
      employeeOrderableColumns,
      queryParam,
      employeeDefaultSort,
      employeeTieBreakers
    );
    const { page, limit, offset } = DatatableToolkit.paging(queryParam);
    const today = localDate(new Date());
    const pattern: string | undefined = queryParam.search
      ? literalPattern(queryParam.search)
      : undefined;
    const where = and(
      await scopeWhere(principal, { dept: emp.departmentId, self: emp.nik }),
      textWhere(emp.name, filters.name),
      textWhere(emp.nik, filters.nik),
      dateWhere(emp.simperExp, filters.simperExp, today),
      simperCodeWhere(filters.simperCode),
      choiceWhere(emp.departmentId, filters.department, checked),
      choiceWhere(emp.positionId, filters.position, checked),
      choiceWhere(emp.simperTypeId, filters.simperCategory, checked, true),
      choiceWhere(emp.status, filters.status, checked),
      pattern
        ? or(
            ilike(emp.nik, pattern),
            ilike(emp.name, pattern),
            ilike(emp.email, pattern),
            ilike(cmp.name, pattern),
            ilike(pos.name, pattern),
            ilike(dpt.name, pattern)
          )
        : undefined
    );

    const [rows, [totals]] = await Promise.all([
      registerSource(db.select(listColumns).from(emp).$dynamic())
        .leftJoin(spt, eq(spt.id, emp.simperTypeId))
        .where(where)
        .orderBy(...orderBy)
        .limit(limit)
        .offset(offset),
      registerSource(db.select({ total: count() }).from(emp).$dynamic()).where(
        where
      ),
    ]);
    const codes = await simperCodesOf(rows.map((row) => row.id));
    return {
      data: rows.map((row) => ({
        ...row,
        simperCodes: codes.get(row.id) ?? [],
      })),
      meta: { page, limit, totalCount: totals?.total ?? 0 },
    };
  }

  /**
   * A page of the register for the public integration API, by NIK, with the
   * total of the whole set it is cut from. `status` narrows it and `q` matches
   * the NIK or the name, partially; both apply to the page and its count. The
   * SIMPER codes of the whole page are read in one query.
   */
  async function findRegisterPage(request: {
    page: number;
    limit: number;
    status?: EmployeeStatus;
    q?: string;
  }): Promise<{ rows: EmployeeRegisterEntry[]; total: number }> {
    const needle = request.q?.trim();
    const pattern: string | undefined = needle
      ? literalPattern(needle)
      : undefined;
    const where = and(
      request.status ? eq(emp.status, request.status) : undefined,
      pattern
        ? or(ilike(emp.nik, pattern), ilike(emp.name, pattern))
        : undefined
    );
    const [rows, total] = await Promise.all([
      registerSource(db.select(registerColumns).from(emp).$dynamic())
        .where(where)
        .orderBy(asc(emp.nik))
        .limit(request.limit)
        .offset((request.page - 1) * request.limit),
      db.$count(emp, where),
    ]);
    const codes = await simperCodesOf(rows.map((row) => row.id));
    return { rows: rows.map((row) => toRegisterEntry(row, codes)), total };
  }

  /** One person by NIK, as the public integration API reads them; `null` when none. */
  async function findRegisterByNik(
    nik: string
  ): Promise<EmployeeRegisterEntry | null> {
    const [row] = await registerSource(
      db.select(registerColumns).from(emp).$dynamic()
    )
      .where(eq(emp.nik, nik))
      .limit(1);
    if (!row) return null;
    return toRegisterEntry(row, await simperCodesOf([row.id]));
  }

  /**
   * The stored file name of a person's photo; `null` when they have none and
   * when no one holds the NIK.
   */
  async function findPhotoFileName(nik: string): Promise<string | null> {
    const [row] = await db
      .select({ photoFileName: emp.photoFileName })
      .from(emp)
      .where(eq(emp.nik, nik))
      .limit(1);
    return row?.photoFileName ?? null;
  }

  return {
    departmentIdOfNik,
    findAll,
    findPhotoFileName,
    findRegisterByNik,
    findRegisterPage,
    nikInScope,
    scopeWhere,
  };
};
