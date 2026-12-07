/**
 * Writing a person's notices and pushing them (docs/prd.md, Mobile app →
 * Notifications on the phone; design D14).
 *
 * The one way every kind after the seats is written:
 *
 * - **After the work, never inside it.** Callers announce once their
 *   transaction has committed, and `announce` never throws: a notice is about
 *   work that already happened, and failing to tell a phone must not be able
 *   to undo it or turn its response into an error.
 * - **Once.** Each notice carries a `dedupe_key` for its person and event; a
 *   second announcement of the same thing writes nothing.
 * - **Only for somebody who can read it**: an employee with an active
 *   account. The rows of anybody else are dropped here, so no caller has to
 *   remember.
 * - **The list is the record, the push a nudge.** Rows are written whether
 *   or not a push service is configured; `deliverDue` pushes what is due.
 */

import { and, eq, inArray } from "drizzle-orm";
import type {
  PersonNotificationKind,
  PersonNotificationParams,
  ShiftKind,
} from "@universe/contracts";

import { db, schema } from "../db/index";
import { deliverDue, type PushSender } from "../person-notify";
import { pushSender } from "../push/fcm";

export type Notice = {
  [K in PersonNotificationKind]: {
    employeeId: string;
    kind: K;
    /** The muster's date, or for a notice of no shift the day it was written. */
    date: string;
    shift: ShiftKind | null;
    params: PersonNotificationParams[K];
    dedupeKey: string;
    availableAt: Date;
  };
}[PersonNotificationKind];

export type Announced = {
  written: number;
  /** The push that followed, for a caller (a test) that wants to wait for it. */
  delivery: Promise<{ sent: number }>;
};

/** Rows per insert: well inside Postgres's parameter limit. */
const INSERT_CHUNK = 1000;

const nothing: Announced = {
  written: 0,
  delivery: Promise.resolve({ sent: 0 }),
};

/** The employees among these with an active account. */
async function reachable(employeeIds: string[]): Promise<Set<string>> {
  const rows = await db
    .select({ id: schema.employees.id })
    .from(schema.employees)
    .innerJoin(schema.users, eq(schema.users.nik, schema.employees.nik))
    .where(
      and(
        inArray(schema.employees.id, employeeIds),
        eq(schema.users.active, true)
      )
    );
  return new Set(rows.map((r) => r.id));
}

/**
 * Write the notices and push whatever of them is due. `sender` defaults to
 * the installation's; pass `null` for none.
 */
export async function announce(
  notices: Notice[],
  options: { now?: Date; sender?: PushSender } = {}
): Promise<Announced> {
  if (!notices.length) return nothing;
  const now = options.now ?? new Date();
  try {
    const readers = await reachable([
      ...new Set(notices.map((n) => n.employeeId)),
    ]);
    const rows = notices.filter((n) => readers.has(n.employeeId));
    let written = 0;
    for (let i = 0; i < rows.length; i += INSERT_CHUNK) {
      const inserted = await db
        .insert(schema.personNotifications)
        .values(rows.slice(i, i + INSERT_CHUNK))
        .onConflictDoNothing({ target: schema.personNotifications.dedupeKey })
        .returning({ id: schema.personNotifications.id });
      written += inserted.length;
    }
    if (!written) return nothing;
    const sender =
      options.sender === undefined ? await pushSender() : options.sender;
    return { written, delivery: deliverDue(now, sender) };
  } catch (error) {
    console.error(
      `[notices] writing ${notices.length} ${notices[0]!.kind} notice(s) failed`,
      error
    );
    return nothing;
  }
}

/**
 * For a caller whose work is done: run a notice's announcement and never
 * let it throw. `announce` swallows its own errors; this also catches the
 * recipients query a caller runs before it.
 */
export async function safely(
  what: string,
  run: () => Promise<unknown>
): Promise<void> {
  try {
    await run();
  } catch (error) {
    console.error(`[notices] ${what} failed`, error);
  }
}
