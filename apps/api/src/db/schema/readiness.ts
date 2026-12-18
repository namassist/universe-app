/**
 * Readiness snapshots: what the outside sources said about a person's
 * day, the raw taps the fingerprint machines recorded, and every request
 * this application made to them.
 */
import {
  boolean,
  date,
  index,
  integer,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

/**
 * Local snapshots of the two external readiness sources, written by the
 * `ftw-ingest` / `finger-ingest` timeline stages and the manual sync routes.
 *
 * Deliberately denormalized text, and deliberately no foreign key to
 * `employees`: these rows mirror what savera / the fingerprint machines said,
 * including people this system has no employee record for. Dropping or
 * re-keying them would make the snapshot lie about its source. Matching to a
 * local operator happens where it is needed, by normalized NIK.
 *
 * One row per person per day (`nik`, `date` unique), upserted idempotently —
 * a re-pull inside an ingest window or a manual sync amends the row, never
 * duplicates it. History accumulates here so historical questions are
 * answered locally instead of by re-querying the sources.
 */
export const ftwReadings = pgTable(
  "ftw_readings",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** Normalized (digits only, no leading zeros) — the join key to us. */
    nik: text("nik").notNull(),
    date: date("date").notNull(),
    name: text("name").notNull(),
    company: text("company"),
    department: text("department"),
    position: text("position"),
    mess: text("mess"),
    shift: text("shift"),
    /** `summaries.sleep` — the minutes savera's rules actually ran against. */
    sleepMinutes: integer("sleep_minutes").notNull().default(0),
    /** savera's verdicts as text: their rules are operator-configurable, so an
     *  enum here would break on their next edit, not ours. */
    sleepCategory: text("sleep_category"),
    /**
     * savera's own category, as its insight row read at this pull.
     *
     * `sleep_category` above is worked out here from savera's rules
     * (`modules/readiness/ftw-rules.ts`), because savera's row can lag its own rules by an hour.
     * This keeps savera's word beside ours so a disagreement stays visible
     * rather than being overwritten — and it is what `sleep_category` falls
     * back to on a pass where the rules could not be read.
     */
    saveraCategory: text("savera_category"),
    ftwDecision: text("ftw_decision"),
    /** When the operator uploaded, source-local time. String mode: the value
     *  passes through verbatim — a timezone conversion here would shift the
     *  morning's facts by the difference between server and site clocks. */
    sentAt: timestamp("sent_at", { mode: "string" }),
    syncedAt: timestamp("synced_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("ftw_readings_nik_date_idx").on(table.nik, table.date),
    index("ftw_readings_date_idx").on(table.date),
  ]
);

/**
 * First IN and first OUT tap per person per day, raw as the machines recorded
 * them — including a night-shift worker whose first tap of the day is an OUT,
 * and the occasional wrong button. Which taps *mean* presence for a shift is
 * roster-aware interpretation and belongs to the consumer (the Actual tab),
 * not to the snapshot.
 */
export const fingerReadings = pgTable(
  "finger_readings",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** Normalized (digits only, no leading zeros) — the join key to us. */
    nik: text("nik").notNull(),
    date: date("date").notNull(),
    /**
     * Source-local tap times, string mode — see `ftwReadings.sentAt`.
     *
     * The IN tap is split at noon and stored as two columns, because one day
     * holds two shift-starts and a single "first IN" cannot serve both. A
     * night worker who presses IN as well as OUT on their way home at 06:20
     * would otherwise have that morning tap stand as their arrival, and the
     * 17:25 board would pass them for a shift they had not turned up to.
     *
     * `firstInAt` is the first IN **before 12:00**, `firstInPmAt` the first
     * IN **at or after** it. Which one is the arrival is a question only the
     * roster can answer — resolve it with `shiftIn()`, never by reaching for
     * whichever is non-null.
     */
    firstInAt: timestamp("first_in_at", { mode: "string" }),
    firstInIp: text("first_in_ip"),
    firstInPmAt: timestamp("first_in_pm_at", { mode: "string" }),
    firstInPmIp: text("first_in_pm_ip"),
    /** Not split: a shift's OUT is unambiguous, and nothing judges it. */
    firstOutAt: timestamp("first_out_at", { mode: "string" }),
    firstOutIp: text("first_out_ip"),
    syncedAt: timestamp("synced_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("finger_readings_nik_date_idx").on(table.nik, table.date),
    index("finger_readings_date_idx").on(table.date),
  ]
);

/**
 * Every request this application made to a fingerprint machine.
 *
 * The machines are shared, and their logs are other services' record of the
 * site's attendance. If data goes missing we will be asked about it, and being
 * the newest thing on the network is not a defence. This table is.
 *
 * It answers one question — *what did you do to this machine at 11:42* — with
 * a list rather than an assurance. The list is written by the client itself,
 * so a request cannot be made without appearing here.
 *
 * Deliberately not a foreign key to `fingerprint_machines`: a machine removed
 * from the registry must not take the record of what we did to it with it.
 * The address is the fact worth keeping.
 */
export const deviceRequests = pgTable(
  "device_requests",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ip: text("ip").notNull(),
    /** The command sent. Only ever one that reads — see `modules/external-sources/fingerprint.ts`. */
    command: text("command").notNull(),
    ok: boolean("ok").notNull(),
    /** Short and safe to show: a count and a duration, or why it failed. */
    note: text("note"),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("device_requests_at_idx").on(table.at)]
);

export const tapDirection = pgEnum("tap_direction", ["in", "out"]);

/**
 * Taps as the machines recorded them, before anything is decided about them.
 *
 * Until now the raw log lived in Nakula and we kept only the reduction — first
 * IN, first OUT, one row a person a day. That made two things impossible: a
 * supervisor could not ask "did he tap at all, and where", and a reduction rule
 * that turned out wrong could not be re-run without re-reading somebody else's
 * database. Keeping the taps makes `finger_readings` a *derivation* rather than
 * the only copy.
 *
 * **Unique on (ip, nik, at), because every pull replays the whole log.** The
 * machines are never cleared and offer no way to ask for a range, so idempotence
 * is not an optimisation here — it is the only thing standing between one
 * morning and thirty copies of it.
 *
 * **Only NIKs in our register** (owner). The machines carry 2,930 enrolled
 * people against our 989, and the rest are not ours to store. A tap from
 * somebody registered afterwards is recovered by the manual sync, which re-reads
 * a log the machine still holds.
 *
 * Three days. The machines hold months and remain the archive; this is a window
 * for watching a muster, not a record of the site's attendance.
 */
export const deviceTaps = pgTable(
  "device_taps",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** Which machine, by the address it answers on. */
    ip: text("ip").notNull(),
    /** Normalized the same way every other source is — the join key to us. */
    nik: text("nik").notNull(),
    /**
     * Local wall-clock as the machine wrote it, string mode.
     *
     * The machine states no zone. Reading it into a moment would bind it to
     * whatever zone the process runs in, which is how the binary client
     * reported an 08:29:34 tap as `00:29:34Z`. Whether this text means the
     * site's morning is the roster's question.
     */
    at: timestamp("at", { mode: "string" }).notNull(),
    /** `Status` 0 on the wire; "IN" on the machine's own screen. */
    direction: tapDirection("direction").notNull(),
    /** How the person was verified; 1 is a fingerprint. */
    verified: integer("verified").notNull().default(0),
    pulledAt: timestamp("pulled_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("device_taps_unique").on(table.ip, table.nik, table.at),
    index("device_taps_at_idx").on(table.at),
    index("device_taps_nik_idx").on(table.nik),
  ]
);

/**
 * The same reading as `finger_readings`, worked out from our own taps.
 *
 * Deliberately a second table rather than the same one. Both sources are
 * running: Nakula still writes `finger_readings` and the board still reads it,
 * and will until a week of the two side by side has said whether they agree.
 * Sharing a table would have them overwrite each other, and would quietly make
 * the board depend on a source nobody had checked — which is the cutover, not
 * the preparation for it.
 *
 * Identical columns on purpose. Comparing two sources is then a join rather
 * than an argument about shape, and the cutover is a change to which table is
 * read rather than a migration of what is in it.
 *
 * **Derived, never authored.** Every row here can be thrown away and rebuilt
 * from `device_taps`. That is the point of keeping the taps at all: the
 * reduction — first IN before noon, first IN after it, first OUT — stops being
 * a decision made once inside a source adapter and becomes something that can
 * be re-run when the rule is refined or found wrong.
 */

/**
 * Taps as they arrive, while somebody is listening.
 *
 * The periodic pull answers "who tapped this morning" a minute and a half
 * later, which is right for a board and useless for a queue at a printer. A
 * live session answers in about a second, and this is what it wrote down.
 *
 * Kept for the same three days as `device_taps`, and for the same reason: the
 * machines hold months and remain the archive. Unique on the tap itself, so a
 * reconnect that replays an event writes nothing twice.
 *
 * `at` is the machine's own wall clock, stored as text exactly as `device_taps`
 * does — the device states no zone, and building a `Date` would bind the
 * reading to whatever zone this process happens to run in.
 */
export const deviceLiveEvents = pgTable(
  "device_live_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ip: text("ip").notNull(),
    nik: text("nik").notNull(),
    at: timestamp("at", { mode: "string" }).notNull(),
    /** When we received it — the gap against `at` is the latency we promise. */
    receivedAt: timestamp("received_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("device_live_events_ip_nik_at_idx").on(
      table.ip,
      table.nik,
      table.at
    ),
    index("device_live_events_at_idx").on(table.at),
  ]
);

export type FtwReadingRow = typeof ftwReadings.$inferSelect;
export type FingerReadingRow = typeof fingerReadings.$inferSelect;
