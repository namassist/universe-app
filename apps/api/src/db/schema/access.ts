/**
 * Identity & access: roles and their grants, accounts, the walls' own
 * principals and the services that read from Universe.
 */
import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  date,
  index,
  integer,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import {
  ACCESS_MODES,
  CARD_LAYOUTS,
  DEVICE_KINDS,
  DISPLAY_LAYOUTS,
  DISPLAY_SUBJECTS,
  SCOPES,
  SLIDE_GRIDS,
} from "@universe/contracts";

// Enum values come from contracts so db, API schema, and client cannot drift.
export const scope = pgEnum("scope", SCOPES);
export const accessMode = pgEnum("access_mode", ACCESS_MODES);
export const deviceKind = pgEnum("device_kind", DEVICE_KINDS);
export const displayLayout = pgEnum("display_layout", DISPLAY_LAYOUTS);
export const cardLayout = pgEnum("card_layout", CARD_LAYOUTS);

export const slideGrid = pgEnum("slide_grid", SLIDE_GRIDS);
export const displaySubject = pgEnum("display_subject", DISPLAY_SUBJECTS);

/**
 * Roles are runtime data — the User Management screen creates, edits, and
 * deletes them. `locked` marks the bootstrap superadmin role, which must
 * survive any amount of misconfiguration.
 */
export const roles = pgTable("roles", {
  id: uuid("id").primaryKey().defaultRandom(),
  /**
   * Which seeded role this is, whatever it is named now: the seed and account
   * provisioning find their roles by it. Only the seed writes it; a role an
   * administrator made has none.
   */
  key: text("key").unique(),
  /** Derived from the name, and rewritten with it on a rename. */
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

export type RoleRow = typeof roles.$inferSelect;
export type RolePermissionRow = typeof rolePermissions.$inferSelect;
export type UserRow = typeof users.$inferSelect;
export type DeviceRow = typeof devices.$inferSelect;
