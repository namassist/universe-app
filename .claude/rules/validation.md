---
paths:
  - "apps/api/**"
---

# Rule: Validation (`src/modules/<name>/schema.ts`)

All HTTP input and output is validated by Elysia's TypeBox. Schemas are declared in the module's
`schema.ts` and wired into the route declaration — never re-validated inside a handler.

This rule covers schema _content_ and _naming_. Which schemas a route must declare, and the
`include` array on `commonResponse(...)`, are covered by [openapi.md](./openapi.md). How a refusal
is expressed (the status a failed validation answers, the body, the `code`) is in
[errors-and-responses.md](./errors-and-responses.md); this file does not restate it.

**Not yet (lands in the refactor, #247).** Most of this rule describes the target. Today a module
has no `schema.ts`: its schemas are inline in the route files (`src/modules/auth/roles.ts`) or in
the shared `src/libs/schemas.ts`, which holds 150 schemas, 110 of them used by one module
(`modules.md`). That is legacy and it only shrinks. The names `datatableQueryParams`, `@types`,
`@utils`, `commonResponse`, `commonPaginatedResponse` and `@default` do not exist in the code today
(none of those aliases is in `apps/api/tsconfig.json`); where a section uses one it says so.

## Location and imports

- One `schema.ts` per module or sub-module: `src/modules/ticket/schema.ts`,
  `src/modules/auth/schema.ts` (not yet: today `src/modules/auth/` has no `schema.ts`).
- Always `import { t } from "elysia"` — never `@sinclair/typebox` directly.
- No runtime logic in `schema.ts`. It exports schemas and nothing else.
- Schemas are not declared inline in `index.ts`, except a trivial one-off param object
  (`params: t.Object({ id: t.String({ format: "uuid" }) })`, which is what `src/modules/auth/roles.ts`
  does today).
- A schema used by one module lives in that module's `schema.ts`; one used by two or more goes to
  `src/libs/` (see [shared-code.md](./shared-code.md)). A TypeBox schema never goes into
  `@universe/contracts`, which the browser bundles.

## Naming

Entity first, then the action, then `Schema`:

- Inputs — `RoleCreateSchema`, `RoleUpdateSchema`, `UserCreateSchema`, `UserResetPasswordSchema`
- Data shapes (what the handler puts inside `data`) — `RoleListSchema`, `RoleDetailSchema`,
  `UserListSchema`, `UserDetailSchema`
- Flow inputs with no entity keep their verb form — `LoginSchema`, `ChangePasswordSchema`

The existing `src/libs/schemas.ts` uses other orders in places (`RolePageSchema`, `ErrorSchema`).
Follow the entity-first form for new schemas; don't copy the legacy ordering.

## Field-level requirements

- **Every field gets a `description`**, and every non-obvious field gets at least one `examples`
  entry. Both surface as property docs in `/docs`.
- **Prefer a semantic `format` over a hand-rolled regex**: `t.String({ format: "uuid" })`,
  `t.String({ format: "date" })` (as `src/modules/integration/index.ts` and `src/modules/auth/me.ts`
  do), `t.String({ format: "email" })`.
- **Length, range, and pattern constraints belong in the schema**, not in the service.
  `t.String({ minLength: 1 })` is schema work; "this slug is already taken" is service work.
- **Dates.** The reference uses `t.Date()` so Elysia owns serialization. See "Differs from the
  reference" below for what ours do.
- **`t.Optional(...)` for "may be absent"; `t.Nullable(...)` for "may be `null`".** These are
  different. Only combine them when the column really is both nullable and optional.

**Differs from the reference: passwords.** The reference has a shared `StrongPassword` pattern
(`import { StrongPassword } from "@default"`) and every password field uses it. Ours has none: the
password policy is a minimum length read from `env.PASSWORD_MIN_LENGTH`, checked in
`src/modules/auth/password.ts`, which a static schema cannot express. A password field is
`t.String({ minLength: 1 })` in the schema (so an empty value is refused at the edge) and the policy
check stays in that one function. Do not write a fresh regex for a password field.

**Differs from the reference: dates.** The reference's dates are `t.Date()`. Ours are strings on
the wire: a calendar date is `t.String({ format: "date" })` (a site date, `2019-04-01`), and a
timestamp in a response is a string (`updatedAt: t.String()` in `src/libs/schemas.ts`), because the
Drizzle `date()` columns and the contracts package already carry them as strings and the web reads
them as such. A new field follows the type of the column it maps to; don't convert at the edge.

## Enums come from `@universe/contracts`, not from a hand-written union

The values of every domain enum are declared once, as a const array in `@universe/contracts`, and
three things read it: the database enum, the TypeBox schema and the client.

```ts
// packages/contracts/src/access.ts
export const ACCESS_MODES = ["view", "manage"] as const;
export type AccessMode = (typeof ACCESS_MODES)[number];

// src/db/schema.ts
export const accessMode = pgEnum("access_mode", ACCESS_MODES);

// a module's schema.ts (today src/libs/schemas.ts)
export const AccessModeSchema = t.UnionEnum(ACCESS_MODES);
```

**Differs from the reference.** The reference declares the values in the table file and derives the
TypeBox schema with `t.Enum(UserStatus)` from a const object (`userStatusEnum`, `UserStatus`,
`UserStatusEnum`). Ours live in `@universe/contracts` because the web needs them too, and the
schema uses `t.UnionEnum(ACCESS_MODES)`, which `src/libs/schemas.ts` already does for every enum.
See `schema.md` for the database side.

Never redeclare `t.Union([t.Literal("view"), …])` for a value that has a contracts constant — it
silently drifts from the `pgEnum` and the migration. When you add a member, it goes in the contracts
array, which changes the `pgEnum` and the TypeBox schema together, followed by `bun run db:generate`
(see [documentation.md](./documentation.md)).

**The one case where a literal union is right.** `t.Optional(t.UnionEnum(XS))` injects the _first_
value when the field is absent, so an omitted field on a PATCH silently becomes the first option. For
a field a caller may omit on an update, and above all for any privilege field, use a union of
literals written out by hand (as `CardLayoutSchema` and `ScopeUnion` in `src/libs/schemas.ts` do),
with an assertion that fails the build when it drifts from the contracts constant. The security side
of this is in `security.md`. Don't spell it as `XS.map(t.Literal)`: that widens the tuple and infers
every downstream value as `never`.

Never wrap a schema in `t.UnionEnum` again (`t.UnionEnum(AccessModeSchema)`). It builds an invalid
schema that compiles, then fails Elysia's response validator on first request, so every route using
it answers 500. Use the schema constant directly.

## List query schemas come from `datatableQueryParams` (not yet)

A list route's `query` schema is built once per module in that module's `schema.ts`, from a shared
builder, passing the repository's **exported** allow-lists:

```ts
import { roleFilterableFields, roleSortableFields } from "@repositories";
import { datatableQueryParams } from "@types";

export const RoleQuerySchema = datatableQueryParams({
  sortFields: roleSortableFields,
  filterFields: roleFilterableFields,
});
```

What that buys, and why the exports rather than a restated list:

- `sort` becomes a **closed union of the allowed values**, so `/docs` renders a dropdown carrying
  `defaultSort` as its default, and an unrecognised value is refused by validation.
- The `filter` object gets **one typed property per allowed key** — an enum key renders as a
  dropdown of its values, every other key shows the sample from `<entity>FilterExample`. This is
  what replaces a single opaque description blob.
- **That filter object is documentation, not validation.** Elysia strips `filter[<key>]` query
  parameters before the schema runs, so nothing there ever receives a value; the repository enforces
  both the key set and the enum ranges. See [repositories.md](./repositories.md), which owns the
  allow-lists, and [errors-and-responses.md](./errors-and-responses.md) for the refusal.
- Nothing can drift. The documented list and the enforced list are the same array.

The grammar is the reference's: `filter[key]=value` for filters and `sort` for ordering, with
`page`, `perPage` and `sortDirection` already described and defaulted by the builder — do not
redeclare them per module. Passing a hand-written array here defeats all three.

**Differs from the reference: the grammar is new to us.** Today a list route spreads a `listQuery`
object and adds `page` and `pageSize` by hand (`src/modules/auth/roles.ts`), and the filters are the
ADR-0013 `operator.value` grammar parsed through `FilterSpec` in `@universe/contracts`. ADR-0012 and
ADR-0013 yield to the reference on the list shape and `filter[key]=value` (their 2026-12-18
amendments); the rest of both stands. The builder, `@types`, the `<entity>FilterExample` constants
and the repository's `<entity>SortableFields` / `<entity>FilterableFields` exports are all **not
yet**; they land with the refactor (#247), web and API together.

## Response schemas

- Wrap the data schema in the envelope with `commonResponse(<DataSchema>, { include: [...] })`, or
  `commonPaginatedResponse(<ItemSchema>, { include: [...] })` for list endpoints (not yet; both come
  from `@utils` in the target). A bare TypeBox schema as `response` is wrong — the handler returns
  the envelope, so the schema must describe it. The envelope is in
  [errors-and-responses.md](./errors-and-responses.md).
- **Response fields are camelCase** (`createdAt`, `updatedAt`, `isAssigned`). In our Drizzle schema
  the TypeScript keys are already camelCase over snake_case columns (`createdAt: timestamp("created_at")`),
  so there is no mapping step: select the columns you return and name them in the schema.
- **Declare every field the handler returns.** Elysia strips properties the response schema does not
  name, so a field missing from the schema silently never reaches the client.
- Export response-shaped schemas separately from request-shaped ones, even when the fields overlap.
  A request that accepts `password` and a response that must never emit it are two schemas.
- **The response schema is the last guardrail against a leak.** Password hashes (`passwordHash`),
  token hashes and internal-only columns are left out. If a repository over-selects, the schema is
  what stops it reaching a client.

## Don't

- Don't validate in the handler. If you are writing `if (!body.email.includes("@"))`, that check
  belongs in the schema.
- Don't reuse an input schema as a response schema to save a few lines.
- Don't put a schema in `index.ts` because it is "only used once" — `schema.ts` is the home.
- Don't declare a field the route neither reads nor returns. The schema is a contract, not a wish
  list.
- Don't redeclare an enum as a literal union where a contracts constant exists (the PATCH case above
  is the one exception, and it is asserted against the constant).
- Don't put a TypeBox schema in `@universe/contracts`.
- Don't accept a privilege field (a role, a scope, a mode) in a request body; see `security.md`.

## Checklist for a new schema

- [ ] In the module's `schema.ts`, named entity-first, ending in `Schema`
- [ ] `import { t } from "elysia"`; no runtime logic in the file
- [ ] Every field has a `description`; non-obvious ones have `examples`
- [ ] Formats and length/range constraints are in the schema, not the service
- [ ] Enums come from the `@universe/contracts` constant; a PATCH enum is a literal union with a drift assertion
- [ ] A list route's `query` is built from the repository's exported allow-lists (not yet)
- [ ] Request and response schemas are separate; the response names every field and no secret
