---
paths:
  - "apps/api/**"
---

# Rule: Repositories (`src/libs/repositories/*.repository.ts`)

Repositories are the **only** layer that talks to Drizzle directly. Services consume them; route
handlers never import `db` for queries (`universe-api/no-db-in-controller` fails the lint on it for
new code; ADR-0016), and never import a repository
(`universe-api/no-repository-in-controller`).

The `Role` examples are excerpts of `src/libs/repositories/role.repository.ts`, the repository of
the reference module (`src/modules/roles/`).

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
- **Datatable reads**: read paging, search, sort and filters from `DatatableType` (from `@types`).
  Never trust `queryParam.sort` or `queryParam.filter` directly. Every list repository declares
  its sort keys and its filters at **module scope** and exports them, with its default order:

  ```ts
  /* Keys are the API-facing sort names (camelCase). A column key is named after
     its column; an expression or a compound key is named for what it orders by. */
  const employeeOrderableColumns = {
    name: schema.employees.name,
    recent: [
      sql`(${schema.employees.status} <> 'nonaktif')`,
      schema.employees.updatedAt,
    ],
  };

  export const employeeSortableFields = Object.keys(employeeOrderableColumns);
  export const employeeDefaultSort: DefaultSort = {
    sort: "recent",
    direction: "desc",
  };
  export const employeeFilterableFields = DatatableToolkit.fieldsOf(
    EMPLOYEE_FILTER_SPEC,
    {
      department: { kind: "id" },
      status: { enum: EMPLOYEE_STATUSES },
    }
  );
  ```

  `findAll` then calls `DatatableToolkit.readFilters(queryParam.filter, employeeFilterableFields)`
  before building the `WHERE`, `DatatableToolkit.parseSort(employeeOrderableColumns, queryParam,
employeeDefaultSort, tieBreakers)` for the `ORDER BY`, and `DatatableToolkit.paging(queryParam)`
  for `LIMIT`/`OFFSET`. `readFilters` and `parseSort` **throw** `BadRequestError` on an unrecognised
  key or value (the refusal is in [errors-and-responses.md](./errors-and-responses.md)).

  The exports exist so the module's `schema.ts` can document the same lists through
  `datatableQueryParams({ sortFields, filterFields, defaultSort })` — see [validation.md](./validation.md), which
  owns that call. Passing anything other than the repository's own exports there re-opens the drift
  this is designed to prevent.

  **The default order is the list's own** (ADR-0012, amended 2026-12-18). A request with no `sort`
  reads in `<entity>DefaultSort`, which must be a key of the repository's own orderable map: a
  column, an SQL expression (a verdict's colour, a rank) or a compound key whose terms all point
  the key's direction. A list with no order of its own declares `{ sort: "createdAt", direction:
"desc" }`. The tie-breakers (a stable key such as name then id) always follow, whatever the sort,
  so equal rows never swap places between pages.

  **The filters come from `@universe/contracts`.** The screen's `<ENTITY>_FILTER_SPEC` declares each
  field's type (text, choice, set, date), its presets and its default; `DatatableToolkit.fieldsOf`
  turns it into the repository's `FilterField[]`, adding only what the API checks that the grammar
  cannot: `kind: "id"` (every value is a uuid, checked before any cast) and `enum` (the closed set
  a choice takes; pass the contracts constant, which is also what `pgEnum` reads, `schema.md`). Do
  not restate the keys. A sibling `<entity>FilterExample` supplies a sample per key for `/docs`,
  and an optional `<entity>FilterNote` a sentence per key where the type does not say enough.

  One array drives three things: the key-set check, the value check, and the documentation
  rendering. The pills, the allow-list and `/docs` read the same declaration.

  **Filter values carry their operator.** `readFilters` parses each value with the field type's
  `operator.value` grammar (ADR-0013) into a contracts `Filter`, so the repository branches on
  `filter.operator` and never splits a raw string. The field's default applies where its key is
  absent.

- **Counts**: use `database.$count(table, whereCondition)` alongside the paged select — run both
  inside `Promise.all([...])`. Where the `WHERE` reaches a joined table (a search over catalogue
  names), count with `select({ total: count() })` over the same joins instead, so the total and the
  page describe one set.
- **Returning**: paginated reads return `PaginationResponse<T>` from `@types`, the
  envelope's `{ data, meta }` of `errors-and-responses.md`. Detail/list item DTOs (`RoleList`,
  `RoleDetail`) are in `@types` too — define a new one there if the shape differs.

## Read methods return `null`, they do not throw

A read that finds nothing resolves to `null`. The **service** turns that into `NotFoundError` — see
[services-crud.md](./services-crud.md). This is what lets one repository method serve a 404 in one
caller and a silent skip in another.

```ts
/** The role as stored; `null` when there is none. */
async function findById(id: string, tx?: Transaction): Promise<RoleRow | null> {
  const database = tx || dbInstance;
  const [row] = await database
    .select()
    .from(role)
    .where(eq(role.id, id))
    .limit(1);
  return row ?? null;
}
```

`role` is `schema.roles`, aliased once at the top of the file.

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
`readFilters` (with its `assertFilterKeys`) and `parseSort` (both `DatatableToolkit`). Those validate the _query inputs_, not the domain.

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
   it cannot validate one. The key set and the values are enforced in the repository
   (`readFilters`), which is why an unknown key or an unreadable value is a **400** rather than a 422.

Do not "simplify" this by dropping the `url` argument and reading `query` alone. That is how
filtering silently stops working: `parseFilter` scanned `query` for keys starting
with `filter[`, the validated object never contained any, so `filter` was always `undefined` and no
`where` branch ever ran — on every list endpoint, with no error anywhere.

### Values by field type

A filter's value is `operator.value`, read by the field's contracts type (ADR-0013). A comma means
what the type says:

| Type     | Operators                                                     | Comma means                      |
| -------- | ------------------------------------------------------------- | -------------------------------- |
| `text`   | `contains`, `notcontains`, `eq`                               | nothing: a literal comma         |
| `choice` | `in`, `notin`, `empty`, `notempty` (the last two if nullable) | several values, matched with IN  |
| `set`    | `any`, `all`, `none`, `empty`                                 | several values, matched per row  |
| `date`   | `on`, `between`, and the presets the field declares           | `between`: the two ends of range |

```http
GET /v1/employees/?filter[department]=notin.<id>,<id>&filter[simperExp]=within.30&filter[simperCategory]=empty
```

**Every id-ish key is `kind: "id"`.** A value that is not a uuid is a 400 before it reaches a uuid
column, where it would be a 500. A choice is matched with `inArray` / `notInArray`
(`choiceWhere` in `src/libs/filter-where.ts`); on a nullable column `notin` keeps the rows that hold
nothing, and `empty` reads the null.

**Dates go through `DatatableToolkit.filterDateRange(filter, today)`**, which returns inclusive
`{ from?, to? }` bounds (`null` for `empty`), with the presets resolved against `today`: the site's
date, `localDate(new Date())` from `@utils`, never the host's UTC date (ADR-0013's 2026-12-14
amendment). `dateWhere` (`src/libs/filter-where.ts`) applies it to a `date` column. On a timestamp
column a day is a range of instants: compare from the start of the first day to the end of the
last. Do not hand-roll `new Date(...)` per repository.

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
- [ ] A list repository exports `<entity>SortableFields`, `<entity>DefaultSort` and
      `<entity>FilterableFields` and enforces them with the toolkit; `schema.ts` uses those exports,
      not a hand-written array.
- [ ] `<entity>FilterableFields` comes from the contracts `*_FILTER_SPEC` through `fieldsOf`; keys
      that take ids are `kind: "id"`, closed choices carry `enum`; dates go through
      `filterDateRange` against the site's date.
- [ ] The `ORDER BY` ends in a stable tie-breaker.
- [ ] No `deleted_at` filter and no `error.code` read.
- [ ] Nothing is selected that a response must not carry (`passwordHash`, token hashes).
