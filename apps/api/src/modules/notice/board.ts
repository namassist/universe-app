/**
 * The board built, or not, told to the Pengawas Lapangan (docs/prd.md,
 * Mobile app → Notifications on the phone; P1 `board-built`, P3
 * `board-failed`).
 *
 * Written beside the shared `allocation-generated` / `allocation-failed` row
 * the web bell shows, from the same facts. Who is told is decided by what an
 * account can do, not by a role's name, because roles are data an
 * administrator edits: an account holding, through its default role or an
 * extra one, a role that **views** `fleet-allocation` with scope `all` (owner,
 * 2026-12-04). A role that manages it (Superadmin, Manpower) does not count by
 * itself; a role scoped to one department does not either, the board being
 * the whole site's.
 */

import { and, eq, exists, or, sql } from "drizzle-orm";
import type {
  AllocationFailure,
  BoardBuiltParams,
  ShiftKind,
} from "@universe/contracts";

import { db, schema } from "../../db/index";
import type { PushSender } from "./person-notify";
import { announce, type Announced } from "./announce";

/** The menu whose grant makes somebody a watcher of the board. */
const BOARD_MENU = "fleet-allocation";

/** Employee ids of every active account that watches the board. */
export async function boardWatchers(): Promise<string[]> {
  const holdsRole = or(
    eq(schema.users.roleId, schema.roles.id),
    exists(
      db
        .select({ one: sql`1` })
        .from(schema.userRoles)
        .where(
          and(
            eq(schema.userRoles.userId, schema.users.id),
            eq(schema.userRoles.roleId, schema.roles.id)
          )
        )
    )
  );
  const watchingRole = db
    .select({ one: sql`1` })
    .from(schema.roles)
    .innerJoin(
      schema.rolePermissions,
      and(
        eq(schema.rolePermissions.roleId, schema.roles.id),
        eq(schema.rolePermissions.menuSlug, BOARD_MENU),
        eq(schema.rolePermissions.mode, "view")
      )
    )
    .where(and(eq(schema.roles.scope, "all"), holdsRole));

  const rows = await db
    .selectDistinct({ id: schema.employees.id })
    .from(schema.users)
    .innerJoin(schema.employees, eq(schema.employees.nik, schema.users.nik))
    .where(and(eq(schema.users.active, true), exists(watchingRole)));
  return rows.map((r) => r.id);
}

export async function announceBoardBuilt(
  date: string,
  shift: ShiftKind,
  facts: BoardBuiltParams,
  now = new Date(),
  sender?: PushSender
): Promise<Announced> {
  const watchers = await boardWatchers();
  return announce(
    watchers.map((employeeId) => ({
      employeeId,
      kind: "board-built" as const,
      date,
      shift,
      params: facts,
      dedupeKey: `${employeeId}|board-built|${date}|${shift}`,
      availableAt: now,
    })),
    { now, sender }
  );
}

/** `shift` is null when the stage itself named none (`no-shift`). */
export async function announceBoardFailed(
  date: string,
  shift: ShiftKind | null,
  reason: AllocationFailure,
  now = new Date(),
  sender?: PushSender
): Promise<Announced> {
  const watchers = await boardWatchers();
  return announce(
    watchers.map((employeeId) => ({
      employeeId,
      kind: "board-failed" as const,
      date,
      shift,
      params: { reason },
      dedupeKey: `${employeeId}|board-failed|${date}|${shift ?? "none"}`,
      availableAt: now,
    })),
    { now, sender }
  );
}
