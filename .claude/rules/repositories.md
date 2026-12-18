---
paths:
  - "apps/api/**"
---

# Rule: Repositories (`src/libs/repositories/*.repository.ts`)

Repositories are the **only** layer that talks to Drizzle directly. Services consume them; route
handlers never import `db` for queries (`universe-api/no-db-in-controller` fails the lint on it for
new code; ADR-0016), and never import a repository
(`universe-api/no-repository-in-controller`).

Examples below use the name `Role`.

The transaction type is `Transaction` from `src/db/index.ts`. There is no soft delete, so no `deleted_at` filter and no `findLive...`; reads join explicitly. A repository throws no refusal and imports no `@errors` for a business rule. The allow-lists are exported for `schema.ts` (`validation.md` points here for it).

## Shape — factory function

A repository is a function that returns an object of methods. **Do not** export a class, singleton, or
top-level method bag.

```ts
import { eq } from "drizzle-orm";

import { db, schema, type Transaction } from "../../db/index";

export const UserRepository = () => {
  const dbInstance = db;
  return {
    db: dbInstance,
    getDb: (tx?: Transaction) => tx || dbInstance,

    findByEmail: async (email: string): Promise<UserForAuth | null> => {
      const result = await dbInstance
        .select()
        .from(schema.users)
        .where(eq(schema.users.email, email))
        .limit(1);
      return result[0] || null;
    },
  };
};
```

`UserForAuth` is a row type in `@types`; `src/db/index.ts` exports row types such
as `UserRow` and `RoleRow` for a repository to return or narrow. A repository file lives in
`src/libs/repositories/` and reaches `src/db/index.ts` by relative path (the db has no alias).

Callers invoke the factory each time: `await UserRepository().findByEmail(email)`. Don't
`const repo = UserRepository()` at module scope — the factory pattern exists so future overrides stay
possible.

## Transaction support

Every mutating method (and read methods that participate in a transaction) accepts an optional
`tx?: Transaction` and resolves the active connection at the top:

```ts
update: async (
  id: string,
  data: UserUpdate,
  tx?: Transaction
): Promise<void> => {
  const database = tx || dbInstance;
  await database
    .update(schema.users)
    .set({ ...data, updatedAt: new Date() })
    .where(eq(schema.users.id, id));
};
```

`Transaction` is exported from `src/db/index.ts`: it is `Parameters<Parameters<typeof db.transaction>[0]>[0]`,
the handle `db.transaction` hands its callback. The convention is `const database = tx || dbInstance`
at the top of the method, then use `database` throughout. The `updatedAt` stamp is the writer's job on
the changes the column's comment says count (`schema.md`); there is no `$onUpdate`.

The repository never opens the transaction; the service does ([services.md](./services.md)).

## Queries

- Use Drizzle's typed query builder: `select().from(...)` with explicit
  `innerJoin` / `leftJoin`, not `db.query.*` (`schema.md` says when that would change).
- Compose `WHERE` clauses incrementally with `and(...)`, `or(...)`, `eq`, `ilike`, `isNull`, `exists`
  — keep a single `SQL | undefined` accumulator.
- **No soft delete.** Our schema has no `deleted_at` (`schema.md`): a row is deactivated (`active = false`), revoked or withdrawn, and a read that must
  exclude those filters that column, not a timestamp. Don't add `deleted_at` filtering to a
  repository.
- **Datatable reads**: read pagination/search/sort from `DatatableType` (from `@types`).
  Default to `defaultSort` and `desc`. Never trust
  `queryParam.sort` or `queryParam.filter` directly — every list repository declares two allow-lists
  at **module scope** and exports both:

  ```ts
  /* Keys are the API-facing sort names (camelCase, aligned with the shared
     defaultSort constant); values are the Drizzle columns they map onto. */
  const roleOrderableColumns = {
    id: schema.roles.id,
    name: schema.roles.name,
    createdAt: schema.roles.createdAt,
    updatedAt: schema.roles.updatedAt,
  };

  export const roleSortableFields = Object.keys(roleOrderableColumns);
  export const roleFilterableFields = ["name"];
  ```

  `findAll` then calls `DatatableToolkit.assertFilterKeys(filter, roleFilterableFields)` before
  building the `WHERE`, and `DatatableToolkit.parseSort(roleOrderableColumns, orderBy)` for the
  `ORDER BY`. Both **throw** `BadRequestError` on an unrecognised value (the refusal is in
  [errors-and-responses.md](./errors-and-responses.md)).

  The exports exist so the module's `schema.ts` can document the same lists through
  `datatableQueryParams({ sortFields, filterFields })` — see [validation.md](./validation.md), which
  owns that call. Passing anything other than the repository's own exports there re-opens the drift
  this is designed to prevent.

  **The keys are camelCase on purpose**, the same as our Drizzle keys (`schema.roles.createdAt`, `schema.md`), so the map is key to same-named column. `defaultSort` is `"createdAt"`, so a map keyed `created_at`
  would never match the default — every unsorted request would be rejected, or silently reordered if
  the rejection is ever softened. Keep the map keys and `defaultSort` in the same vocabulary.

  **Enum-typed filter keys carry their values.** An entry in `<entity>FilterableFields` may be a plain
  key string or `{ field, enum }`, and a sibling `<entity>FilterExample` supplies samples for the
  rest:

  ```ts
  export const roleFilterableFields: FilterField[] = [
    { field: "scope", enum: [...SCOPES] },
    "name",
  ];

  export const roleFilterExample: Record<string, string> = {
    name: "pengawas",
  };
  ```

  One array drives three things: the key-set check
  (`DatatableToolkit.assertFilterKeys(filter, filterFieldNames(...))`), the enum-range check
  (`DatatableToolkit.assertFilterEnums(filter, ...)`), and the documentation rendering — an enum key
  becomes a dropdown, every other key shows its sample. Pass the constant from
  `@universe/contracts` (`SCOPES`, `ACCESS_MODES`) rather than restating the members, so a new enum
  value updates validation and docs together; the constant is also what `pgEnum` reads (`schema.md`).

  **Filter values stay strings.** `DatatableToolkit.parseFilter` does not coerce them; only the
  repository knows whether a value is a scalar, a comma-separated list, or a `start,end` range. Split
  with `DatatableToolkit.filterValues(value)` and use `inArray(...)` for multi-value keys.

- **Counts**: use `database.$count(table, whereCondition)` alongside the paged select — run both
  inside `Promise.all([...])`.
- **Returning**: paginated reads return `PaginationResponse<T>` from `@types`, the
  envelope's `{ data, meta }` of `errors-and-responses.md`. Detail/list item DTOs (`RoleList`,
  `RoleDetail`) are in `@types` too — define a new one there if the shape differs.

## Read methods return `null`, they do not throw

A read that finds nothing resolves to `null`. The **service** turns that into `NotFoundError` — see
[services-crud.md](./services-crud.md). This is what lets one repository method serve a 404 in one
caller and a silent skip in another.

```ts
findById: async (id: string, tx?: Transaction) => {
  const database = tx || dbInstance;

  const [role] = await database
    .select()
    .from(schema.roles)
    .where(eq(schema.roles.id, id))
    .limit(1);

  return role || null;
},
```

Each entity exposes the lookups its service needs to run those checks:

| Method                                | For                                                          |
| ------------------------------------- | ------------------------------------------------------------ |
| `findById(id, tx?)`                   | the existence check on update / delete                       |
| `findBySlug(slug, excludeId?, tx?)`   | the uniqueness check on `role` (its unique column is `slug`) |
| `findByEmail(email, excludeId?, tx?)` | the uniqueness check on `user` (also `nik`, both unique)     |
| `findExistingBySlugs(slugs, tx?)`     | a create that takes a batch and needs every collision        |
| `getDetail(id, tx?)`                  | the detail shape, `null` when absent                         |

The table is the shape of the lookups, not a list of methods to create: add a lookup when a service needs it. `roles` is unique on `slug`, not `name`, so the lookup is `findBySlug`.

`excludeId` exists so an update does not collide with the record being updated. Pass it.

**A repository does not import `@errors` for a business rule.** The code and message belong to
whoever throws, and that is the service (`services-crud.md`). Do not move a check down into the repository.

The datatable guards are the repository's, and they throw `BadRequestError`:
`assertFilterKeys`, `assertFilterEnums`, `parseSort`, `filterDateRange` (all `DatatableToolkit`). Those validate the _query inputs_, not the domain.

## Filters come off the raw URL, not the validated query

`filter[<key>]=<value>` is the wire format (ADR-0013 yields to
it, see [validation.md](./validation.md)), and **Elysia never delivers it to the handler.** A route
that declares a `query` schema receives only the properties that schema names, and `filter[status]`
is not a valid property name — so the bracketed keys are stripped before validation runs. Elysia
does not fold them into a nested `filter` object either.

Two consequences, both load-bearing:

1. **`DatatableToolkit.parseFilter(query, request.url)` takes the URL** and reads the brackets from
   `new URL(url).searchParams`. The second argument is required precisely so a new list route
   cannot forget it — omitting it is a compile error, not a silently filter-less endpoint.
2. **The `filter` object in the query schema is documentation only.** It never receives a value, so
   it cannot validate one. Enum ranges and the key set are enforced in the repository
   (`assertFilterKeys` / `assertFilterEnums`), which is why an unknown key or a bad enum value is a
   **400** rather than a 422.

Do not "simplify" this by dropping the `url` argument and reading `query` alone. That is how
filtering silently stops working: `parseFilter` scanned `query` for keys starting
with `filter[`, the validated object never contained any, so `filter` was always `undefined` and no
`where` branch ever ran — on every list endpoint, with no error anywhere.

### Comma conventions per filter kind

A comma means different things depending on the key, so each key declares its `kind` and the
documentation says which:

| `kind`      | Comma means               | Matched with                                   |
| ----------- | ------------------------- | ---------------------------------------------- |
| `id`        | several ids               | `IN` — **never** a scalar equality             |
| `list`      | several arbitrary values  | `IN`                                           |
| `date`      | the two ends of a range   | `>= start-of-first-day AND <= end-of-last-day` |
| _(omitted)_ | nothing — a literal comma | as-is                                          |

```ts
export const userFilterableFields: FilterField[] = [
  { field: "active", enum: ["true", "false"] },
  "name",
  { field: "roleId", kind: "id" },
  { field: "createdAt", kind: "date" },
];
```

**Every id-ish key is `kind: "id"` and splits.** Assigning a raw value to a scalar is wrong even when
a single id is the common case — it silently makes multi-value input match nothing:

```ts
// WRONG — one id only, and a comma-separated value matches no row at all
eq(schema.userRoles.roleId, filter.roleId as string);

// RIGHT
inArray(schema.userRoles.roleId, DatatableToolkit.filterValues(filter.roleId));
```

**Date keys go through `DatatableToolkit.filterDateRange(value, key)`**, which returns an inclusive
`{ from, to }`. A single date matches **that whole day** — these are timestamp columns, so an
equality match on a bare date would almost never hit a row. The helper rejects an unparseable date, a
reversed range, and more than two parts with a 400; left unchecked those become `Invalid Date` and
surface as a 500 or silently match nothing.

Do not hand-roll `new Date(...)` per repository. The helper resolves a bare `YYYY-MM-DD` and the relative date presets against the site's clock (ADR-0013's 2026-12-14 amendment), never the host's.

## What repositories should NOT do

- **No business rules, and that includes existence and uniqueness.** A read returns `null`; the
  service decides whether that is a 404. Do not `throw new NotFoundError(...)` for a missing row and
  do not check uniqueness before a write — both belong to the service
  ([services-crud.md](./services-crud.md)).
- No cache reads/writes. Caching is the service's job (or the `auth` plugin's).
- No password hashing / token minting / file or mail work. Repositories only own SQL. (Files never go
  through Postgres either; `database.md`.)
- No cross-table orchestration that requires a transaction the caller didn't supply — if you need a
  transaction, accept `tx` and let the caller open it.
- No import of a module. Nothing in `libs/` imports a module (`shared-code.md`).
- No `error.code` checks. A unique or foreign-key violation is detected with `isUniqueViolation` /
  `isForeignKeyViolation` (`src/db/index.ts`) in the **service** that translates it
  (`database.md`); the repository lets it propagate.

## File layout

- One repository per file: `<entity>.repository.ts`.
- Re-export from `src/libs/repositories/index.ts` so consumers
  `import { UserRepository } from "@repositories"`. Never import via relative path from outside
  `libs/repositories/`, and re-export the allow-lists (`roleSortableFields`,
  `roleFilterableFields`) from the barrel too, since `schema.ts` imports them from `@repositories`.
- **Extend before creating.** A query two modules need goes into the existing repository for that
  entity (`shared-code.md`), not a second repository per query.

## Checklist

- [ ] The repository is a factory function in `src/libs/repositories/<entity>.repository.ts`,
      re-exported from `index.ts`.
- [ ] No class, no module-scope instance; callers invoke the factory each time.
- [ ] Every mutating method accepts `tx?: Transaction` and uses `const database = tx || dbInstance`.
- [ ] The repository opens no transaction and throws no business refusal.
- [ ] Reads that find nothing return `null`.
- [ ] A list repository exports `<entity>SortableFields` and `<entity>FilterableFields` and enforces
      them with the toolkit; `schema.ts` uses those exports, not a hand-written array.
- [ ] Filter keys that take ids are `kind: "id"` and split with `filterValues`; dates go through
      `filterDateRange`.
- [ ] No `deleted_at` filter and no `error.code` read.
- [ ] Nothing is selected that a response must not carry (`passwordHash`, token hashes).
