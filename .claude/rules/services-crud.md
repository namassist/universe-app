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

The reference module is `src/modules/roles/`: the `Role` examples below are excerpts of its
`service.ts` (`RoleService`). The `User` examples show what roles has no use for: hashing and a
password reset. Entities follow our schema: `roles` is unique on `slug` (derived from
the name), has a `locked` flag and a `scope`, and its grants are rows of `role_permissions`
(`menu_slug`, `mode`). `users` is unique on `email` and on `nik`, switched off with `active`, and
stores `passwordHash`. Neither has a `deleted_at`, so there are no soft-delete lookups and `delete` is a real `DELETE`.

## Where the checks live — the service owns them

**The repository queries; the service decides.** Fetch, check, then act:

- existence → `NotFoundError`
- uniqueness → `UnprocessableEntityError`
- anything else that needs database state → the service

The classes, statuses and the word `code` are in
[errors-and-responses.md](./errors-and-responses.md); the constructor is
`(code, message, errors?)` from that file.

```ts
function roleExists(name: string): UnprocessableEntityError {
  const message = `Role "${name}" sudah ada`;
  return new UnprocessableEntityError("role_exists", message, [
    { field: "name", message },
  ]);
}

function roleNotFound(): NotFoundError {
  return new NotFoundError("role_not_found", "Role tidak ditemukan");
}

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

  update: async (
    id: string,
    data: {
      name?: string;
      description?: string;
      scope?: Scope;
      permissions?: Record<string, AccessMode>;
    }
  ): Promise<void> => {
    const role = await RoleRepository().findById(id);
    if (!role) throw roleNotFound();
    refuseLocked(role, "diubah");

    // ... the comma and menu checks

    const name = data.name?.trim();
    const rename =
      name !== undefined && name !== role.name
        ? { name, slug: slugify(name) }
        : undefined;
    if (rename) {
      const existing = await RoleRepository().findBySlug(rename.slug, id);
      if (existing) throw roleExists(rename.name);
    }

    // ... the scope check, and only the fields that really change

    if (Object.keys(changes).length || newGrants) {
      try {
        await db.transaction(async (tx) => {
          await RoleRepository().update(id, changes, tx);
          if (newGrants)
            await RoleRepository().replacePermissions(id, newGrants, tx);
        });
      } catch (error) {
        if (rename && isUniqueViolation(error, "roles_slug_unique"))
          throw roleExists(rename.name);
        throw error;
      }
    }
    await dropRoleCaches(id);
  },
};
```

The repository's read methods return `null` for a miss — `getDetail`, `findById`, `findBySlug` —
precisely so the service can decide the status. The repository has no opinion on whether an
operation should be allowed; it only validates the datatable inputs (sort field, sort direction,
filter keys) and throws `BadRequestError` for those ([repositories.md](./repositories.md)).

`slugify` belongs to the module's service. The
unique column is `roles.slug`, so the lookup is by slug, not by name, and a rename writes the new slug
with the name. Outside tests, code that needs one particular seeded role finds it by `roles.key`, never by slug or name. `dropRoleCaches` is the cache drop of
[services.md](./services.md), private to the roles service: it takes the holders from
`RoleRepository().holderIds(id)` (default and extra holders) and calls `invalidatePermissions(id)`
and `invalidateUser` for each, both from `@utils`, so the roles module needs nothing of the auth
module. Dropping one account's entry is `invalidateUser` from `@utils`.

Four rules follow:

- **Never split a check across both layers.** Two existence checks for one operation means two
  queries and two places to forget one.
- **`update` passes the record's own id as `excludeId`.** `findBySlug(slug, id)` — without it, saving
  a record without renaming it rejects itself.
- **The throw owns its code and message.** They live wherever the throw lives, which is the service.
  The message is the string the service throws, and the
  `code` is the stable word the web reads.
- **A multi-table write is a transaction, opened here.** `roles` + `role_permissions`,
  `users` + `user_roles`. The repository accepts `tx`; it never opens one.

**A uniqueness conflict is 422.** The request is well-formed and fails a business rule. There is no 409 outside the mobile exception, so a uniqueness check that reaches for 400 or 409 is
wrong. The reasoning and the mobile exception are in `errors-and-responses.md`.

**The check is the friendly path, the constraint is the one that cannot race.** Two requests can
both pass the lookup. The table's unique index refuses the second, and the write is detected with
`isUniqueViolation(error, "<constraint>")` from `src/db/index.ts`, never by reading `error.code`
(`database.md`). In the
service (as `roles_slug_unique` in `roles/service.ts` does), catch it around the transaction and throw the same `UnprocessableEntityError` the lookup
throws, so the client sees one refusal either way.

Note what 422 does **not** cover: `BadRequestError` is still correct for a malformed request the
schema could not reject, and for the repository's datatable guards (unknown sort field, unknown
filter key). Those are bad _input_, not a failed business rule.

## What still throws from a repository

A repository throws only to assert that its own write behaved, and the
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
receives a parsed `DatatableType` — do not re-parse it. (See [repositories.md](./repositories.md) and [handlers-crud.md](./handlers-crud.md).)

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
belongs here, never in the repository or the handler. It is `hashPassword` in
`@utils` (`Bun.password`, argon2id), with `verifyPassword`. The password policy stays in
`auth/password.ts` (`validation.md`).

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

The lookup is a plain `findByEmail`, and the address is never reusable.

The input type is written out explicitly rather than reusing the TypeBox schema's inferred type —
write it out. `password` is plain text in the input and never reaches the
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

`delete` removes the row, and the interesting case is the one the database refuses: a role still held by an account, a unit still
referenced. Let the foreign key say so and translate it, instead of counting referrers first, which
races (`isForeignKeyViolation` in `src/db/index.ts`). What the refusal's message reports, such as how
many accounts hold the role, is read after the foreign key refused:

```ts
function roleInUse(message: string): UnprocessableEntityError {
  return new UnprocessableEntityError("role_in_use", message, [
    { field: "id", message },
  ]);
}

delete: async (id: string): Promise<void> => {
  const role = await RoleRepository().findById(id);
  if (!role) throw roleNotFound();
  refuseLocked(role, "dihapus");

  // The foreign key decides, so a role given away mid-delete is refused too;
  // the holders are counted only for the message, after it refused.
  try {
    await RoleRepository().delete(id);
  } catch (error) {
    if (isForeignKeyViolation(error)) {
      const holders = (await RoleRepository().holderIds(id)).length;
      throw roleInUse(`Role "${role.name}" masih dipakai ${holders} user`);
    }
    throw error;
  }
  await dropRoleCaches(id);
},
```

`foreignKeyConstraint(error)` (same file) names the constraint when the refusal must say _which_
referrer, and a `locked` role is refused before the write like any other state check (`role_locked` in `roles/service.ts`). Which codes a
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

## Imports

```ts
import { db, isForeignKeyViolation } from "../../db/index";
import { NotFoundError, UnprocessableEntityError } from "@errors";
import { RoleRepository, UserRepository } from "@repositories";
import type { DatatableType, PaginationResponse, RoleList } from "@types";
import { hashPassword, invalidateUser } from "@utils";
```

Import only what the service actually uses. `src/db/index.ts` is imported by relative path, and a service never imports `schema` tables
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
