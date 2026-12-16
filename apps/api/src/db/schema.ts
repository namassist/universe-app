import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  time,
  timestamp,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";
import {
  ACCESS_MODES,
  DEFAULT_SOUND_OFFSET,
  SOUND_OFFSET_MAX,
  SOUND_OFFSET_MIN,
  BLOOD_TYPES,
  CARD_LAYOUTS,
  DEVICE_KINDS,
  DISPLAY_LAYOUTS,
  DISPLAY_SUBJECTS,
  EMPLOYEE_STATUSES,
  MCU_RESULTS,
  NOTIFICATION_KINDS,
  NOTIFICATION_TONES,
  PERSON_NOTIFICATION_KINDS,
  PHOTO_SUBMISSION_STATUSES,
  PUSH_PLATFORMS,
  PLAN_HISTORY_ACTIONS,
  PLAN_HISTORY_SOURCES,
  POINT_OUTCOMES,
  ROSTER_CODES,
  ROSTER_DOCUMENT_SOURCES,
  ROSTER_DOCUMENT_STATUSES,
  ROSTER_REVISION_STATUSES,
  SCOPES,
  RUNTEXT_KINDS,
  SHIFT_KINDS,
  SLIDE_GRIDS,
  TIMELINE_ACTIONS,
  UNIT_KINDS,
  UNIT_STATUSES,
} from "@universe/contracts";

// Enum values come from contracts so db, API schema, and client cannot drift.
export const scope = pgEnum("scope", SCOPES);
export const accessMode = pgEnum("access_mode", ACCESS_MODES);
export const deviceKind = pgEnum("device_kind", DEVICE_KINDS);
export const displayLayout = pgEnum("display_layout", DISPLAY_LAYOUTS);
export const cardLayout = pgEnum("card_layout", CARD_LAYOUTS);
export const unitKind = pgEnum("unit_kind", UNIT_KINDS);
export const slideGrid = pgEnum("slide_grid", SLIDE_GRIDS);
export const displaySubject = pgEnum("display_subject", DISPLAY_SUBJECTS);
export const timelineAction = pgEnum("timeline_action", TIMELINE_ACTIONS);
export const notificationKind = pgEnum("notification_kind", NOTIFICATION_KINDS);
export const notificationTone = pgEnum("notification_tone", NOTIFICATION_TONES);
export const personNotificationKind = pgEnum(
  "person_notification_kind",
  PERSON_NOTIFICATION_KINDS
);
export const photoSubmissionStatus = pgEnum(
  "photo_submission_status",
  PHOTO_SUBMISSION_STATUSES
);
export const pushPlatform = pgEnum("push_platform", PUSH_PLATFORMS);
export const shiftKind = pgEnum("shift_kind", SHIFT_KINDS);
export const runTextKind = pgEnum("run_text_kind", RUNTEXT_KINDS);
export const pointOutcome = pgEnum("point_outcome", POINT_OUTCOMES);
export const actualSlotSource = pgEnum("actual_slot_source", [
  "plan",
  "spare",
  "manual",
]);
/**
 * What a board groups its units under: a formation, or the support units that
 * belong to none. An enum rather than a nullable leader code alone, because
 * "no leader" and "the support group" are different statements and a reader
 * should not have to infer one from the other.
 */
export const boardGroupKind = pgEnum("board_group_kind", ["fleet", "support"]);
export const employeeStatus = pgEnum("employee_status", EMPLOYEE_STATUSES);
export const mcuResult = pgEnum("mcu_result", MCU_RESULTS);
export const bloodType = pgEnum("blood_type", BLOOD_TYPES);
export const unitStatus = pgEnum("unit_status", UNIT_STATUSES);
export const planHistoryAction = pgEnum(
  "plan_history_action",
  PLAN_HISTORY_ACTIONS
);
export const planHistorySource = pgEnum(
  "plan_history_source",
  PLAN_HISTORY_SOURCES
);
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
 * Roles are runtime data — the User Management screen creates, edits, and
 * deletes them. `locked` marks the bootstrap superadmin role, which must
 * survive any amount of misconfiguration.
 */
export const roles = pgTable("roles", {
  id: uuid("id").primaryKey().defaultRandom(),
  slug: text("slug").notNull().unique(),
  name: text("name").notNull(),
  description: text("description").notNull().default(""),
  scope: scope("scope").notNull(),
  locked: boolean("locked").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  /**
   * When an admin last changed the role itself: create, or an edit of its
   * name, description, scope or permissions. Accounts gaining or losing the
   * role do not count. The role list orders by it, newest first.
   */
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

/**
 * A grant of a mode on a menu. Absence of a row means no access — `none` is
 * never stored. `menu_slug` is plain text rather than a Postgres enum: it is
 * validated against MENU_SLUGS at the API boundary, so adding a menu stays a
 * code change plus a seed rather than a migration.
 */
export const rolePermissions = pgTable(
  "role_permissions",
  {
    roleId: uuid("role_id")
      .notNull()
      .references(() => roles.id, { onDelete: "cascade" }),
    menuSlug: text("menu_slug").notNull(),
    mode: accessMode("mode").notNull(),
  },
  (table) => [primaryKey({ columns: [table.roleId, table.menuSlug] })]
);

/**
 * Accounts authenticate by email or NIK — office staff have one, field
 * operators the other, some both. There is deliberately no `departemen`
 * column: departemen belongs to the employee record, and a `dept`-scoped
 * caller resolves through `users.nik → employees.nik → employees.department_id`.
 *
 * `nik` still carries **no** foreign key to `employees`, and that is a decision
 * rather than an omission (auth D5, employee D2). The two records have
 * different lifetimes: deleting an employee must not delete the account, and
 * the employee route refuses that deletion instead. The rule that a NIK must
 * name an employee is enforced at the API boundary — in the account routes and
 * in the account import both — where it can be relaxed per route if an account
 * that is not a person is ever needed.
 */
export const users = pgTable(
  "users",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    email: text("email").unique(),
    nik: text("nik").unique(),
    name: text("name").notNull(),
    passwordHash: text("password_hash").notNull(),
    mustChangePassword: boolean("must_change_password").notNull().default(true),
    roleId: uuid("role_id")
      .notNull()
      .references(() => roles.id, { onDelete: "restrict" }),
    active: boolean("active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    /**
     * When an admin last changed the account: create, an edit that changed
     * something, switching off or on, a password reset, an import row that
     * created or changed it. The list orders by it, newest first. Never the
     * person's own doing (password change, login, switching role).
     */
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    check(
      "users_email_or_nik",
      sql`${table.email} is not null or ${table.nik} is not null`
    ),
    index("users_role_id_idx").on(table.roleId),
  ]
);

/**
 * The roles an account holds **beyond** its default (`users.role_id`).
 *
 * One person can be both Superadmin and Pengawas Lapangan; before this table
 * that took two accounts, which their one email and one NIK — both unique —
 * could not both carry. A session still acts as exactly one role (chosen at
 * login, switchable from the topbar), so scope and permissions stay single per
 * request and the reason the system once refused several roles does not apply.
 *
 * Extra roles only, by design: `users.role_id` keeps meaning "the default", so
 * every path that creates an account — provisioning, the seed, the import —
 * stays correct without writing here, and the set an account holds is the
 * default plus these rows. The API never stores the default here as well.
 *
 * `restrict` on the role: deleting a role somebody holds is refused by the
 * route (`role_in_use`) exactly as it is for a default role.
 */
export const userRoles = pgTable(
  "user_roles",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    roleId: uuid("role_id")
      .notNull()
      .references(() => roles.id, { onDelete: "restrict" }),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.roleId] }),
    index("user_roles_role_id_idx").on(table.roleId),
  ]
);

/**
 * A display device is a principal, not a user: no role, no scope, no NIK, no
 * password. Its authorization is fixed in code — read-only, /display/* only.
 * `id` is the human-assigned tag ("DSP-A01") the registry already used.
 */
export const devices = pgTable("devices", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  kind: deviceKind("kind").notNull(),
  active: boolean("active").notNull().default(true),
  /**
   * How long one subject stays on screen before the display rotates, in
   * seconds. Per device rather than global: a TV showing one fleet has nothing
   * to rotate to and a long dwell costs it nothing, while a control-room
   * screen carrying every formation needs to move along.
   */
  rotateSeconds: integer("rotate_seconds").notNull().default(30),
  /**
   * How the screen spends itself: one formation at a time (`slideshow`) or up
   * to four side by side (`monitor`). Default `slideshow` because that is what
   * every wall registered before this column did, and a default that quietly
   * re-laid out the existing yard screens would be a migration nobody asked
   * for. On a `monitor` nothing rotates, so `rotateSeconds` is inert there —
   * kept rather than nulled, so switching a screen back restores its dwell.
   */
  layout: displayLayout("layout").notNull().default("slideshow"),
  /**
   * How a fleet wall draws each unit's card. Default `overlay`, the card every
   * wall drew before this column. Unlike `layout` it is editable on the
   * built-in support and spare walls: they are fixed in what they show, not in
   * how a card looks.
   */
  cardLayout: cardLayout("card_layout").notNull().default("overlay"),
  /**
   * Whether a fleet wall shows formations or units picked one by one (owner,
   * 2026-11-05). Default `fleet`, what every wall was before this column, so
   * no existing screen changes. A `unit` wall reads `device_units` and never
   * `device_fleets`; the API keeps only the picks of the mode in force.
   */
  subject: displaySubject("subject").notNull().default("fleet"),
  /**
   * How many rows a slide holds (owner, 2026-10-06). Default `6x2`, the slide
   * every wall drew before this column. Only the built-in support and spare
   * walls may choose `6x3` — the API refuses it elsewhere, since a formation
   * never fills a third row.
   */
  slideGrid: slideGrid("slide_grid").notNull().default("6x2"),
  /**
   * Whether this screen plays the timeline's sounds (owner, 2026-09-23).
   *
   * Off by default and per device, because sound is about the room rather
   * than the screen: four walls in one muster room would play the same
   * warning four times, a beat apart. The one wired to a speaker is switched
   * on. Editable on the built-in walls too — what they show is fixed, what
   * they sound like is not.
   */
  sound: boolean("sound").notNull().default(false),
  lastSeenAt: timestamp("last_seen_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  /**
   * The last time an admin changed this wall — the key of the list order.
   * Stamped by the routes, never by `$onUpdate`: the heartbeat writes
   * `last_seen_at` on this same row, and a TV's own activity must not move
   * its wall (#160).
   */
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

/**
 * Which formations a fleet TV shows.
 *
 * **No rows means every fleet**, the same bargain `device_run_texts` strikes
 * with the master texts: the rule is on *having rows*, so a screen nobody has
 * scoped is a control-room screen rather than a blank one. That is also why
 * there is no `active` flag — deleting the last pick and switching it off
 * would otherwise be two ways to say one thing.
 *
 * `cascade` on both sides. A device's picks die with the device, and a fleet
 * disbanded in Fleet Settings leaves the TVs that showed it rather than
 * blocking its own deletion with an error about a television.
 */
/**
 * Another service on the site network that reads from Universe — the third
 * kind of principal, beside a person and a wall.
 *
 * It holds a token rather than a session: a service runs unattended, so a
 * login that expires or a password somebody rotates would break it silently.
 * Only the token's sha256 is kept — the token is 32 random bytes, so a fast
 * hash is enough and lets the lookup be an index probe — and `token_prefix`
 * is what the screen shows so an admin can tell two tokens apart.
 *
 * `scopes` are `INTEGRATION_SCOPES`, plain text for the reason `menu_slug` is.
 * An empty `allowed_ips` admits any address; otherwise the request must come
 * from one of them. Revoking stamps `revoked_at` rather than deleting, so the
 * list keeps who had access and until when. A live name is unique, so two
 * services are never told apart by their prefix alone.
 */
export const integrationClients = pgTable(
  "integration_clients",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    tokenHash: text("token_hash").notNull().unique(),
    tokenPrefix: text("token_prefix").notNull(),
    scopes: text("scopes")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    allowedIps: text("allowed_ips")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    /**
     * When an admin last changed the client: create, token rotation, revoke
     * (and edit). The list orders by it. A service's own reads
     * (`last_used_at`) never stamp it.
     */
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    /**
     * The days the token works, inclusive, as site calendar dates (owner,
     * 2026-10-09: a start and an end chosen on a date picker). Dates rather
     * than instants, compared with the site's own date as the muster's
     * schedule is (`localDate`), so "until 9 Oct" means through that day in
     * WITA with no hour to get wrong. A null end is a token that never
     * expires: an unattended sync that expires silently breaks without anyone
     * watching, so the end is the admin's choice, not a rule.
     */
    validFrom: date("valid_from").notNull().defaultNow(),
    validUntil: date("valid_until"),
    revokedBy: uuid("revoked_by").references(() => users.id, {
      onDelete: "restrict",
    }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
  },
  (table) => [
    uniqueIndex("integration_clients_live_name_idx")
      .on(sql`lower(${table.name})`)
      .where(sql`${table.revokedAt} is null`),
  ]
);

export const deviceFleets = pgTable(
  "device_fleets",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    deviceId: text("device_id")
      .notNull()
      .references(() => devices.id, { onDelete: "cascade" }),
    fleetId: uuid("fleet_id")
      .notNull()
      .references(() => fleets.id, { onDelete: "cascade" }),
    /**
     * The order the admin picked them in, which is the order the screen shows
     * them: the rotation sequence on a slideshow, the quadrant on a monitor.
     * Alphabetical-by-digger was fine while a wall showed one fleet at a time,
     * but on a monitor it decides where a pit lands on the glass — and a
     * control room that reads top-left first wants to say which pit that is.
     */
    sortOrder: integer("sort_order").notNull().default(0),
  },
  (table) => [
    index("device_fleets_device_id_idx").on(table.deviceId),
    uniqueIndex("device_fleets_device_fleet_idx").on(
      table.deviceId,
      table.fleetId
    ),
  ]
);

/**
 * Which units a `unit` fleet wall shows (owner, 2026-11-05).
 *
 * Unlike `device_fleets`, an empty list means nothing — the API refuses a unit
 * wall with no picks, because "every unit" is already the unscoped fleet wall.
 * Only units in Fleet Setting may be picked; one that leaves it afterwards
 * stays here but never reaches the screen, since the board holds only units in
 * allocation. `cascade` on both sides: picks die with the screen, and a unit
 * deleted from the register leaves the walls rather than blocking.
 */
export const deviceUnits = pgTable(
  "device_units",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    deviceId: text("device_id")
      .notNull()
      .references(() => devices.id, { onDelete: "cascade" }),
    unitId: uuid("unit_id")
      .notNull()
      .references(() => units.id, { onDelete: "cascade" }),
    /** The order the admin picked them in, which is the screen's order. */
    sortOrder: integer("sort_order").notNull().default(0),
  },
  (table) => [
    uniqueIndex("device_units_device_unit_idx").on(
      table.deviceId,
      table.unitId
    ),
    index("device_units_unit_id_idx").on(table.unitId),
  ]
);

/**
 * The fingerprint machines on site — the registry the monitoring TV reads.
 *
 * Not a `catalogueColumns()` catalogue: a catalogue row is a name, and this is
 * a name plus the address the prober talks to. It is also deliberately not a
 * read of Nakula's `tbl_m_absen_to_finger`, which holds rows for machines dead
 * since early 2026 — this table is owned here and edited here.
 *
 * `ip` is unique because it is the machine's identity for probing: two rows
 * with one address would be probed twice and reported as two machines. The
 * constraint is what makes a duplicate a 409 instead of a silent second card
 * on the wall.
 *
 * The reachability columns are written only by the prober (`modules/fingerprint/prober.ts`) and
 * read by everything else; no request path ever opens a socket to a machine.
 */
/**
 * The ticket printers, one per booth.
 *
 * Owned here for the same reason the machines are: ShiftCorner keeps its own
 * pairing table, and a printer that moves would otherwise need a request to
 * another team. Its `ip` is unique because that is what a ticket is written
 * to — two rows on one address would be two names for one device.
 *
 * ESC/POS over TCP; 9100 is the port every printer on site answers on, so it
 * is a default rather than a question asked of whoever registers one.
 */
export const printers = pgTable("printers", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  ip: text("ip").notNull().unique(),
  port: integer("port").notNull().default(9100),
  active: boolean("active").notNull().default(true),
  /* ---- written by the prober, read by the walls ----
     The same five columns, with the same meaning, as on the machines. A
     machine that answers beside a dead printer records the tap and never
     hands out the slip, and every screen used to call it "online"
     (2026-10-10) — so a paired printer is probed in the same cycle. */
  online: boolean("online").notNull().default(false),
  lastSeenAt: timestamp("last_seen_at", { withTimezone: true }),
  checkedAt: timestamp("checked_at", { withTimezone: true }),
  statusSince: timestamp("status_since", { withTimezone: true }),
  missCount: integer("miss_count").notNull().default(0),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const fingerprintMachines = pgTable("fingerprint_machines", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  ip: text("ip").notNull().unique(),
  /**
   * Whether Universe uses this machine at all — the only switch it has.
   *
   * Active means everything: probed and shown on the walls, its log pulled,
   * and listened to live during a muster (which sends `enableDevice` and
   * prints tickets). Inactive means nothing: not probed, not pulled, not
   * listened to, not listed on the tap monitor. A machine another system
   * still drives — ShiftCorner — must therefore stay inactive here.
   *
   * This replaced two narrower flags, "operator booth" and "Universe only"
   * (owner, 2026-10-10): with three switches a machine could be monitored but
   * not collected, or collected but not heard, and every muster needed them
   * toggled in step by hand.
   */
  active: boolean("active").notNull().default(true),
  /**
   * The machine's communication key, and the port its SOAP endpoint answers on.
   *
   * Defaults are the factory ones, which is what the development machine
   * answers to. Stored per machine because the reference implementation stores
   * them per machine — discovering in production that one differs is the
   * expensive way to learn it.
   */
  comKey: integer("com_key").notNull().default(0),
  port: integer("port").notNull().default(80),
  /**
   * The printer this booth prints its tickets on.
   *
   * Unique, so one printer cannot be claimed by two machines: the ticket names
   * the printer it came out of, and two booths sharing one would put a second
   * person's unit in the first person's hand. ShiftCorner's own table has 33
   * pairs and 33 distinct printers, so one-to-one is what the site already
   * runs. Null until a booth is paired, and null again if the printer row is
   * deleted — a booth without a printer still collects taps.
   */
  printerId: uuid("printer_id")
    .references(() => printers.id, { onDelete: "set null" })
    .unique(),
  /* ---- written by the prober, read by the wall ---- */
  /** Last probe verdict, after the miss-count debounce. */
  online: boolean("online").notNull().default(false),
  /** Last probe that actually reached the machine. */
  lastSeenAt: timestamp("last_seen_at", { withTimezone: true }),
  /** Last probe attempt, reachable or not — the freshness of `online`. */
  checkedAt: timestamp("checked_at", { withTimezone: true }),
  /**
   * When the current `online` value began. Moves only on a transition, never
   * on an unchanged cycle — otherwise "offline for 2 h" resets every minute
   * and the wall can never show how long a machine has been down.
   */
  statusSince: timestamp("status_since", { withTimezone: true }),
  /**
   * Consecutive failed probes. Persisted rather than held in memory so a
   * process restart cannot silently walk a machine back to online; the flip
   * happens only once this reaches the configured threshold, which is what
   * keeps one dropped packet off a wall-mounted TV.
   */
  missCount: integer("miss_count").notNull().default(0),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

/* ------------------------------------------------------------ catalogues */

/**
 * The columns every master catalogue carries.
 *
 * A function rather than a shared object: `pgTable` binds each builder to the
 * table it is declared in, so handing the same builder instance to nine tables
 * would have them fight over one binding.
 */
function catalogueColumns() {
  return {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    active: boolean("active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    /**
     * When an admin last changed the entry: create, edit, activation toggle or
     * an import that updated it. The list orders by it, newest first.
     */
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  };
}

/**
 * Case-insensitive uniqueness (design D11). `Hitachi` alongside `HITACHI` is a
 * data-entry accident in every case, and once both exist half the units point
 * at one and half at the other. The index over `lower(name)` is also what the
 * import's lookup reads, so the index that enforces correctness serves the hot
 * path rather than being a second structure to keep aligned.
 */
function lowerNameUnique(prefix: string, name: AnyPgColumn) {
  return uniqueIndex(`${prefix}_name_lower_idx`).on(sql`lower(${name})`);
}

export const unitTypes = pgTable(
  "unit_types",
  {
    ...catalogueColumns(),
    /**
     * The silhouette the phone draws for units of this type, set by an admin
     * on Master → Jenis Unit (owner, 2026-11-30). `other` until somebody picks
     * one, so a new type never needs a deploy to be shown.
     */
    kind: unitKind("kind").notNull().default("other"),
  },
  (table) => [lowerNameUnique("unit_types", table.name)]
);

export const unitModels = pgTable(
  "unit_models",
  catalogueColumns(),
  (table) => [lowerNameUnique("unit_models", table.name)]
);

export const unitBrands = pgTable(
  "unit_brands",
  catalogueColumns(),
  (table) => [lowerNameUnique("unit_brands", table.name)]
);

export const mess = pgTable("mess", catalogueColumns(), (table) => [
  lowerNameUnique("mess", table.name),
]);

/**
 * `description` defaults to `""` rather than being nullable: the screens render
 * it unconditionally, and "absent" and "empty" mean the same thing here — a
 * nullable column would only add a branch to every consumer.
 */
function describedCatalogueColumns() {
  return {
    ...catalogueColumns(),
    description: text("description").notNull().default(""),
  };
}

export const unitClasses = pgTable(
  "unit_classes",
  describedCatalogueColumns(),
  (table) => [lowerNameUnique("unit_classes", table.name)]
);

/** Permit type — whether a person may operate at all (`F`, `P`). See D4. */
export const simperTypes = pgTable(
  "simper_types",
  describedCatalogueColumns(),
  (table) => [lowerNameUnique("simper_types", table.name)]
);

/**
 * Qualification code — *which* units a person may operate (`EXC 2600`,
 * `OHT 777`). This is what the allocation engine matches a spare against, and
 * what `units.simper_code_id` references. Distinct from `simper_types` (D4).
 */
export const simperCodes = pgTable(
  "simper_codes",
  describedCatalogueColumns(),
  (table) => [lowerNameUnique("simper_codes", table.name)]
);

/**
 * A department belongs to exactly one company, and a position to exactly one
 * department.
 *
 * All three were flat catalogues until the two companies turned out to run
 * different departments and every department to need its own `ADMIN`. Both
 * facts are unrepresentable in a flat list: with one global name index there
 * can be exactly one `ADMIN` and exactly one `MINING OPERATION` in the whole
 * installation, and whichever company or department claimed the name first owns
 * it. The parent key is what makes "the same name under a different parent" a
 * different row.
 *
 * Which is also why the uniqueness moved rather than merely gaining a column:
 * it is `(parent, lower(name))` now, so `UDU / HRM` and `RBS / HRM` coexist and
 * a second `HRM` under the same company is still refused.
 *
 * `restrict` on both, following every other reference here: a company with
 * departments and a department with positions cannot be deleted out from under
 * them, and the master route answers 409 naming what is holding the row.
 *
 * `employees` keeps its own `company_id` even though the department already
 * implies one. The pairing is checked in the route rather than by the schema —
 * a composite foreign key would force `departments` to carry a redundant unique
 * key on `(id, company_id)` for the sake of a constraint the route can state
 * more clearly, and state in the same message as every other validation.
 */
export const departments = pgTable(
  "departments",
  {
    ...describedCatalogueColumns(),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id, { onDelete: "restrict" }),
  },
  (table) => [
    uniqueIndex("departments_company_name_lower_idx").on(
      table.companyId,
      sql`lower(${table.name})`
    ),
    index("departments_company_id_idx").on(table.companyId),
  ]
);

/**
 * The employing company, and the job title (design D5).
 *
 * Both were free-ish text before: company was two hardcoded `<option>`s and
 * position was an open `<Input>` whose value is used to filter. `PT UDU` beside
 * `PT Unggul Dinamika Utama` is a typing accident in every case, and once both
 * exist half the workforce points at one and half at the other. Described
 * catalogues, like `departemen`, rather than a fourth shape.
 */
/**
 * `code` is the short form the site actually speaks in — UDU, RBS. It is a
 * second identity for the same row rather than decoration, so it is unique and
 * required: a company whose code is blank cannot be referred to the way people
 * refer to it, and two companies sharing one code is the ambiguity the code
 * exists to remove.
 */
export const companies = pgTable(
  "companies",
  {
    ...describedCatalogueColumns(),
    code: text("code").notNull(),
  },
  (table) => [
    lowerNameUnique("companies", table.name),
    uniqueIndex("companies_code_lower_idx").on(sql`lower(${table.code})`),
  ]
);

export const positions = pgTable(
  "positions",
  {
    ...describedCatalogueColumns(),
    departmentId: uuid("department_id")
      .notNull()
      .references(() => departments.id, { onDelete: "restrict" }),
    /**
     * Whether someone holding this position is allocated a unit.
     *
     * A property of the *position*, not of the person: whether an operator is
     * in today's allocation is a roster question, but whether a payroll officer
     * could ever be is a question about the job. Keeping it here is what lets
     * the allocation engine ask for candidates without enumerating job titles
     * it would have to be taught again every time one is added.
     *
     * Defaults to false, which is the safe direction: a position nobody has
     * classified yet is left out of allocation rather than silently offered a
     * dump truck.
     */
    fleetAllocation: boolean("fleet_allocation").notNull().default(false),
  },
  (table) => [
    uniqueIndex("positions_department_name_lower_idx").on(
      table.departmentId,
      sql`lower(${table.name})`
    ),
    index("positions_department_id_idx").on(table.departmentId),
  ]
);

/* ---------------------------------------------------------- unit registry */

/**
 * A unit's class, type, model, brand, qualification code, and department are
 * keys rather than the free text they were in the static port (design D2).
 *
 * `onDelete: "restrict"` throughout, following `users.role_id`: a catalogue row
 * in use cannot be deleted, and the API answers 409 with the referencing count.
 * `SET NULL` would be wrong for the same reason it is wrong for roles — a unit
 * with no class is not a meaningful record.
 *
 * Two references are nullable, and in both cases null is a state rather than
 * missing data. `simper_code_id` is absent on a unit that carries no
 * qualification requirement — a wheel excavator in the sample fleet. And
 * `department_id` is absent on a unit no department owns: a company-wide asset,
 * which is a real category here and not a row someone forgot to finish.
 */
export const units = pgTable(
  "units",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    code: text("code").notNull().unique(),
    classId: uuid("class_id")
      .notNull()
      .references(() => unitClasses.id, { onDelete: "restrict" }),
    typeId: uuid("type_id")
      .notNull()
      .references(() => unitTypes.id, { onDelete: "restrict" }),
    modelId: uuid("model_id")
      .notNull()
      .references(() => unitModels.id, { onDelete: "restrict" }),
    brandId: uuid("brand_id")
      .notNull()
      .references(() => unitBrands.id, { onDelete: "restrict" }),
    simperCodeId: uuid("simper_code_id").references(() => simperCodes.id, {
      onDelete: "restrict",
    }),
    departmentId: uuid("department_id").references(() => departments.id, {
      onDelete: "restrict",
    }),
    /**
     * Where this unit is working today, as somebody typed it (owner,
     * 2026-09-04). Null for a unit that is not part of today's operation.
     *
     * On the unit rather than on `fleets`, because the fleet is not the only
     * thing that works somewhere: a dozer, a water truck and a spare digger
     * each have a location and belong to no formation. A fleet's area is its
     * leader's, and every member is held to the same value on write — which is
     * the rule "one fleet cannot span two areas", enforced rather than stored
     * twice.
     */
    workArea: text("work_area"),
    /**
     * The bus or manhaul truck that brings this unit's crew to it.
     *
     * Per unit rather than per fleet (owner, 2026-09-04): transport is
     * reassigned daily and two units of one formation can legitimately ride
     * different vehicles. `restrict`, like every other unit reference here —
     * deleting a vehicle that is somebody's ride is refused with a count.
     */
    transportUnitId: uuid("transport_unit_id").references(
      (): AnyPgColumn => units.id,
      { onDelete: "restrict" }
    ),
    /**
     * A unit that works without a formation and still needs an operator.
     *
     * Dozers, water trucks, manhauls, spare diggers. Set by the Fleet Setting
     * import from a row with no fleet named, and it is what puts such a unit on
     * the board: "in no formation" used to mean "out of allocation", which was
     * right while it meant forklifts and ambulances and wrong once the file
     * started naming these units a work area and a ride.
     */
    fleetSupport: boolean("fleet_support").notNull().default(false),
    serial: text("serial").notNull().default(""),
    engineBrand: text("engine_brand").notNull().default(""),
    description: text("description").notNull().default(""),
    /** Savera Watch — deliberately separate from `active`. */
    ftw: boolean("ftw").notNull().default(false),
    active: boolean("active").notNull().default(true),
    standby: boolean("standby").notNull().default(false),
    breakdown: boolean("breakdown").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    /**
     * When an admin last changed the registry record: create, edit (the active
     * toggle included) or a unit import that created or updated it. The
     * register orders by it, newest first.
     *
     * Set explicitly by those writers, never by a database on-update rule or
     * `$onUpdate`: Unit Status (breakdown, standby), Fleet Setting (work area,
     * transport, fleet support) and the seed also write this table, and those
     * operational changes must not reshuffle the register.
     */
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("units_class_id_idx").on(table.classId),
    index("units_type_id_idx").on(table.typeId),
    index("units_brand_id_idx").on(table.brandId),
    index("units_transport_unit_id_idx").on(table.transportUnitId),
    // The register filters on these too (table-filter-api §3 step 7).
    index("units_model_id_idx").on(table.modelId),
    index("units_simper_code_id_idx").on(table.simperCodeId),
    index("units_department_id_idx").on(table.departmentId),
  ]
);

/**
 * The buses the spare pool rides, as Fleet Setting last set them (owner,
 * 2026-09-15).
 *
 * Not a unit and not a formation: a slip reading UNIT SPARE has nowhere else
 * to read its ride from. At most two, one area between them, replaced whole by
 * every Fleet Setting import — the yard swaps them between shifts. A board
 * copies them when it is built, so a new import for the next shift does not
 * change what this shift's slips say.
 */
export const fleetSpareTransports = pgTable("fleet_spare_transports", {
  id: uuid("id").primaryKey().defaultRandom(),
  transportUnitId: uuid("transport_unit_id")
    .notNull()
    .references(() => units.id, { onDelete: "restrict" }),
  /** Where the spare bus waits — the same on every row. */
  workArea: text("work_area").notNull(),
  /** File order, so the slip names the buses as the admin wrote them. */
  position: integer("position").notNull().default(0),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

/**
 * A bus is not an entity — it is a unit of type BUS with a departure time
 * attached (design D6). `unique` on `unit_id` because a bus has one departure
 * time; a second row for the same unit is a 409, not a second schedule.
 */
export const busSchedules = pgTable("bus_schedules", {
  id: uuid("id").primaryKey().defaultRandom(),
  unitId: uuid("unit_id")
    .notNull()
    .unique()
    .references(() => units.id, { onDelete: "restrict" }),
  departAt: time("depart_at").notNull(),
  active: boolean("active").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

/* -------------------------------------------------------------------- fleets */

/**
 * A fleet is a leader unit and the haulers that serve it.
 *
 * The leader is a reference to a unit rather than a fleet attribute, and it is
 * `unique`: a unit leads at most one fleet, and "which fleet" is a property of
 * the leader rather than a name someone maintains. The fleet has no name
 * column for the same reason — every screen calls it "Fleet EX8001".
 *
 * **Not necessarily an excavator** (owner, 2026-09-04). It usually is, and the
 * column was called `leader_unit_id` on that assumption; a formation led by a
 * road unit or a dump truck is legitimate, so the column says `leader` and no
 * type is enforced.
 *
 * The fleet holds **no location and no transport of its own**. Both are facts
 * about units — a dozer in no formation has a location and a ride too — so
 * they live on `units`, and a fleet's area is its leader's. The rule that a
 * formation cannot span two areas is enforced when members are written rather
 * than by storing the area a second time here.
 *
 * `onDelete: "restrict"`, following the rest of the schema: deleting a unit
 * that leads a fleet is refused with a count, not silently unlinked.
 */
export const fleets = pgTable("fleets", {
  id: uuid("id").primaryKey().defaultRandom(),
  leaderUnitId: uuid("leader_unit_id")
    .notNull()
    .unique()
    .references(() => units.id, { onDelete: "restrict" }),
  active: boolean("active").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

/**
 * The haulers of one fleet, one row per unit.
 *
 * `unit_id` is `unique` across the whole table, not per fleet: a unit hauls
 * for at most one fleet, and the exclusivity the screen promises ("units of
 * other fleets are hidden") is a fact the database holds rather than a filter
 * the client applies. The digger is deliberately *not* a member row — the
 * route refuses a digger offered as a member, and membership rows die with
 * their fleet (`cascade`) because they are the fleet's edge list, not records
 * in their own right.
 */
export const fleetUnits = pgTable(
  "fleet_units",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    fleetId: uuid("fleet_id")
      .notNull()
      .references(() => fleets.id, { onDelete: "cascade" }),
    unitId: uuid("unit_id")
      .notNull()
      .unique()
      .references(() => units.id, { onDelete: "restrict" }),
  },
  (table) => [index("fleet_units_fleet_id_idx").on(table.fleetId)]
);

/**
 * The standing PLAN pairings — which operators hold which unit, across
 * shifts.
 *
 * At most two operators per unit (one Day, one Night — the route enforces
 * both the count and the opposite-shift rule, which need the roster and so
 * cannot live here). What the table *does* hold: `unique(employee_id)` — an
 * operator holds at most one unit, which is what makes "busy at RD5001" a
 * fact rather than a filter — and `unique(unit_id, employee_id)` against the
 * same pairing twice. `restrict` on both sides: deleting a planned unit or a
 * paired operator is refused with a count, the same as every reference here.
 */
export const fleetPlanSlots = pgTable(
  "fleet_plan_slots",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    unitId: uuid("unit_id")
      .notNull()
      .references(() => units.id, { onDelete: "restrict" }),
    employeeId: uuid("employee_id")
      .notNull()
      .unique()
      .references(() => employees.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("fleet_plan_slots_unit_employee_idx").on(
      table.unitId,
      table.employeeId
    ),
    index("fleet_plan_slots_unit_id_idx").on(table.unitId),
  ]
);

/**
 * Every change to a unit's standing PLAN pairings — who was put on it, who
 * was taken off, by whom, and from where. `fleet_plan_slots` only knows the
 * present; this is how somebody finds the operator a unit had before.
 *
 * Written in the same transaction as the slot write it describes, and read by
 * nothing but the history route: allocation, tickets and the displays keep
 * reading `fleet_plan_slots` alone. Append-only by convention.
 *
 * The operator is kept by `nik` and `name` as they were at the time, with the
 * employee reference beside them set to null if the employee is ever deleted —
 * a trail that blocked removing everyone who once held a unit would be the
 * history governing the register. The unit is `restrict`, like
 * `unit_status_history`: a unit with a past is deactivated, not deleted.
 * The actor is likewise a name kept beside a nullable user reference.
 */
export const fleetPlanHistory = pgTable(
  "fleet_plan_history",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    unitId: uuid("unit_id")
      .notNull()
      .references(() => units.id, { onDelete: "restrict" }),
    employeeId: uuid("employee_id").references(() => employees.id, {
      onDelete: "set null",
    }),
    nik: text("nik").notNull(),
    name: text("name").notNull(),
    action: planHistoryAction("action").notNull(),
    source: planHistorySource("source").notNull(),
    actorUserId: uuid("actor_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    actorName: text("actor_name"),
    /* `clock_timestamp()`, not `now()`: an import move writes its release and
       its assignment in one transaction, and `now()` would stamp both with the
       transaction's start — two rows with no order between them. */
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .default(sql`clock_timestamp()`),
  },
  (table) => [
    index("fleet_plan_history_unit_created_idx").on(
      table.unitId,
      table.createdAt
    ),
  ]
);

/**
 * One committed PLAN import: which file set the default, and who.
 *
 * Kept after the next import replaces the default, as the audit trail of who
 * changed the standing plan and when; the newest row is "the default". The
 * file name and actor are plain text beside a nullable user reference, like
 * `fleet_plan_history`, so removing a user never governs the trail.
 */
export const fleetPlanDefaultImports = pgTable("fleet_plan_default_imports", {
  id: uuid("id").primaryKey().defaultRandom(),
  fileName: text("file_name").notNull(),
  actorUserId: uuid("actor_user_id").references(() => users.id, {
    onDelete: "set null",
  }),
  actorName: text("actor_name"),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

/**
 * The saved default PLAN: the whole pairing list the last import named.
 *
 * Importing no longer writes the live plan (`fleet_plan_slots`); it replaces
 * these rows, and an explicit Reset brings the live plan back to them. That
 * keeps a mid-shift edit on the board from being silently overwritten by a
 * file, while still giving the owner one place to return to.
 *
 * Every commit deletes all rows and inserts the file's, so the table only ever
 * holds one import's pairings; `import_id` cascades from the import row for
 * that reason alone (an import row is never deleted today). The operator is
 * kept by `nik` and `name` as they were at import, with the employee reference
 * set to null if the employee is deleted, so a stale default is listed by
 * Reset as "employee deleted" instead of blocking the deletion. The unit is
 * `restrict`, like every other unit reference. `unique(employee_id)` keeps one
 * unit per operator; nulls are distinct, so deleted employees do not collide.
 */
export const fleetPlanDefaults = pgTable(
  "fleet_plan_defaults",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    importId: uuid("import_id")
      .notNull()
      .references(() => fleetPlanDefaultImports.id, { onDelete: "cascade" }),
    unitId: uuid("unit_id")
      .notNull()
      .references(() => units.id, { onDelete: "restrict" }),
    employeeId: uuid("employee_id").references(() => employees.id, {
      onDelete: "set null",
    }),
    nik: text("nik").notNull(),
    name: text("name").notNull(),
  },
  (table) => [
    uniqueIndex("fleet_plan_defaults_employee_idx").on(table.employeeId),
    index("fleet_plan_defaults_unit_id_idx").on(table.unitId),
  ]
);

/**
 * Every status change a unit has been through, newest first on read.
 *
 * The unit's *current* status stays derived from the two flags on `units` —
 * this table is the answer to "since when, and why", which the flags cannot
 * hold. `reason` is `notNull` because the route refuses a change without one:
 * a breakdown with no stated cause is a row the morning meeting cannot act
 * on. Append-only by convention — nothing updates or deletes a history row
 * (removing its actor clears `actor_user_id`, by the foreign key, and nothing
 * else).
 */
export const unitStatusHistory = pgTable(
  "unit_status_history",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    unitId: uuid("unit_id")
      .notNull()
      .references(() => units.id, { onDelete: "restrict" }),
    status: unitStatus("status").notNull(),
    reason: text("reason").notNull(),
    /* Who made the change (#204), whichever screen it came from. A name kept
       beside a nullable user reference, like `fleet_plan_history`: removing a
       user never governs the trail, and the name still says who it was. Rows
       older than the columns have neither — who made them is not known. */
    actorUserId: uuid("actor_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    actorName: text("actor_name"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("unit_status_history_unit_created_idx").on(
      table.unitId,
      table.createdAt
    ),
  ]
);

/**
 * How the allocation engine breaks a tie between two vacant units.
 *
 * The engine fills vacancies in unit-code order, which is not a decision about
 * which machine matters — it is an accident of naming, and at this site a
 * systematically unlucky one: excavator codes run smallest-first, so the
 * biggest diggers were reliably crewed last. The yard's rule is the opposite.
 *
 * **The row is a unit description.** It was a (class, SIMPER code) pair, which
 * existed only because the class was too coarse — `SMALLDIGGER` spanned a
 * 20-tonne machine and a 47-tonne one, so the licence had to stand in for a
 * size the class would not give. The register's `deskripsi` column carries the
 * size directly (`EXCAVATOR200T`, `REARDUMP60T`), so the workaround can go: 35
 * rows instead of 52, and each one is a size rather than a size-and-licence.
 *
 * Machines that share a description share a rank, licences included. Four
 * codes sit under `EXCAVATOR200T`, and they are all ~200-tonne excavators —
 * ranking them equal is the honest reading, and which of them a given operator
 * may drive is settled by eligibility, not by this order.
 *
 * **`rank` is a priority, not a size.** Nobody has to decide whether a 60t
 * dozer is "bigger" than a 100t dump truck; they decide which to crew first
 * when operators are short. One ordering across every type, not one per type:
 * 342 operators here hold both DUMP TRUCK and REAR DUMP TRUCK codes, so a
 * per-type list would leave the commonest comparison of all undefined.
 *
 * Matched exactly, not case-folded. `description` is free text on the unit
 * rather than a catalogue, so nothing guarantees two spellings mean one thing
 * — and a description whose spelling changes in an import turns up on the
 * screen unranked, which is visible, rather than quietly matching something it
 * should not.
 *
 * Absence means unranked, never rank zero: a description nobody has ordered
 * yet sorts last and is shown as such, so a newly imported machine cannot
 * inherit top priority by accident.
 */
export const allocationPriorities = pgTable(
  "allocation_priorities",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** Exactly as `units.description` spells it. */
    description: text("description").notNull(),
    /** 1 is crewed first. Contiguous by convention; the reorder rewrites all. */
    rank: integer("rank").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("allocation_priorities_description_unique").on(
      table.description
    ),
    index("allocation_priorities_rank_idx").on(table.rank),
  ]
);

/* ----------------------------------------------------------------- workforce */

/**
 * One wide table for a person, and one join table for what they may operate
 * (design D1).
 *
 * Identity, employment, SIMPER, medical, mess, and contact all live here.
 * Splitting them into `employee_medical`, `employee_contacts`, and
 * `employee_housing` would yield three tables that are one-to-one, never null,
 * never two, and read together on every screen — which is a column, not a
 * relation. `units` set the precedent: one wide table with six foreign keys.
 *
 * `id` is a uuid and `nik` is the business key (D2). NIK is issued by people
 * and occasionally corrected; as a primary key a one-digit correction would
 * cascade into every table that points at an employee — and those tables
 * (roster, attendance, FTW) do not exist yet, which is exactly why the decision
 * is cheap to make now.
 *
 * `mess_id` and `simper_type_id` are nullable because both absences are real
 * states: an employee may live off site, and one who operates nothing holds no
 * permit. Everything else is `onDelete: "restrict"`, following `units` — a
 * catalogue row in use cannot be deleted, and the API answers 409 with the
 * count.
 */
export const employees = pgTable(
  "employees",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    nik: text("nik").notNull().unique(),
    name: text("name").notNull(),
    /**
     * A company address (`EMPLOYEE_EMAIL_DOMAIN`), lowercased, or null. Not
     * unique and not a login: it is what an admin copies into the person's
     * account, whose own `users.email` is the unique credential.
     */
    email: text("email"),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id, { onDelete: "restrict" }),
    positionId: uuid("position_id")
      .notNull()
      .references(() => positions.id, { onDelete: "restrict" }),
    departmentId: uuid("department_id")
      .notNull()
      .references(() => departments.id, { onDelete: "restrict" }),
    messId: uuid("mess_id").references(() => mess.id, { onDelete: "restrict" }),
    /** Permit *type* (`F`, `P`) — distinct from the qualification codes below. */
    simperTypeId: uuid("simper_type_id").references(() => simperTypes.id, {
      onDelete: "restrict",
    }),
    joinDate: date("join_date"),
    license: text("license").notNull().default(""),
    simperNo: text("simper_no").notNull().default(""),
    simperExp: date("simper_exp"),
    /* The value in force, with no history (design D3): renewing a SIMPER or an
       MCU overwrites, because "is it valid today" is the only question either
       the screens or the allocation engine ask. */
    mcu: mcuResult("mcu"),
    mcuExp: date("mcu_exp"),
    blood: bloodType("blood"),
    medical: text("medical").notNull().default(""),
    block: text("block").notNull().default(""),
    room: text("room").notNull().default(""),
    phone: text("phone").notNull().default(""),
    emergency: text("emergency").notNull().default(""),
    /** Generated by the upload handler; the bytes live under `PHOTO_DIR` (D8). */
    photoFileName: text("photo_file_name"),
    status: employeeStatus("status").notNull().default("aktif"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    /* When an admin last changed the record — the form (skills included), the
       photo, or an import that changed the row. Set by those writers, not by
       `$onUpdate`: the system's own status flips for an induction hold
       (`modules/allocation/induction-hold.ts`) are not an edit, and must not reshuffle the
       register, which reads most recently edited first (owner, 2026-12-02).
       Rows older than the column carry the migration's time, so the list
       breaks the tie on `created_at`. */
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    // The three the list filters and the scope predicate read, following the
    // shape of the indexes on `units`.
    index("employees_department_id_idx").on(table.departmentId),
    index("employees_company_id_idx").on(table.companyId),
    index("employees_position_id_idx").on(table.positionId),
    index("employees_simper_type_id_idx").on(table.simperTypeId),
  ]
);

/**
 * A profile photo an employee sent from the phone, waiting for an admin to
 * check it against the SOP (D17 in apps/api/docs/design.md).
 *
 * Kept apart from `employees.photo_file_name` on purpose: that column is what
 * every wall, the ID card and the integration API read, so a photo that has
 * not been verified cannot reach any of them. Approving a submission is what
 * writes it there.
 *
 * At most one row is `pending` per employee (a new upload replaces it). The
 * rows stay as the audit trail; the file of a rejected or replaced submission
 * is deleted, the approved one becomes the official photo.
 */
export const employeePhotoSubmissions = pgTable(
  "employee_photo_submissions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => employees.id, { onDelete: "cascade" }),
    /** Generated by the upload handler; the bytes live under `PHOTO_DIR`. */
    fileName: text("file_name").notNull(),
    status: photoSubmissionStatus("status").notNull().default("pending"),
    rejectReason: text("reject_reason"),
    submittedAt: timestamp("submitted_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    reviewedBy: uuid("reviewed_by").references(() => users.id, {
      onDelete: "set null",
    }),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
  },
  (table) => [
    uniqueIndex("employee_photo_submissions_one_pending_idx")
      .on(table.employeeId)
      .where(sql`${table.status} = 'pending'`),
    index("employee_photo_submissions_status_idx").on(
      table.status,
      table.submittedAt
    ),
    // "The latest of this person" runs on every profile read, and the
    // `ON DELETE CASCADE` from `employees` needs the column indexed whatever
    // the status: the partial index above holds only the pending rows.
    index("employee_photo_submissions_employee_idx").on(
      table.employeeId,
      table.submittedAt.desc()
    ),
  ]
);

/**
 * Which units a person may operate (design D4).
 *
 * The static port kept these as an array of strings while `units.simper_code_id`
 * was already a uuid, so matching the two meant comparing a name with a key —
 * and a mistyped code produced no error at all, only a spare who never matches
 * any unit. The symptom is an idle machine at the start of a shift, which is
 * precisely the failure this product exists to prevent.
 *
 * Composite primary key rather than an `id` of its own: a second row for the
 * same pair means nothing, and refusing it in the schema is cheaper than
 * refusing it in every writer. `cascade` to the employee because the assignment
 * is part of the person's record; `restrict` to the catalogue, like everywhere
 * else.
 */
export const employeeSkills = pgTable(
  "employee_skills",
  {
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => employees.id, { onDelete: "cascade" }),
    simperCodeId: uuid("simper_code_id")
      .notNull()
      .references(() => simperCodes.id, { onDelete: "restrict" }),
  },
  (table) => [
    primaryKey({ columns: [table.employeeId, table.simperCodeId] }),
    index("employee_skills_simper_code_id_idx").on(table.simperCodeId),
  ]
);

/* --------------------------------------------------------------- roster */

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
 * One operator's points for one shift — the Peringkat Operator ledger (owner,
 * 2026-10-31).
 *
 * Settled, not derived on read, because the audit it is scored from reads the
 * PLAN and the register *as they stand now*: a leaderboard computed on every
 * request would rescore last month whenever somebody edits the PLAN. So a
 * shift is scored once, when the next one starts (`modules/points/service.ts`), and
 * what it was is kept here.
 *
 * Every rostered operator in the shift's pool gets a row, zero or negative
 * included — the streak runs from one row to the next, and a missing row would
 * read as a shift that never happened.
 *
 * The NIK, name and department are copied as they were at settle time, like
 * the board's own formation copy: the leaderboard of a past month must not
 * move because somebody changed department since. The unit type is the one
 * the points are credited to — the unit operated, or for a shift with no seat
 * the operator's standing unit; null when there was neither.
 */
export const operatorPoints = pgTable(
  "operator_points",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** The board's date: a night shift is filed under the date it began. */
    date: date("date").notNull(),
    shift: shiftKind("shift").notNull(),
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => employees.id, { onDelete: "cascade" }),
    nik: text("nik").notNull(),
    name: text("name").notNull(),
    departmentId: uuid("department_id").references(() => departments.id, {
      onDelete: "set null",
    }),
    unitTypeId: uuid("unit_type_id").references(() => unitTypes.id, {
      onDelete: "restrict",
    }),
    unitCode: text("unit_code"),
    outcome: pointOutcome("outcome").notNull(),
    base: integer("base").notNull(),
    onTime: integer("on_time").notNull(),
    sleep: integer("sleep").notNull(),
    streakBonus: integer("streak_bonus").notNull(),
    total: integer("total").notNull(),
    /** The run of counted shifts after this one; the next shift starts here. */
    streak: integer("streak").notNull(),
    /** Tapped in for the shift, on time or late: the attendance column. */
    attended: boolean("attended").notNull().default(false),
    /** savera's sleep minutes for the date, as scored; null with no reading. */
    sleepMinutes: integer("sleep_minutes"),
    settledAt: timestamp("settled_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("operator_points_date_shift_employee_idx").on(
      table.date,
      table.shift,
      table.employeeId
    ),
    /** The previous shift's streak, per person. */
    index("operator_points_employee_date_idx").on(table.employeeId, table.date),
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

/* --------------------------------------------------------- display content */

/**
 * The master ticker list. `color` is plain text rather than a Postgres enum for
 * the same reason `menu_slug` is: it is validated against `RUNTEXT_COLORS` at
 * the API boundary, so recolouring the palette stays a code change rather than
 * a migration.
 */
export const runTexts = pgTable("run_texts", {
  id: uuid("id").primaryKey().defaultRandom(),
  text: text("text").notNull(),
  color: text("color").notNull(),
  /**
   * What this line is, which decides where it may appear.
   *
   * `general` by default, and the default is what every existing row becomes:
   * the ticker carried announcements long before a ticket wanted any of them,
   * so a row that has never been classified belongs on the wall alone. An
   * administrator promotes one to `hazard` or `safety` deliberately, and that
   * is the act that puts it on paper.
   */
  kind: runTextKind("kind").notNull().default("general"),
  active: boolean("active").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

/**
 * A device's own texts. Having any at all is what overrides the master list;
 * having none is what falls back to it (design D8) — so these rows carry no
 * `active` flag, because deactivating the last one would be indistinguishable
 * from deleting it and the fallback rule would read two ways.
 */
export const deviceRunTexts = pgTable(
  "device_run_texts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    deviceId: text("device_id")
      .notNull()
      .references(() => devices.id, { onDelete: "cascade" }),
    text: text("text").notNull(),
    color: text("color").notNull(),
    ord: integer("ord").notNull().default(0),
  },
  (table) => [index("device_run_texts_device_id_idx").on(table.deviceId)]
);

/**
 * Sound metadata. The bytes live on the API's filesystem under `SOUND_DIR` and
 * are streamed with `Bun.file` (design D7); `file_name` is generated by the
 * upload handler, never taken from the client, so a name carrying `../` cannot
 * reach the storage path.
 */
export const sounds = pgTable("sounds", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  fileName: text("file_name").notNull(),
  mimeType: text("mime_type").notNull(),
  sizeBytes: integer("size_bytes").notNull(),
  active: boolean("active").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

/* ---------------------------------------------------------- mobile releases */

/**
 * A build of the sideloaded app, uploaded from Setting → Versi Android (owner,
 * 2026-12-05). The version check and the download are answered from here.
 *
 * `version_code`, `version_name` and `package_name` are read from the APK's
 * own manifest, never typed. The newest active release is the one offered;
 * the newest active `mandatory` one is the minimum below which the app
 * refuses to run. `active = false` is a withdrawn release: it stops being
 * offered or served, and the offer falls back to the one before it.
 *
 * The APK lives on disk under `APK_DIR`; `file_name` is generated.
 */
export const mobileReleases = pgTable(
  "mobile_releases",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    platform: pushPlatform("platform").notNull(),
    versionCode: integer("version_code").notNull(),
    versionName: text("version_name").notNull(),
    packageName: text("package_name").notNull(),
    /** Null once the APK was deleted to free the disk. The row stays, so its
     *  build number is never reused by a later upload. */
    fileName: text("file_name"),
    sizeBytes: integer("size_bytes").notNull(),
    /** Hex SHA-256 of the APK, for the phone to check what it downloaded. */
    sha256: text("sha256").notNull(),
    mandatory: boolean("mandatory").notNull().default(false),
    notes: text("notes"),
    active: boolean("active").notNull().default(true),
    createdBy: uuid("created_by").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("mobile_releases_platform_code_idx").on(
      table.platform,
      table.versionCode
    ),
    // An offered release must be downloadable: only a withdrawn one may lose
    // its file. Held here, not only in the routes, so no race between a
    // restore and a delete can leave the phones a link that 404s.
    check(
      "mobile_releases_active_has_file",
      sql`not ${table.active} or ${table.fileName} is not null`
    ),
    check(
      "mobile_releases_version_code_positive",
      sql`${table.versionCode} > 0`
    ),
  ]
);

/* ------------------------------------------------------ allocation schedule */

/**
 * The morning schedule (design D9). `at` is a time of day rather than a
 * timestamp: a stage recurs every day, and storing an instant would make
 * "05:20" a fact about one particular morning.
 */
export const timelineStages = pgTable(
  "timeline_stages",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    at: time("at").notNull(),
    action: timelineAction("action").notNull(),
    /**
     * Played around this stage — see `soundOffsetMinutes` — or null for a
     * silent one (owner, 2026-09-23). `set null` rather than `restrict`: deleting a sound is a
     * master-data decision, and it should silence the stages that used it
     * rather than being refused by them.
     */
    soundId: uuid("sound_id").references(() => sounds.id, {
      onDelete: "set null",
    }),
    /**
     * When the sound plays, in minutes from `at` — negative before, positive
     * after, 0 on the minute — within `SOUND_OFFSET_MIN`..`MAX` (owner,
     * 2026-10-10). Defaults to the two minutes before that every stage played
     * at until the offset could be chosen, so existing stages do not move.
     * Kept when the sound is cleared: it is the stage's setting, not the
     * sound's.
     */
    soundOffsetMinutes: integer("sound_offset_minutes")
      .notNull()
      .default(DEFAULT_SOUND_OFFSET),
    /**
     * Which half of the day this stage governs.
     *
     * The schedule used to be the morning's alone, so the shift was implicit in
     * the clock. Now that FTW and fingerprint are required on both shifts, two
     * rows can carry the same action twelve hours apart, and the reader that
     * asks "when is the finger-in deadline for the night shift" needs an answer
     * that does not depend on comparing times and guessing.
     *
     * Nullable, and null means "neither in particular" — the `other` markers an
     * operator adds govern no shift and should not have to claim one.
     */
    shift: shiftKind("shift"),
    active: boolean("active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    check(
      "timeline_stages_sound_offset_range",
      sql`${table.soundOffsetMinutes} between ${sql.raw(String(SOUND_OFFSET_MIN))} and ${sql.raw(String(SOUND_OFFSET_MAX))}`
    ),
  ]
);

/* ------------------------------------------------------- actual allocation */

/**
 * One shift's board: who actually took each unit, as the engine resolved it.
 *
 * PLAN holds the standing pairings; this holds what became of them on one
 * date, for one shift, once readiness was known. One document per date × shift
 * — regenerating replaces its slots rather than accumulating a second opinion
 * about the same morning.
 *
 * The board is **never frozen** (owner, 2026-08-29): Manpower keeps editing it
 * so the shift can be adjusted for whatever the day brings, and no history is
 * kept of those edits. A later edit therefore overwrites what the engine
 * decided, deliberately — see `docs/known-issues.md`.
 */
export const fleetActualDocuments = pgTable(
  "fleet_actual_documents",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    date: date("date").notNull(),
    shift: shiftKind("shift").notNull(),
    /** When the engine last built it — not when a person last edited it. */
    generatedAt: timestamp("generated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    /** The spare pool's ride, copied from Fleet Setting when built. */
    spareArea: text("spare_area"),
    spareBusCodes: text("spare_bus_codes")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
  },
  (table) => [
    uniqueIndex("fleet_actual_documents_date_shift_idx").on(
      table.date,
      table.shift
    ),
  ]
);

/**
 * The formations of one board, copied from Fleet Setting when it was built.
 *
 * A copy, not a reference, and that is the whole point of the table. Fleet
 * Setting describes *today* — a panel is opened, worked and abandoned within
 * days, and admins reshuffle formations between shifts. A board describes one
 * shift that has already happened. Reading the second through the first made
 * the board lie twice over: a formation since deleted took its units off the
 * TV entirely, and a digger reused in a new formation silently relabelled an
 * old board with today's work area — a board that reads as correct and is not.
 *
 * So the leader code and the work area are stored here as text, the same way
 * `fleet_actual_slots` already stores the tap it decided by. `source_fleet_id`
 * is a breadcrumb only — `set null` on delete, because the live formation
 * going away must not take the record of the shift with it.
 *
 * A board also carries **one support group**, holding the units that work
 * without a formation. It is a row here like any other so the board groups and
 * stores them the same way, distinguished by `kind`: `leader_code` is null on
 * it, because a support group has no leader and no single area.
 *
 * Unique on (`document_id`, `leader_code`): a unit leads at most one fleet, so
 * its code names the formation within a board without depending on an id that
 * may no longer exist. Null sorts outside a unique index in Postgres, which is
 * what lets the one support row coexist with it.
 */
export const fleetActualFleets = pgTable(
  "fleet_actual_fleets",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    documentId: uuid("document_id")
      .notNull()
      .references(() => fleetActualDocuments.id, { onDelete: "cascade" }),
    /** Which live formation this was copied from, while it still exists. */
    sourceFleetId: uuid("source_fleet_id").references(() => fleets.id, {
      onDelete: "set null",
    }),
    kind: boardGroupKind("kind").notNull().default("fleet"),
    /** Null on the support group, which has no leader. */
    leaderCode: text("leader_code"),
    /** Null on the support group, whose units work in different places. */
    workArea: text("work_area"),
  },
  (table) => [
    uniqueIndex("fleet_actual_fleets_document_leader_idx").on(
      table.documentId,
      table.leaderCode
    ),
    index("fleet_actual_fleets_document_id_idx").on(table.documentId),
  ]
);

/**
 * One unit's line on the board.
 *
 * `employee_id` is nullable and **null is the point**: a unit nobody could be
 * found for is exactly what this board exists to surface, and a board that
 * simply omitted it would report a quiet success. `source` says how the
 * operator got there — the standing plan, the spare pool, or a person
 * overriding the engine — so "the engine placed nobody here and a supervisor
 * fixed it" stays distinguishable from "the engine placed them".
 *
 * `tapped_at` is the fingerprint moment the FCFS order was decided by, kept so
 * a placement can be explained after the fact rather than only asserted.
 */
export const fleetActualSlots = pgTable(
  "fleet_actual_slots",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    documentId: uuid("document_id")
      .notNull()
      .references(() => fleetActualDocuments.id, { onDelete: "cascade" }),
    unitId: uuid("unit_id")
      .notNull()
      .references(() => units.id, { onDelete: "restrict" }),
    employeeId: uuid("employee_id").references(() => employees.id, {
      onDelete: "restrict",
    }),
    /**
     * The formation this unit was in *on this board*, as copied at generate
     * time. Nullable because boards built before the snapshot existed have no
     * copy to point at, and because nothing guarantees a future unit is in a
     * formation at all.
     */
    boardFleetId: uuid("board_fleet_id").references(
      () => fleetActualFleets.id,
      { onDelete: "cascade" }
    ),
    /**
     * Where this unit was working, as it stood at generate time.
     *
     * On the slot for the same reason `units.work_area` exists at all: a
     * location is a fact about a unit. A formation's members all carry their
     * leader's, so the group above holds it too and the two agree; the support
     * group has no single area, and without this column each of its units'
     * whereabouts was simply not recorded — 59 machines on the owner's first
     * board with nowhere to say where they spent the shift.
     */
    workArea: text("work_area"),
    /**
     * The bus or manhaul this unit's crew rode, as it stood at generate time.
     *
     * On the slot rather than on the group because transport is a fact about a
     * unit, and two units of one formation may ride different vehicles. Text,
     * and copied, for the same reason the formation above is.
     */
    transportCode: text("transport_code"),
    source: actualSlotSource("source"),
    /** "HH:MM:SS", site-local — the tap, not an instant on our clock. */
    tappedAt: time("tapped_at"),
  },
  (table) => [
    /** One line per unit per board. */
    uniqueIndex("fleet_actual_slots_document_unit_idx").on(
      table.documentId,
      table.unitId
    ),
    /**
     * A person drives one unit per shift. Partial, because the vacancies are
     * many and all of them are null — a total unique index would allow exactly
     * one empty unit per board.
     */
    uniqueIndex("fleet_actual_slots_document_employee_idx")
      .on(table.documentId, table.employeeId)
      .where(sql`${table.employeeId} is not null`),
    index("fleet_actual_slots_document_id_idx").on(table.documentId),
  ]
);

/* ------------------------------------------------------ readiness snapshots */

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

export type RoleRow = typeof roles.$inferSelect;
export type RolePermissionRow = typeof rolePermissions.$inferSelect;
export type UserRow = typeof users.$inferSelect;
export type DeviceRow = typeof devices.$inferSelect;
export type FingerprintMachineRow = typeof fingerprintMachines.$inferSelect;
export type PrinterRow = typeof printers.$inferSelect;
export type TicketRow = typeof tickets.$inferSelect;
export type FleetPlacementRow = typeof fleetPlacements.$inferSelect;

export type UnitTypeRow = typeof unitTypes.$inferSelect;
export type UnitModelRow = typeof unitModels.$inferSelect;
export type UnitBrandRow = typeof unitBrands.$inferSelect;
export type MessRow = typeof mess.$inferSelect;
export type UnitClassRow = typeof unitClasses.$inferSelect;
export type SimperTypeRow = typeof simperTypes.$inferSelect;
export type SimperCodeRow = typeof simperCodes.$inferSelect;
export type DepartmentRow = typeof departments.$inferSelect;
export type CompanyRow = typeof companies.$inferSelect;
export type PositionRow = typeof positions.$inferSelect;
export type UnitRow = typeof units.$inferSelect;
export type EmployeeRow = typeof employees.$inferSelect;
export type EmployeeSkillRow = typeof employeeSkills.$inferSelect;
export type BusScheduleRow = typeof busSchedules.$inferSelect;
export type RunTextRow = typeof runTexts.$inferSelect;
export type DeviceRunTextRow = typeof deviceRunTexts.$inferSelect;
export type SoundRow = typeof sounds.$inferSelect;
export type MobileReleaseRow = typeof mobileReleases.$inferSelect;
export type TimelineStageRow = typeof timelineStages.$inferSelect;
export type FtwReadingRow = typeof ftwReadings.$inferSelect;
export type FingerReadingRow = typeof fingerReadings.$inferSelect;
export type RosterDocumentRow = typeof rosterDocuments.$inferSelect;
export type RosterDayRow = typeof rosterDays.$inferSelect;
export type RosterRevisionRow = typeof rosterRevisions.$inferSelect;
export type RosterRevisionItemRow = typeof rosterRevisionItems.$inferSelect;
export type OperatorPointsRow = typeof operatorPoints.$inferSelect;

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
/** What became of a ticket: sent to paper, refused, or only rendered. */
export const ticketStatus = pgEnum("ticket_status", [
  "printed",
  "failed",
  "dry",
]);

/**
 * One ticket, and whether it reached paper.
 *
 * Kept because a slip that failed to print is the only kind nobody can see:
 * the tap is recorded, the person walks away, and without a row here the
 * failure exists only in a log. This is what the reprint button reads.
 *
 * **Unique on the contents.** A repeat tap prints only when something changed —
 * a unit that is now filled, say — so the same person, day, shift and content
 * is one ticket however many times they tap. That is the whole dedup rule, held
 * by the database rather than by a timer, because "the same ticket" is a fact
 * about what it says, not about how long ago it said it.
 */
export const tickets = pgTable(
  "tickets",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    nik: text("nik").notNull(),
    date: date("date").notNull(),
    shift: shiftKind("shift").notNull(),
    /** The booth they tapped at, and the printer it is paired with. */
    ip: text("ip").notNull(),
    printerId: uuid("printer_id").references(() => printers.id, {
      onDelete: "set null",
    }),
    status: ticketStatus("status").notNull(),
    /** Of the printed fields — the dedup key, not of the bytes. */
    contentHash: text("content_hash").notNull(),
    /** The slip as text, so a failure can be read without a printer. */
    preview: text("preview").notNull(),
    /**
     * The fields the slip was built from.
     *
     * Kept so a reprint reproduces the slip that failed, rather than a fresh
     * one built from an allocation that may have moved since. The paper a
     * person is handed after a jam should be the paper they were owed.
     */
    fields: jsonb("fields").notNull(),
    attempts: integer("attempts").notNull().default(0),
    /** Why the last attempt failed, verbatim. Null once it printed. */
    lastError: text("last_error"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    printedAt: timestamp("printed_at", { withTimezone: true }),
  },
  (table) => [
    uniqueIndex("tickets_person_content_idx").on(
      table.nik,
      table.date,
      table.shift,
      table.contentHash
    ),
    index("tickets_date_shift_idx").on(table.date, table.shift),
    // The printer filter, and the SET NULL a printer's delete runs.
    index("tickets_printer_id_idx").on(table.printerId),
  ]
);

/**
 * Every placement a person made by hand, and what they were warned about.
 *
 * The board records *that* somebody was placed by hand — `source = manual` —
 * and until now nothing recorded who did it, when, or what the screen told them
 * before they did. That gap was acceptable while an override only meant
 * disagreeing with the engine about lateness. It stopped being acceptable when
 * the owner allowed an admin to place somebody who failed fit-to-work, on the
 * condition that it is recorded (owner, 2026-09-13): a fatigue rule overridden
 * with nobody's name against it is not an override, it is an erasure.
 *
 * Append-only by use. Nothing deletes from here, and a slot edited five times
 * leaves five rows — the history is the point.
 */
export const fleetPlacements = pgTable(
  "fleet_placements",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    documentId: uuid("document_id")
      .notNull()
      .references(() => fleetActualDocuments.id, { onDelete: "cascade" }),
    unitId: uuid("unit_id")
      .notNull()
      .references(() => units.id, { onDelete: "cascade" }),
    /** Null when the slot was cleared — a vacancy is a placement decision. */
    employeeId: uuid("employee_id").references(() => employees.id, {
      onDelete: "set null",
    }),
    placedBy: uuid("placed_by").references(() => users.id, {
      onDelete: "set null",
    }),
    /** The name as it was then, so a deleted account still answers "who". */
    placedByName: text("placed_by_name").notNull(),
    /** The verdicts at the moment of the placement, not as they read later. */
    ftwVerdict: text("ftw_verdict"),
    fingerVerdict: text("finger_verdict"),
    /**
     * Whether a warning was shown and dismissed to make this placement.
     *
     * True only where the screen refused until somebody confirmed — today that
     * is a failed or missing FTW on a unit that asks for one.
     */
    overrode: boolean("overrode").notNull().default(false),
    placedAt: timestamp("placed_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("fleet_placements_document_idx").on(table.documentId),
    index("fleet_placements_employee_idx").on(table.employeeId),
  ]
);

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
