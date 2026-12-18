/**
 * Roster: the shift kinds, the monthly roster, its corrections and
 * revisions, and the holds written for a first day back.
 */
import { sql } from "drizzle-orm";
import {
  date,
  index,
  pgEnum,
  pgTable,
  text,
  time,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import {
  ROSTER_CODES,
  ROSTER_DOCUMENT_SOURCES,
  ROSTER_DOCUMENT_STATUSES,
  ROSTER_REVISION_STATUSES,
  SHIFT_KINDS,
} from "@universe/contracts";

import { users } from "./access";
import { departments } from "./catalogues";
import { employees } from "./people";

/**
 * Day or night. The roster decides who works which; the timeline, the board,
 * the slips, the points and the phone's notices all name one, so it sits
 * here and they import it.
 */
export const shiftKind = pgEnum("shift_kind", SHIFT_KINDS);

export const rosterCode = pgEnum("roster_code", ROSTER_CODES);
export const rosterDocumentStatus = pgEnum(
  "roster_document_status",
  ROSTER_DOCUMENT_STATUSES
);
export const rosterDocumentSource = pgEnum(
  "roster_document_source",
  ROSTER_DOCUMENT_SOURCES
);
export const rosterRevisionStatus = pgEnum(
  "roster_revision_status",
  ROSTER_REVISION_STATUSES
);

/**
 * One monthly upload for one department (design D4).
 *
 * `month` is a date pinned to the first of the month rather than a `YYYY-MM`
 * string: it is compared against `roster_days.date` on every revision, and a
 * comparison between a date and a text month is a comparison that works until
 * someone writes `2026-7`.
 *
 * `uploaded_by` is `restrict` like every other reference in this schema — an
 * account that uploaded a roster is part of the document's provenance, and
 * provenance that can be deleted is provenance that cannot be trusted. It is
 * nullable because `source` admits documents no account produced: the roster
 * ingest mirrors unggul_att, and there is no person behind those rows to name.
 */
export const rosterDocuments = pgTable(
  "roster_documents",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    departmentId: uuid("department_id")
      .notNull()
      .references(() => departments.id, { onDelete: "restrict" }),
    /** Always the first day of the month the document covers. */
    month: date("month").notNull(),
    fileName: text("file_name").notNull(),
    /**
     * Who uploaded it — null for a mirrored document, which nobody did.
     *
     * Nullable rather than pointing every ingested document at a service
     * account: "uploaded by the system" is a sentence with no provenance in
     * it, and a null beside `source = 'unggul'` says the honest thing, which
     * is that this document's provenance is the source, not a person.
     */
    uploadedBy: uuid("uploaded_by").references(() => users.id, {
      onDelete: "restrict",
    }),
    status: rosterDocumentStatus("status").notNull().default("aktif"),
    /** Mirrored from unggul_att, or imported from a spreadsheet. */
    source: rosterDocumentSource("source").notNull().default("upload"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    /**
     * One department, one month, one document in force (design D5).
     *
     * Partial rather than total, because the archived documents of the same
     * month are exactly what re-uploading produces — the rule is about which
     * one is *active*, and stating it any other way would forbid the history.
     */
    uniqueIndex("roster_documents_active_month_idx")
      .on(table.departmentId, table.month)
      .where(sql`${table.status} = 'aktif'`),
    index("roster_documents_department_id_idx").on(table.departmentId),
  ]
);

/**
 * One code, for one person, on one day — owned by the document that carried it.
 *
 * Ownership rather than a flat `(employee_id, date)` table (design D4): the
 * detail screen renders an *archived* document's grid, and on a flat table a
 * re-upload would move those rows to the new document and leave the old one
 * rendering as empty — indistinguishable from a broken screen.
 *
 * No unit column, no spare flag, and no knowledge that PLAN exists (D3). A
 * spare is rostered `D` or `N` like anyone else; being a spare is a property of
 * holding no unit, and that is resolved a layer up.
 *
 * `restrict` to the employee is what makes a roster day a trace that refuses
 * the employee's deletion (D14) — enforced by the database, not promised by a
 * route.
 */
export const rosterDays = pgTable(
  "roster_days",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    documentId: uuid("document_id")
      .notNull()
      .references(() => rosterDocuments.id, { onDelete: "cascade" }),
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => employees.id, { onDelete: "restrict" }),
    date: date("date").notNull(),
    code: rosterCode("code").notNull(),
  },
  (table) => [
    uniqueIndex("roster_days_document_employee_date_idx").on(
      table.documentId,
      table.employeeId,
      table.date
    ),
    /** The morning question: who is `D` (or `N`) on this date (design D15). */
    index("roster_days_date_code_idx").on(table.date, table.code),
    /** Revisions and one person's history. */
    index("roster_days_employee_date_idx").on(table.employeeId, table.date),
  ]
);

/**
 * One person's day, set by hand above what unggul_att says (owner, 2026-10-05).
 *
 * unggul_att owns the roster, but it is revised in the office during the day:
 * an operator rostered `N` who is called in for the morning shows `N` in the
 * 03:00 pull and `D` only by noon, after he has already worked. A correction
 * is how an admin says so before the muster, and it takes effect at once —
 * there is no approval step at that hour.
 *
 * Kept as its own row rather than as an edit to `roster_days`, because the
 * mirror reconciles: it would put `N` back on its next pull. The correction is
 * written into the day in force *and* laid over every pull that covers its
 * date (`modules/roster/sync.ts`), so every reader of `roster_days` — the board, the
 * slip, the walls — sees it without knowing it exists.
 *
 * `from_code` is what was in force when the correction was made, null where
 * the source held no cell; withdrawing the correction puts it back. A
 * withdrawn row stays as the record of who changed what, and at most one row
 * per person-day is live.
 */
export const rosterCorrections = pgTable(
  "roster_corrections",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => employees.id, { onDelete: "restrict" }),
    date: date("date").notNull(),
    fromCode: rosterCode("from_code"),
    toCode: rosterCode("to_code").notNull(),
    reason: text("reason").notNull(),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    revokedBy: uuid("revoked_by").references(() => users.id, {
      onDelete: "restrict",
    }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
  },
  (table) => [
    uniqueIndex("roster_corrections_live_idx")
      .on(table.employeeId, table.date)
      .where(sql`${table.revokedAt} is null`),
    /** The mirror reads the live ones by date window on every pull. */
    index("roster_corrections_date_idx").on(table.date),
  ]
);

/**
 * The system's own `aktif → standby` writes for a first day back from leave
 * (owner, 2026-10-02), so the next day's run can undo exactly those.
 *
 * A ledger rather than a second status value: allocation, tickets and the
 * screens already treat `standby` as "not on a unit today", and they keep
 * reading the one column they read. What `employees.status` cannot say is
 * *who* set it — without this, releasing a hold would also reactivate somebody
 * an admin put on light duty by hand.
 *
 * `unique(employee_id, date)` because a hold is a fact about one day; a
 * released row stays, which is also what stops a re-run that same day from
 * overruling an admin who reactivated the person. `cascade` to the employee:
 * the row means nothing once they are gone.
 */
export const inductionHolds = pgTable(
  "induction_holds",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => employees.id, { onDelete: "cascade" }),
    /** The first day back — the day the hold is for. */
    date: date("date").notNull(),
    appliedAt: timestamp("applied_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    /** Null while the hold stands. */
    releasedAt: timestamp("released_at", { withTimezone: true }),
  },
  (table) => [
    uniqueIndex("induction_holds_employee_date_idx").on(
      table.employeeId,
      table.date
    ),
  ]
);

/**
 * A submission: one operator, one moment, N entries (design D10).
 *
 * `code` is the readable identifier (`REV-0001`) the screens show, generated
 * server-side and unique. It belongs to a document, so archiving the document
 * freezes the submission with it (D12) — there is no revision floating free of
 * the roster it revises.
 */
export const rosterRevisions = pgTable(
  "roster_revisions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    code: text("code").notNull().unique(),
    documentId: uuid("document_id")
      .notNull()
      .references(() => rosterDocuments.id, { onDelete: "cascade" }),
    submittedBy: uuid("submitted_by")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    submittedAt: timestamp("submitted_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [index("roster_revisions_document_id_idx").on(table.documentId)]
);

/**
 * One requested change, decided on its own (design D10).
 *
 * `from_code` is stored rather than resolved at decision time: an entry that
 * waited two days would otherwise approve a change away from a code that was
 * never the one submitted, and the history would read as a lie. When it no
 * longer matches what is in force, that is a conflict to report — not a value
 * to overwrite.
 *
 * `start_time`/`end_time` live here and nowhere else. The revision form offers
 * them as an optional pair; an ordinary roster day has no hours, and two
 * always-null columns on a table that grows by 62,000 rows a month is not a
 * trade worth making.
 */
export const rosterRevisionItems = pgTable(
  "roster_revision_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    revisionId: uuid("revision_id")
      .notNull()
      .references(() => rosterRevisions.id, { onDelete: "cascade" }),
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => employees.id, { onDelete: "restrict" }),
    date: date("date").notNull(),
    fromCode: rosterCode("from_code").notNull(),
    toCode: rosterCode("to_code").notNull(),
    startTime: time("start_time"),
    endTime: time("end_time"),
    reason: text("reason").notNull(),
    status: rosterRevisionStatus("status").notNull().default("pending"),
    decidedBy: uuid("decided_by").references(() => users.id, {
      onDelete: "restrict",
    }),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    decisionNote: text("decision_note").notNull().default(""),
  },
  (table) => [
    index("roster_revision_items_revision_id_idx").on(table.revisionId),
    /** The approval queue reads by status. */
    index("roster_revision_items_status_idx").on(table.status),
    /** The import's "which approved revisions would this file revert" pass (D9). */
    index("roster_revision_items_employee_date_idx").on(
      table.employeeId,
      table.date
    ),
  ]
);

export type RosterDocumentRow = typeof rosterDocuments.$inferSelect;
export type RosterDayRow = typeof rosterDays.$inferSelect;
export type RosterRevisionRow = typeof rosterRevisions.$inferSelect;
export type RosterRevisionItemRow = typeof rosterRevisionItems.$inferSelect;
