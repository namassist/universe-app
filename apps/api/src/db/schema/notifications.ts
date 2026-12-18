/**
 * Notifications: the site-wide notices the web shows, and each
 * person's own notices delivered to their phone.
 */
import { sql } from "drizzle-orm";
import {
  date,
  index,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import {
  NOTIFICATION_KINDS,
  NOTIFICATION_TONES,
  PERSON_NOTIFICATION_KINDS,
  PUSH_PLATFORMS,
} from "@universe/contracts";

import { users } from "./access";
import { employees } from "./people";
import { shiftKind } from "./roster";

export const notificationKind = pgEnum("notification_kind", NOTIFICATION_KINDS);
export const notificationTone = pgEnum("notification_tone", NOTIFICATION_TONES);
export const personNotificationKind = pgEnum(
  "person_notification_kind",
  PERSON_NOTIFICATION_KINDS
);

export const pushPlatform = pgEnum("push_platform", PUSH_PLATFORMS);

/**
 * What the application has told the people who run it.
 *
 * Site-wide facts, not per-person messages: a board that failed to generate is
 * one event whoever can see it should see, so the row is written once and read
 * by everyone with access. Being *read* is the only part that belongs to a
 * person, and that lives next door in `notification_reads`.
 *
 * `params` is the kind's own facts and nothing else — a shift, a date, some
 * counts, a failure reason from a closed list. No error text, ever: a driver's
 * message routinely carries a connection string, and this table persists and
 * is read again later. The detail stays in the server log, where reading it
 * already requires access to the server.
 *
 * Nothing here is a queue. There is no delivery, no retry and no per-recipient
 * state, because the only reader is a page somebody opens. If notifications
 * ever have to *reach* somebody who is not looking, that is a different table.
 */
export const notifications = pgTable(
  "notifications",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    kind: notificationKind("kind").notNull(),
    tone: notificationTone("tone").notNull(),
    params: jsonb("params").notNull().default({}),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [index("notifications_created_at_idx").on(table.createdAt)]
);

/**
 * Which of them a given person has already seen.
 *
 * A row's presence is the whole meaning — there is no `read: false` to store,
 * because not having looked at something is the absence of an event rather
 * than an event. Cascades from both sides: a notification swept out by
 * retention takes its read marks with it, and so does a deleted account.
 */
export const notificationReads = pgTable(
  "notification_reads",
  {
    notificationId: uuid("notification_id")
      .notNull()
      .references(() => notifications.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    readAt: timestamp("read_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.notificationId, table.userId] }),
    index("notification_reads_user_id_idx").on(table.userId),
  ]
);

/**
 * A person's own notices (docs/prd.md, Mobile app → Notifications on the
 * phone): their seat, their PLAN, their roster and SIMPER, the muster's
 * gates, and for the Pengawas Lapangan the board itself.
 *
 * Not the shared table above. That one is one row per event read by whoever
 * runs the muster; this one is one row per person per event, delivered to
 * their phone, and so carries what the shared one deliberately does not:
 * delivery state.
 *
 * `available_at` is when the row may be seen and pushed. A holder's seat is
 * available when the board is built; a spare's, and a hand placement made
 * before it, at `finger-second`, because the app must never name a unit
 * before the slip does. Rows are written at the event and simply wait.
 *
 * `dedupe_key` is person and event (for a seat: person, shift and seat), so
 * the same thing is never announced twice however often the hooks run.
 * `shift` is null for a notice that belongs to no one shift: a PLAN change,
 * a SIMPER running out, a roster corrected over several days; `date` is then
 * the day it was written. Facts in `params`, never a sentence,
 * like the shared table: the push text is composed at send time, the app's
 * list from the kind.
 */
export const personNotifications = pgTable(
  "person_notifications",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => employees.id, { onDelete: "cascade" }),
    kind: personNotificationKind("kind").notNull(),
    date: date("date").notNull(),
    shift: shiftKind("shift"),
    params: jsonb("params").notNull().default({}),
    dedupeKey: text("dedupe_key").notNull().unique(),
    availableAt: timestamp("available_at", { withTimezone: true }).notNull(),
    /** When a push was attempted, whether or not a phone was there to take it. */
    pushedAt: timestamp("pushed_at", { withTimezone: true }),
    readAt: timestamp("read_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("person_notifications_employee_idx").on(
      table.employeeId,
      table.availableAt
    ),
    index("person_notifications_unpushed_idx")
      .on(table.availableAt)
      .where(sql`${table.pushedAt} is null`),
  ]
);

/**
 * A phone that has asked for pushes, by its FCM/APNs token.
 *
 * Tied to the session that registered it, so logging out takes the phone off
 * the list: a device handed to the next shift's operator must not keep
 * receiving the last one's seat. A token is unique across accounts: the same
 * phone signing in as somebody else moves to them.
 */
export const pushDevices = pgTable(
  "push_devices",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    token: text("token").notNull().unique(),
    platform: pushPlatform("platform").notNull(),
    /** Hashed, as the token itself is a credential for pushing to this phone. */
    sessionHash: text("session_hash").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("push_devices_user_idx").on(table.userId),
    index("push_devices_session_idx").on(table.sessionHash),
  ]
);
