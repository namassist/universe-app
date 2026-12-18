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

import { eq, inArray, sql, type SQL } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import type { SessionPrincipal } from "@universe/contracts";

import { db, schema } from "../../db/index";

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

  return { departmentIdOfNik, nikInScope, scopeWhere };
};
