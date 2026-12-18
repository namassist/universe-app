---
paths:
  - "apps/api/**"
---

# Rule: Drizzle schema (`src/db/`)

The schema is the source of truth for the database. `drizzle.config.ts` points `schema` at
`./src/db/schema.ts` and writes migrations to `./drizzle`. The orientation map of the tables is
`apps/api/docs/schema.md`; when it and the code disagree, the code wins.

**Not yet (lands in the refactor, #247).** Everything in this file that says "one file per
aggregate" and "the barrel" is the **target**. Today every table, enum and index is in one file,
`src/db/schema.ts` (about 2,600 lines), and `drizzle.config.ts` points at that file. Splitting it is
a task of the later refactor (#247), not of any feature change. Until then a new table goes into
`src/db/schema.ts`, in the section of its aggregate, and follows every other rule below. The legacy
file only shrinks; do not start a second schema file by hand outside that refactor.

**Differs from the reference: the folder.** The reference keeps the schema in
`src/libs/database/postgres/schema/` behind the `@database` alias. Ours is `src/db/` (the schema,
the client `db`, `Transaction`, `isUniqueViolation`, the seeds and the bootstrap script). `shared-code.md`
maps `src/db/` to `@database` as a target alias; it is **not yet** in `apps/api/tsconfig.json`, so
today it is imported by relative path (`../../db`).

## File and naming conventions

- Target: one file per aggregate — `src/db/schema/roles.ts`, `src/db/schema/fleet.ts`,
  `src/db/schema/roster.ts` — named for the aggregate, with no `.schema.ts` suffix. An aggregate is
  what `apps/api/docs/schema.md` groups under one heading ("Identity & access", "Fleet", "Roster",
  "Displays & schedule", ...). (Not yet: today the single `src/db/schema.ts`.)
- Closely-coupled tables share a file: `users`, `roles`, `rolePermissions` and `userRoles` belong to
  one aggregate, so they are one file with their enums.
- Table exports are **plain camelCase plurals with no suffix**: `users`, `roles`, `rolePermissions`,
  `userRoles`, `devices`. Do not add a `_table` suffix. The SQL name is snake_case
  (`pgTable("role_permissions", …)`).
- Column names are `snake_case` in the database and **camelCase in TypeScript**:
  `createdAt: timestamp("created_at", { withTimezone: true })`.
- Index and constraint names are `<table>_<columns>_idx` (`users_role_id_idx`,
  `user_roles_role_id_idx`), `<table>_<what>_idx` for a partial or expression index
  (`integration_clients_live_name_idx`), or `<table>_<rule>` for a check (`users_email_or_nik`).
  The name is given explicitly; do not leave it to Drizzle.

**Differs from the reference: column keys.** The reference writes the TypeScript key in snake_case
(`created_at: timestamp()`) and maps to camelCase in the repository. Ours write the key in camelCase
and the SQL name as the argument, so the row Drizzle returns is already camelCase and no mapping
step exists (`validation.md`).

## Enums — values in contracts, one `pgEnum`

A domain enum has one list of values, in `@universe/contracts`, and the database enum reads it:

```ts
// packages/contracts/src/access.ts
export const ACCESS_MODES = ["view", "manage"] as const;
export type AccessMode = (typeof ACCESS_MODES)[number];

// the schema file
export const accessMode = pgEnum("access_mode", ACCESS_MODES);
```

- `ACCESS_MODES` (`SCREAMING_CASE`) — the values, in `@universe/contracts`; the web and the API both
  import it.
- `accessMode` — the `pgEnum`, camelCase of the column's concept with no suffix, used in the table
  definition as `accessMode("mode").notNull()`.
- `AccessMode` — the derived type, used in service and repository signatures.
- The TypeBox schema reads the same constant (`AccessModeSchema = t.UnionEnum(ACCESS_MODES)`,
  `validation.md`), so the database, the API schema and the client cannot drift.

**Differs from the reference.** The reference keeps the values in the table file as a const object
(`UserStatus`), exports the `pgEnum` as `userStatusEnum` and the type as `UserStatusEnum`, and feeds
TypeBox with `t.Enum(UserStatus)`. Ours keep the values in `@universe/contracts` because the browser
needs them, so there is no const object in the schema file and the `pgEnum` has no `Enum` suffix
(`imports-and-naming.md`).

Adding a value means editing the contracts array **and** generating a migration, because Postgres
enums are real types. A column that is validated at the API boundary and changes with a code change
may be plain `text` instead of an enum (`role_permissions.menu_slug` is, validated against
`MENU_SLUGS`, so adding a menu is a code change plus a seed rather than a migration); say why in the
comment above the column.

## Standard columns

```ts
export const roles = pgTable("roles", {
  id: uuid("id").primaryKey().defaultRandom(),
  slug: text("slug").notNull().unique(),
  name: text("name").notNull(),
  scope: scope("scope").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});
```

- Primary key: `uuid("id").primaryKey().defaultRandom()`; a join table uses a composite
  `primaryKey({ columns: [...] })` (`role_permissions`, `user_roles`).
- `created_at`: `timestamp("created_at", { withTimezone: true }).notNull().defaultNow()`.
- Text columns are `text`, not `varchar`; length limits belong in the request schema
  (`validation.md`).
- Add an index for the columns queried together, and one on the **second** column of a composite key
  that is looked up on its own: the primary key of `user_roles` leads with `user_id`, so
  `user_roles_role_id_idx` serves "who holds this role" and the `restrict` check on `roles`.
- A uniqueness rule that applies to some rows only is a partial unique index, named for the rule:
  `integration_clients_live_name_idx` is unique on `lower(name)` where `revoked_at is null`, so a
  revoked client's name can be reused.
- A rule the columns can express is a `check(...)` (`users_email_or_nik`: a user has an email or a
  NIK), not only a route check.
- Use `clock_timestamp()` rather than `now()` as a default when two rows written in one transaction
  must still read in order (`fleet_plan_history.created_at`).

**Differs from the reference: `updated_at` has no `$onUpdate`.** The reference stamps `updated_at`
with `.$onUpdate(() => new Date())` on every table. Ours does not use `$onUpdate` anywhere. In our
tables `updated_at` is the key of a list order and means "when an admin last changed this record",
and it must not move for the system's own writes (a TV's heartbeat on `devices.last_seen_at`, a
person changing their own password on `users`). So the **writers stamp it explicitly**, only on the
changes that count, and the comment above the column says which. A new `updated_at` follows the same
rule: stamp it in the repository method that makes an admin change, and say in the comment what does
and does not count. Don't add `$onUpdate` to a table that already documents its own stamping.

**Differs from the reference: no soft delete.** The reference has a `deleted_at` column and a
"live" filter on every read. Our schema has no `deleted_at` and no soft-deleted table. A record that
must outlive its use is deactivated (`active = false`), revoked (`integration_clients.revoked_at`)
or withdrawn (`mobile_releases.active`), and a row that cannot be deleted says so in its comment.
A new table follows one of those; it does not add `deleted_at` (and a repository read does not
filter on one; see [repositories.md](./repositories.md)).

## Foreign keys and cascade

```ts
roleId: uuid("role_id")
  .notNull()
  .references(() => roles.id, { onDelete: "restrict" }),
```

**State the cascade behaviour deliberately on every foreign key** — our schema does, and the comment
says why. `cascade` when the child has no meaning without the parent (`role_permissions` and
`user_roles` die with their user or role row, `device_fleets` with its device); `restrict` when
deleting the parent must be refused because something still uses it (a role somebody holds, a unit
with history); `set null` when the child is a record that should survive its author
(`fleet_plan_history.actor_user_id`). A route that refuses a delete in that case reads the database's
refusal with `isForeignKeyViolation` from `src/db` rather than pre-counting
(see [errors-and-responses.md](./errors-and-responses.md) for the refusal itself).

A column that deliberately has **no** foreign key says so: `users.nik` carries none, because an
employee and an account have different lifetimes, and the comment above the column records the
decision. Do not leave a missing reference unexplained.

## Relations

**Differs from the reference.** The reference gives every table a sibling `<entity>Relations` export
so the relational query API (`db.query.users.findMany({ with: … })`) works. Ours has no
`relations()` export and no call of `db.query.*`: repositories join explicitly with
`db.select().from(...).innerJoin(...)`. So a new table does **not** need a relations export. If a
repository ever adopts the relational query API, its relations are added then, in the same file as
the table, and this section changes with it.

## Registration — the step that is easy to miss

Today a table is registered by being **exported from `src/db/schema.ts`**: `src/db/index.ts` does
`import * as schema from "./schema"` and passes it to `drizzle(client, { schema })`, and
`drizzle.config.ts` reads the same file. A table not exported from there is invisible to the client
and to `db:generate`.

Target, with the split (#247 — not yet): `src/db/schema/index.ts` is the barrel, and a new table needs
two things.

1. `export * from "./<aggregate>"` in the barrel, so the table is importable from `@database` and
   reaches `import * as schema`.
2. The barrel is what `drizzle.config.ts` points at (`schema: "./src/db/schema/index.ts"`), so
   `db:generate` sees the new file.

A table in a file the barrel does not export is invisible to both: the failure is a missing table in
the generated migration or a type error at the call site, not at the schema.

## Migrations

```
bun run db:generate                  # drizzle-kit generate — writes a new SQL file under drizzle/
bun run db:migrate                   # drizzle-kit migrate — applies pending migrations
NODE_ENV=test bun run db:migrate     # brings the test database up to the current schema
bun run db:seed                      # seeds the catalogues and the bootstrap account
```

- Migrations are made by drizzle-kit only: edit the schema, then `db:generate`, then `db:migrate`.
  The generated DDL and everything under `drizzle/meta/` stay as drizzle-kit wrote them. The one
  allowed addition to a generated `.sql` file is a data statement and the `--` comment that says
  why; that rule and its examples are in `database.md` (rule 9).
- Generate and review the SQL before applying it. Check for dropped columns, narrowed types, and
  anything that loses data.
- Never hand-edit a migration that has already been applied. Add a new one.
- Two tickets that each add a migration clash on the number; the fix is in `apps/api/AGENTS.md`
  ("Two branches add a migration with the same number").
- The test database is never the development one. `drizzle.config.ts` picks the store by the same
  rule as `src/env.ts` and refuses a missing or dev-named `TEST_DATABASE_URL`.
- Seeds live in `src/db/seed.ts` and `src/db/seed-master.ts`. Changing the permission catalogue
  (`MENU_SLUGS` and its modes in `@universe/contracts`) means editing the seed too, and every
  `auth` macro menu string must still match; see [authorization.md](./authorization.md).

**Differs from the reference: commands.** The reference uses `make db-generate`, `db-migrate`,
`reset` and `fresh`. We have no Makefile; the scripts are in `apps/api/package.json` (`db:generate`,
`db:migrate`, `db:seed`, `db:seed:fresh`, `db:bootstrap`). There is no `db-push` script and no one
should run `drizzle-kit push` by hand. `db:seed:fresh` is destructive; never against a shared
database.

**Differs from the reference: no token-table section.** The reference's single-use token tables
(`email_verifications`, `password_reset_tokens` with `expired_at` and `used_at`) have no counterpart
here: our schema has no email-verification or password-reset flow. The one table that holds a
credential, `integration_clients`, keeps only the sha256 of the token and its shown prefix, and
ends by date range (`valid_until`) or revoke stamp (`revoked_at`) rather than by single use. A new
table that holds a credential stores its hash, never the secret, and its section here is written
with the first such table.

## Don't

- Don't put a query in a schema file. Schema files declare tables, enums and indexes only.
- Don't add a table without exporting it (from `src/db/schema.ts` today; from the barrel after the
  split).
- Don't add an enum value in the table file alone: it goes in the contracts array, then a migration.
- Don't add a foreign key without stating its `onDelete`, and don't leave a missing key unexplained.
- Don't add `deleted_at`, or a soft-delete filter; the schema has none.
- Don't add `$onUpdate` to an `updated_at` that a list orders by; stamp it where an admin change
  happens.
- Don't hand-edit a generated migration's DDL or its `meta/` files, or one already applied.
- Don't store a secret in a column; store its hash.
