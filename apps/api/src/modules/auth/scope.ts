/**
 * Scope, for the controllers that still build it themselves. The logic is
 * `EmployeeRepository`'s; this only hands the call on, because a controller may
 * not import a repository. Each caller leaves with its module (#247), and this
 * file with the last of them. New code passes `principal` to its service, and
 * the repository applies scope (`.claude/rules/rbac.md`).
 */

import type { SQL } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import type { SessionPrincipal } from "@universe/contracts";

import { EmployeeRepository, type ScopeColumns } from "@repositories";

export const scopeWhere = (
  principal: SessionPrincipal,
  columns: ScopeColumns
): Promise<SQL> => EmployeeRepository().scopeWhere(principal, columns);

export const nikInScope = (
  principal: SessionPrincipal,
  nik: AnyPgColumn
): Promise<SQL> => EmployeeRepository().nikInScope(principal, nik);

export const departmentIdOfNik = (nik: string): Promise<string | null> =>
  EmployeeRepository().departmentIdOfNik(nik);
