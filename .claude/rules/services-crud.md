---
paths:
  - "apps/api/**"
---

# Rule: The canonical CRUD service

A full CRUD service exposes five methods, matching the five routes in
[handlers-crud.md](./handlers-crud.md):

```ts
findAll: (queryParam: DatatableType) => Promise<PaginationResponse<XList>>
findOne: (id: string) => Promise<XDetail>
create:  (data: XCreateInput) => Promise<void | X>
update:  (id: string, data: XUpdateInput) => Promise<void | X>
delete:  (id: string) => Promise<void>
```

Every method has an explicit parameter type; `findAll` has an explicit return type.

**There is no reference module yet.** The reference points at `src/modules/settings/role/service.ts`
and says to copy its shape; we have no service built this way (today's `src/modules/auth/roles.ts`
holds its queries and rules inline, answers unwrapped data and `status(409, …)`; other services
return `kind`-tagged results instead, as `points/service.ts` does with `{ kind: "no-board" }`, so
both are legacy and not a model; see [services.md](./services.md) for the state of today's `service.ts` files). The first
module built to these rules becomes the reference, and this paragraph is then replaced with its path.
Until then the examples below use the name `Role` (and `User`), the reference's code adapted to our
conventions, and the helpers of the target: `@repositories` (empty today), `@errors`, `@types` and
`DatatableType` / `PaginationResponse` — **not yet (lands in the refactor, #247)**.

**Differs from the reference: entities follow our schema.** `roles` is unique on `slug` (derived from
the name), has a `locked` flag and a `scope`, and its grants are rows of `role_permissions`
(`menu_slug`, `mode`). `users` is unique on `email` and on `nik`, switched off with `active`, and
stores `passwordHash`. Neither has a `deleted_at`, so the reference's soft-delete lookups
(`findLiveByEmail`) and its soft `delete` are replaced below, and each differing sentence says so.

## Where the checks live — the service owns them

**The repository queries; the service decides.** Fetch, check, then act:

- existence → `NotFoundError`
- uniqueness → `UnprocessableEntityError`
- anything else that needs database state → the service

The classes, statuses and the word `code` are in
[errors-and-responses.md](./errors-and-responses.md); the examples show the target constructor
`(code, message, errors?)` from that file.

```ts
export const RoleService = {
  findAll: async (
    queryParam: DatatableType
  ): Promise<PaginationResponse<RoleList>> => {
    return await RoleRepository().findAll(queryParam);
  },

  findOne: async (id: string) => {
    const role = await RoleRepository().getDetail(id);
    if (!role) {
      throw new NotFoundError("role_not_found", "Role not found");
    }

    return role;
  },

  update: async (
    id: string,
    data: {
      name: string;
      description?: string;
      scope: Scope;
      permissions: Record<string, AccessMode>;
    }
  ) => {
    const role = await RoleRepository().findById(id);
    if (!role) {
      throw new NotFoundError("role_not_found", "Role not found");
    }

    const existing = await RoleRepository().findBySlug(slugify(data.name), id);
    if (existing) {
      throw new UnprocessableEntityError("role_exists", "Role already exists", [
        { field: "name", message: `Role "${data.name}" already exists` },
      ]);
    }

    const updated = await db.transaction(async (tx) => {
      return await RoleRepository().update(id, data, tx);
    });
    await invalidateRoleHolders(id);
    return updated;
  },
};
```

The repository's read methods return `null` for a miss — `getDetail`, `findById`, `findBySlug` —
precisely so the service can decide the status. The repository has no opinion on whether an
operation should be allowed; it only validates the datatable inputs (sort field, sort direction,
filter keys) and throws `BadRequestError` for those ([repositories.md](./repositories.md)).

`slugify` is today a private function in `auth/roles.ts`; it moves with the module's service. The
unique column is `roles.slug`, so the lookup is by slug, not by name: the reference looks up by name
because its column is the name. `invalidateRoleHolders` is the cache drop of
[services.md](./services.md); it is the auth module's own helper (`auth/principal.ts`).

Four rules follow, and each one has bitten the reference codebase:

- **Never split a check across both layers.** Two existence checks for one operation means two
  queries and two places to forget one.
- **`update` passes the record's own id as `excludeId`.** `findBySlug(slug, id)` — without it, saving
  a record without renaming it rejects itself.
- **The throw owns its code and message.** They live wherever the throw lives, which is the service.
  **Differs from the reference:** the reference's rule is "the `t()` key lives in the service" (its
  `i18n.md`, rule 6). We have no `@i18n`: the message is the string the service throws, and the
  `code` is the stable word the web reads.
- **A multi-table write is a transaction, opened here.** `roles` + `role_permissions`,
  `users` + `user_roles`. The repository accepts `tx`; it never opens one.

**A uniqueness conflict is 422.** The request is well-formed and fails a business rule. The
reference settled this at 422 for every entity; ours answers 409 today (`role_exists` in
`auth/roles.ts`) and the target has no 409, so a new uniqueness check that reaches for 400 or 409 is
wrong. The reasoning and the mobile exception are in `errors-and-responses.md`.

**The check is the friendly path, the constraint is the one that cannot race.** Two requests can
both pass the lookup. The table's unique index refuses the second, and the write is detected with
`isUniqueViolation(error, "<constraint>")` from `src/db/index.ts`, never by reading `error.code`
(`database.md`). Our code already catches it this way (`roles_slug_unique` in `auth/roles.ts`); in the
service, catch it around the transaction and throw the same `UnprocessableEntityError` the lookup
throws, so the client sees one refusal either way.

Note what 422 does **not** cover: `BadRequestError` is still correct for a malformed request the
schema could not reject, and for the repository's datatable guards (unknown sort field, unknown
filter key). Those are bad _input_, not a failed business rule.

## What still throws from a repository

**Differs from the reference: nothing yet.** The reference keeps two throws in
`user.repository.ts` that are not business rules: an `INSERT ... RETURNING` that comes back empty, a
condition only the repository can observe. Ours has no repository to carry one. The principle stands
and is the only thing copied: a repository throws only to assert that its own write behaved, and the
datatable guards throw `BadRequestError` for bad query input. Everything a service _can_ check, it
does; do not read an empty `RETURNING` as licence to move an existence or uniqueness check back
down.

## findAll

Delegates to the repository with no added logic. The repository owns pagination and the sort/filter
allow-lists.

```ts
findAll: async (
  queryParam: DatatableType,
): Promise<PaginationResponse<UserList>> => {
  return await UserRepository().findAll(queryParam);
},
```

The handler has already run `DatatableToolkit.parseFilter(query, request.url)`, so the service
receives a parsed `DatatableType` — do not re-parse it. (`DatatableToolkit` is not yet; its role is
in [repositories.md](./repositories.md) and [handlers-crud.md](./handlers-crud.md).)

**Differs from the reference: no soft-delete filter.** The reference's `findAll` also applies the
soft-delete filter; our tables have none, so there is nothing to filter.

## findOne

Returns the detail shape. `getDetail` resolves to `null` for a miss; the service turns that into
`NotFoundError` so `null` never reaches the handler — the handler has no null branch.

```ts
findOne: async (id: string) => {
  const user = await UserRepository().getDetail(id);
  if (!user) {
    throw new NotFoundError("user_not_found", "User not found");
  }

  return user;
},
```

## create

Hash, derive, and transform in the service; let the write happen in one place. Password hashing
belongs here, never in the repository or the handler. Today it is `hashPassword` in
`auth/password.ts` (`Bun.password`, argon2id); a module other than auth cannot import it, so a second
user of it is lifted to a bucket by function (`shared-code.md`).

```ts
create: async (data: {
  name: string;
  email?: string;
  nik?: string;
  password: string;
  roleId: string;
}) => {
  if (data.email) {
    const existing = await UserRepository().findByEmail(data.email);
    if (existing) {
      throw new UnprocessableEntityError("user_exists", "Email already used", [
        { field: "email", message: "Email already used" },
      ]);
    }
  }

  const passwordHash = await hashPassword(data.password);
  await UserRepository().create({ ...data, passwordHash });
},
```

Uniqueness is checked here, before the write, and the constraint is the backstop (above). `email`
and `nik` are each unique and at least one must be present (a table check,
`users_email_or_nik`), so a real `create` checks both; the example shows one.

**Differs from the reference: no `findLiveByEmail`.** The reference filters `deleted_at` so a
soft-deleted user's address is reusable and the unique constraint is left off the column. Ours has no
soft delete and the unique constraint is on the column, so the lookup is a plain `findByEmail` and
the address is never reusable.

The input type is written out explicitly rather than reusing the TypeBox schema's inferred type —
that is the reference's convention. `password` is plain text in the input and never reaches the
repository. When the write touches more than one table (user + extra roles), the repository method
must accept a `tx` and the service opens the transaction.

## update

Same shape as create, with the id first. Re-check uniqueness only for fields that can change.

```ts
update: async (
  id: string,
  data: {
    name: string;
    email?: string;
    active: boolean;
    roleId: string;
  },
) => {
  const user = await UserRepository().findById(id);
  if (!user) {
    throw new NotFoundError("user_not_found", "User not found");
  }

  if (data.email) {
    const existing = await UserRepository().findByEmail(data.email, id);
    if (existing) {
      throw new UnprocessableEntityError("user_exists", "Email already used", [
        { field: "email", message: "Email already used" },
      ]);
    }
  }

  const updated = await UserRepository().update(id, data);
  await invalidateUser(id);
  return updated;
},
```

The second argument to `findByEmail` excludes this record, so saving a user without changing their
address does not collide with itself. `invalidateUser` drops the cached principal so a changed role
or a switched-off account takes effect on the next request (`services.md`).

`password` is deliberately absent from the update input — password changes go through the dedicated
`resetPassword` method, so a general update can never silently rewrite a credential.

## delete

**Differs from the reference: a real `DELETE`, not a soft delete.** The reference stamps `deleted_at`
and every read filters it. Ours has no such column (`schema.md`), so `delete` removes the row, and
the interesting case is the one the database refuses: a role still held by an account, a unit still
referenced. Let the foreign key say so and translate it, instead of counting referrers first, which
races (`isForeignKeyViolation` in `src/db/index.ts`):

```ts
delete: async (id: string) => {
  const role = await RoleRepository().findById(id);
  if (!role) {
    throw new NotFoundError("role_not_found", "Role not found");
  }

  try {
    await RoleRepository().delete(id);
  } catch (error) {
    if (isForeignKeyViolation(error)) {
      throw new UnprocessableEntityError("role_in_use", "Role is still in use", [
        { field: "id", message: "Role is still held by an account" },
      ]);
    }
    throw error;
  }
  await invalidateRoleHolders(id);
},
```

`foreignKeyConstraint(error)` (same file) names the constraint when the refusal must say _which_
referrer, and a `locked` role is refused before the write like any other state check (`auth/roles.ts` answers `role_locked` today). Which codes a
refusal uses stays in `errors-and-responses.md`.

## Beyond CRUD

Non-CRUD operations live in the same service object, after the five, and they are where real service
logic tends to appear — transactions, hashing, cache drops:

```ts
resetPassword: async (id: string, newPassword: string) => {
  const user = await UserService.findOne(id);
  const passwordHash = await hashPassword(newPassword);

  await db.transaction(async (tx) => {
    await UserRepository().setPasswordHash(user.id, passwordHash, tx);
  });
  await invalidateUser(user.id);
},
```

These call the service's own `findOne` rather than the repository, so the 404 on a bad id comes from
one place. Reaching for `UserRepository().getDetail` here would get `null` and no error. The
repository method stamps `updatedAt` itself where the column's comment says a reset counts
(`users.updatedAt`, `schema.md`).

**Differs from the reference: no `sendEmailVerification`.** The reference's second example sends a
verification mail through `AuthMailService`. We have no mail layer (see `services.md`), so there is
no such method to show.

## Imports

```ts
import { db, isForeignKeyViolation } from "../../db/index";
import { NotFoundError, UnprocessableEntityError } from "@errors";
import { RoleRepository, UserRepository } from "@repositories";
import type { DatatableType, PaginationResponse, RoleList } from "@types";
```

Import only what the service actually uses. `@errors` and `@types` are **not yet** (neither alias is
in `apps/api/tsconfig.json`; `@repositories` and `@domain` are). `src/db/index.ts` has no alias, so a
service imports it by relative path, as every module does today. **Differs from the reference:** the
reference has `@database` and `@i18n`; ours has neither, and a service never imports `schema` tables
for a query (that is the repository's).

**Never import `NotFoundError` from `elysia`.** Elysia ships a class of the same name, and the error
handler treats it as an unmatched route (`code === "NOT_FOUND"`), answering the unmatched-route body
and discarding the service's code and message. The six classes come from `@errors` only.

## Checklist

- [ ] Five methods named `findAll` / `findOne` / `create` / `update` / `delete`.
- [ ] Explicit types on every parameter; `findAll` returns `Promise<PaginationResponse<XList>>`.
- [ ] Existence and uniqueness checks live in the **service**, never the repository.
- [ ] `update` passes the record's own id to the uniqueness lookup as `excludeId`.
- [ ] A unique or foreign-key violation from the write is translated with `isUniqueViolation` /
      `isForeignKeyViolation` into the same refusal as the lookup, never read off `error.code`.
- [ ] Hashing and derived fields computed in the service, not the repository.
- [ ] Multi-table writes wrapped in `db.transaction` with `tx` threaded through.
- [ ] A change to what the cached principal or permission set carries drops the cache after the write.
- [ ] `delete` removes the row and turns a foreign-key refusal into a thrown refusal.
- [ ] No HTTP types, no `set`, no `status(...)`, no returned error object.
