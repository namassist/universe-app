---
paths:
  - "apps/api/**"
---

# Rule: Services (`src/modules/<name>/service.ts`)

Services hold the _what_ and _why_ of a feature. Repositories hold the _how_ of data access. Route
handlers are the glue. A service is the only layer allowed to open a transaction.

The `Role` examples are excerpts of `src/modules/roles/service.ts`, the reference module.
[services-crud.md](./services-crud.md) is the CRUD form.

The six error classes take a word `code` first. A service never calls `db` for a query (only to open a transaction); the transaction handle is `Transaction` from `src/db/index.ts`. Cache invalidation is Redis `del`, not `Cache.set`. A service imports no other module's service (a lint, not only prose).

## Shape — plain object, never a class

```ts
export const RoleService = {
  findAll: async (
    queryParam: DatatableType
  ): Promise<PaginationResponse<RoleList>> => {
    return await RoleRepository().findAll(queryParam);
  },

  findOne: async (id: string): Promise<RoleDetail> => {
    const role = await RoleRepository().getDetail(id);
    if (!role) {
      throw roleNotFound();
    }

    return role;
  },
};
```

`DatatableType`, `PaginationResponse`, `RoleList` and `RoleDetail` come from `@types` (see
[validation.md](./validation.md)).

- Export name is `<Entity>Service` in PascalCase; properties are arrow functions.
- No `this`, no constructor, no inheritance. Do not write a class-based service.
- Method names for CRUD are `findAll` / `findOne` / `create` / `update` / `delete`. See
  [services-crud.md](./services-crud.md).

## No HTTP inside a service

A service takes primitives and DTOs and returns primitives and DTOs. No Elysia `Context`, no `set`,
no `status`, no `request`, no `body`, no `query` object beyond the already-parsed `DatatableType`. The
handler does the HTTP mapping. A service that reaches for `set.status` has the layering backwards.
See [handlers.md](./handlers.md).

## Repository access

Call the factory on **every** call — `RoleRepository().findAll(...)`. Never
`const repo = RoleRepository()` at module scope; the factory pattern exists so a future override
stays possible.

A service writes no query, not even a single-use one. ADR-0016 makes the repository the only code that writes Drizzle queries and `shared-code.md` sends a query to `@repositories`, so a service imports `db` only to call `db.transaction` and passes the `tx` on. A one-off write is still a repository method.

Anything reusable belongs in the repository. See [repositories.md](./repositories.md).

## Transactions are the service's job

Repositories never open a transaction; they only _accept_ one. Wrap anything that writes to two or
more tables in `db.transaction(async (tx) => { ... })` and thread `tx` into each repository call so
they join the same transaction. `db` and the `Transaction` type both come from `src/db/index.ts`:

```ts
import { db } from "../../db/index";

await db.transaction(async (tx) => {
  const role = await RoleRepository().create(
    {
      slug,
      name: data.name.trim(),
      description: data.description ?? "",
      scope: data.scope,
    },
    tx
  );
  await RoleRepository().replacePermissions(role.id, grants, tx);
});
```

A multi-table write outside a transaction leaves the database half-updated on failure. A role and
its `role_permissions`, an account and its `user_roles`, are examples.

`src/db/index.ts` is imported by relative path.

## Validation is layered

- Shape, format, length, enum membership → TypeBox in `schema.ts`. See [validation.md](./validation.md).
- Anything that needs the database — uniqueness, state transitions, "does this row exist" — → the
  service, which refuses by throwing.

Never re-check in the service what the schema already guarantees.

## Errors

Throw; never return an error object, a `{ ok: false }` union or a tagged result. **How a refusal is
expressed — the six classes, their statuses, the word `code`, the 422 for a business conflict, the
mobile exception — is in [errors-and-responses.md](./errors-and-responses.md).** This file does not
restate it. What a service decides is _which situation is a refusal_:

| Situation                                                              | Class                                                                      |
| ---------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| Row genuinely missing                                                  | `NotFoundError`                                                            |
| Input invalid given DB state the schema could not reject               | `BadRequestError`                                                          |
| Duplicate, row still in use, or a state that does not allow the action | `UnprocessableEntityError`                                                 |
| Caller lacks the menu or the mode                                      | leave it to the `auth` macro: do not throw `ForbiddenError` from a service |
| A write refused by the caller's scope, on data the macro cannot see    | `ForbiddenError`                                                           |

Authorization is the `auth: { menu, mode }` macro (`rbac.md`). The scope refusal in the last row is the
only `ForbiddenError` a service may throw: the caller may use the route, but the row they write (a
position of another department) is outside their scope, which only the data shows.
Detect a database refusal with `isUniqueViolation`, `isForeignKeyViolation` and `isLockConflict`
from `src/db/index.ts`, never by reading `error.code` (`database.md`). A lock conflict has no error class assigned, so a service that meets one reports it instead of choosing a class.

## Cache invalidation

The principal and the permission set of a session are cached in Redis, so when a service mutates
data they carry, drop the cached entry, or the next request will authorize against stale roles and
grants. Three helpers come from `@utils`:

```ts
await invalidateUser(userId); // one account's cached principal
await invalidateDevice(deviceId); // one wall's
await invalidatePermissions(roleId); // one role's grants
```

Dropping a role's cache drops its grants and every holder's principal. The holders are a query,
so the service takes them from the repository (`RoleRepository().holderIds(roleId)`, default and
extra holders) and calls `invalidatePermissions(roleId)` and `invalidateUser` for each. Invalidate
**after** the write has committed, as `roles/service.ts` does after its writes, so the next request
reloads the new rows.

The cache entry is deleted and the next request reloads it. Cache keys live in the one file that owns
the cache (`src/libs/utils/principal-cache.ts` for the principal); never build one inline in a
service.

No module imports another (ADR-0016), so an invalidation that a second module needs to call moves to
a bucket by function (`shared-code.md`), and its keys move with it.

Never log a token, a password or a hash (`security.md`).

## Don't

- Don't import another module's service. Cross-module reuse means the logic belongs in `libs/`
  (`libs/domain` for rules, `libs/repositories` for queries). `universe-api/no-cross-module-import`
  fails the lint on it for new code.
- Don't put a repository's query logic in the service, or a service's business rules in the
  repository.
- Don't catch an error only to re-throw it unchanged. Catch to translate (a unique or foreign-key
  violation into a refusal) or to add context.
- Don't open a transaction inside a repository method, and don't call `db.transaction` from a handler.
- Don't return a Drizzle row shape straight out of a service if it carries a password hash
  (`users.passwordHash`). The repository should already have selected the columns; check it.
- Don't return `{ ok: false }`, a `kind`-tagged result or `status(4xx, ...)` for a refusal. Throw.
