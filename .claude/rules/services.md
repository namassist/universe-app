---
paths:
  - "apps/api/**"
---

# Rule: Services (`src/modules/<name>/service.ts`)

Services hold the _what_ and _why_ of a feature. Repositories hold the _how_ of data access. Route
handlers are the glue. A service is the only layer allowed to open a transaction.

**Not yet (lands in the refactor, #247).** No service of ours has the shape below. Today a
`service.ts` is either a barrel of `export *` lines that other modules import (`auth/service.ts`,
`notice/service.ts`) or a file of exported functions (`master/service.ts`, `mobile/service.ts`,
`points/service.ts`); the queries sit in the controllers and a refusal reaches the client from
the controller as `status(409, { code, message })` (`auth/roles.ts`). Some services return a
`kind`-tagged result for the controller to map instead (`points/service.ts` returns
`{ kind: "no-board" }`, `{ kind: "no-deadline" }` or `{ kind: "settled", rows }`; `report/service.ts`
returns `{ kind: "forbidden" }` and `{ kind: "unknown" }`). That code is **legacy**: new
code follows this file and each module migrates in its own spec. `src/libs/repositories/index.ts`
exists and is empty, so the repository calls, the `@repositories` import and the error classes in
the examples below are the target. Examples use the name `Role` and are the reference's code adapted
to our conventions, not code that exists in this repo. [services-crud.md](./services-crud.md) says the
same about its module.

**Differs from the reference: the list of differences.** Each is named where it applies; in short:
the six error classes take a word `code` first and are not yet written; a service never calls `db`
for a query (only to open a transaction); the transaction handle is `Transaction` from
`src/db/index.ts`; there are no queue, mail, logging or enumeration-leak sections because we have
no queue, mail layer, logger helper or such route; cache invalidation is Redis `del`, not
`Cache.set`; and a service imports no other module's service (a lint, not only prose).

## Shape — plain object, never a class

```ts
export const RoleService = {
  findAll: async (
    queryParam: DatatableType
  ): Promise<PaginationResponse<RoleList>> => {
    return await RoleRepository().findAll(queryParam);
  },

  create: async (data: {
    name: string;
    description?: string;
    scope: Scope;
    permissions: Record<string, AccessMode>;
  }) => {
    return await RoleRepository().create(data);
  },
};
```

`DatatableType`, `PaginationResponse` and `RoleList` come from `@types` (not yet; see
[validation.md](./validation.md)). `Scope` and `AccessMode` come from `@universe/contracts`.

- Export name is `<Entity>Service` in PascalCase; properties are arrow functions.
- No `this`, no constructor, no inheritance. We have no class-based service to name as an
  exception; do not write one.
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

**Differs from the reference: a service writes no query, not even a single-use one.** The reference
lets a service call `db` directly for one write that would otherwise be a single-use repository
wrapper (`tx.update(users).set(...)`). ADR-0016 makes the repository the only code that writes
Drizzle queries and `shared-code.md` sends a query to `@repositories`, so a service imports `db`
only to call `db.transaction` and passes the `tx` on. A one-off write is still a repository method.

Anything reusable belongs in the repository. See [repositories.md](./repositories.md).

## Transactions are the service's job

Repositories never open a transaction; they only _accept_ one. Wrap anything that writes to two or
more tables in `db.transaction(async (tx) => { ... })` and thread `tx` into each repository call so
they join the same transaction. `db` and the `Transaction` type both come from `src/db/index.ts`:

```ts
import { db, type Transaction } from "../../db/index";

await db.transaction(async (tx: Transaction) => {
  const role = await RoleRepository().create(data, tx);
  await RoleRepository().replacePermissions(role.id, data.permissions, tx);
});
```

A multi-table write outside a transaction leaves the database half-updated on failure. A role and
its `role_permissions`, an account and its `user_roles`, are the cases we have today.

`src/db/index.ts` is imported by relative path (it has no alias). Today's `points/service.ts`
(`replaceShift`, a `db.transaction` with a delete and an insert) is the one place a `service.ts` of ours
already opens a transaction, though it still writes its queries inline and is not a model for the
repository calls.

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
| Caller is not permitted                                                | leave it to the `auth` macro: do not throw `ForbiddenError` from a service |

**Differs from the reference: classes take a `code`, and 409 is gone.** The reference's classes take
`(message, errors?)`; ours take the word `code` first (target, in `errors-and-responses.md`). The
reference's guard is `PermissionGuard`; ours is the `auth: { menu, mode }` macro (`rbac.md`).
Detect a database refusal with `isUniqueViolation`, `isForeignKeyViolation` and `isLockConflict`
from `src/db/index.ts`, never by reading `error.code` (`database.md`); what a lock conflict maps to is
not recorded in `errors-and-responses.md` yet (today `allocation/generate.ts` answers it with a 409
and a retry), so a service that meets one reports it instead of choosing a class.

## Cache invalidation

The principal and the permission set of a session are cached in Redis, so when a service mutates
data they carry, drop the cached entry, or the next request will authorize against stale roles and
grants. The helpers are in `src/modules/auth/principal.ts`:

```ts
await invalidateRoleHolders(roleId); // the role's permissions and every holder's principal
await invalidateUser(userId); // one account's cached principal
```

(`invalidatePermissions(roleId)` and `invalidateDevice(id)` sit beside them.) Invalidate **after**
the write has committed, as the reference does for its cache and as `auth/roles.ts` does today: it
calls `invalidateRoleHolders(row.id)` after the writes, so the next request reloads the new rows.

**Differs from the reference.** The reference refreshes the entry with `Cache.set(
UserInformationCacheKey(userId), updated)` and has a second cache for select options
(`forgetSelectOptions()`). Ours deletes the key and lets the next request reload it, and we have no
select-option cache, so neither name exists here. Cache keys stay inside the module that owns the
cache (`principal.ts`); never build one inline in a service.

**Not decided yet.** These helpers live in the auth module, and no module imports another
(ADR-0016). The role and account services are the auth module's own, so they call them freely; where
they move when another module needs to invalidate (a bucket by function, `shared-code.md`) is decided
in #247, not here.

## Queues, mail and logging

**Differs from the reference: no sections.** The reference has a "Queues and mail" section (a service
produces jobs, mail goes through `AuthMailService`) and a "Logging" section (structured `log` from
`@utils`, never `console.*`). We have no queue, no mail layer and no logger helper (the only logging
is `console.error` and `console.log` calls in files such as `src/app.ts` and `src/index.ts`), so there is nothing to point
to and no rule is invented. What survives from the reference's logging rule needs no logger: never
log a token, a password or a hash (`security.md`).

## Enumeration-leaky paths

**Differs from the reference: no section.** The reference tells `forgot-password` and
`resend-verification` to return early instead of throwing `NotFoundError`, so an email's existence
is not revealed. We have neither route; login answers a wrong identifier and a wrong password with
the same refusal. The day a route like that exists, it gets its rule here, from that route.

## Don't

- Don't import another module's service. Cross-module reuse means the logic belongs in `libs/`
  (`libs/domain` for rules, `libs/repositories` for queries). `universe-api/no-cross-module-import`
  fails the lint on it for new code; today's imports are the pinned legacy list.
- Don't put a repository's query logic in the service, or a service's business rules in the
  repository.
- Don't catch an error only to re-throw it unchanged. Catch to translate (a unique or foreign-key
  violation into a refusal) or to add context.
- Don't open a transaction inside a repository method, and don't call `db.transaction` from a handler.
- Don't return a Drizzle row shape straight out of a service if it carries a password hash
  (`users.passwordHash`). The repository should already have selected the columns; check it.
- Don't return `{ ok: false }`, a `kind`-tagged result or `status(4xx, ...)` for a refusal. Throw.
