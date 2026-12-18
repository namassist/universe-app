---
paths:
  - "apps/api/**"
---

# Rule: Authorization (the `auth` macro)

Authentication and authorization are one declaration here and both are opt-in per route. The `auth`
macro (`src/plugins/auth.ts`) proves **who** the caller is (a session) and decides **what** they may
do (a menu and a mode) in one `resolve`. A route that does not declare it is not gated at all: it is
open to anyone who can reach it, signed in or not.

There is no framework-level default here: nothing scans routes and rejects the ungated ones. A new
route with no `auth` option is public. That is the failure mode this rule exists to prevent.

**Differs from the reference: `auth: { menu, mode }` replaces `AuthPlugin`, `PermissionGuard` and
`RoleGuard`.** The reference proves identity with a plugin and then checks a permission string such
as `"role list"` or a role name such as `"superuser"` in `beforeHandle`. Our permission model is
menu-based: a role holds a **mode** (`view` or `manage`) on a **menu**, and a role also has a
**scope** (`all`, `dept`, `self`) that says how much of the workforce its holder sees
(`apps/api/docs/rules.md`, README "Conventions worth keeping"). So the gate is a macro on the route,
the reference's two guard classes do not exist, and there is no `superuser` bypass. A role that may
do everything is a role that holds `manage` on every menu (`MENU_SLUGS`, `src/db/seed.ts`).

## The macro and its siblings

All three live in `src/plugins/auth.ts`, each an `Elysia` plugin with a `name` so it is deduplicated
(see [elysia.md](./elysia.md)). The module chains the one it needs with `.use(...)` above the routes.

| Macro            | Route option                         | Use it for                                                                                                   |
| ---------------- | ------------------------------------ | ------------------------------------------------------------------------------------------------------------ |
| `requireAuth`    | `auth: { menu, mode, allowDevice? }` | Every route that belongs to a menu. The default for anything protected.                                      |
| `requireSession` | `session: true`                      | Logout, session and change-password: reachable while a password change is still pending.                     |
| `requireSelf`    | `self: true`                         | A person asking about themselves (`/me`, the mobile app). No menu: it answers only for the caller's own NIK. |

`requireAuth` resolves the session (cookie or `Authorization: Bearer`, the same opaque id), loads the
cached principal and permission set, and injects `principal` and `permissions` into the handler
context. `requireSession` and `requireSelf` inject `sessionId` and `principal`.

Two more macros exist outside `src/plugins/` because they belong to one module and are not about a
role: `requireOps` (`ops: true`, the Operations Center's own password, `src/modules/operations-center/index.ts`)
and `requireIntegration` (`integration: "<scope>"`, a per-service token, `src/modules/integration/auth.ts`).
They guard those two subtrees only; do not reuse them for a route that belongs to a menu.

## The `auth` option

```ts
auth: { menu: "roles", mode: "manage" }
```

- `menu` is a `MenuSlug` from `@universe/contracts` (`MENU_SLUGS` in `packages/contracts/src/access.ts`).
  A slug names a page that exists in code, so adding a menu is a code change plus a seed, never a
  runtime insert. A list (`menu: ["display-fleet", "display-attendance"]`) means any one of them
  authorizes the route; the handler narrows further when it must.
- `mode` is an `AccessMode`: `"view"` or `"manage"` (`ACCESS_MODES`). `manage` satisfies a `view`
  requirement; `view` never satisfies `manage`. There is no `none`: the absence of a permission row is
  what "no access" means.
- `allowDevice: true` lets a paired display's device session read the route. It is display data only:
  a device session is still refused on every mutating method (anything but `GET`, `HEAD`, `OPTIONS`),
  so it widens reads and nothing else. Never set it on a route that returns scoped person data.
- The macro answers **401 before 403**: no session is `unauthenticated`, a session without the grant
  is `forbidden`. A caller who must change the issued password is refused 403
  `password_change_required` on every route except the `requireSession` ones.

How those refusals are shaped is defined once, in [errors-and-responses.md](./errors-and-responses.md).
The macro answers today with `status(401, …)` and `status(403, …)`; that is the macro's own
legacy, to be moved to the thrown classes with the refactor (#247). Do not copy it into a handler.

## Where the gate goes

In the route's contract (the third argument), never inside the handler body:

```ts
export const rolesRoutes = new Elysia({ prefix: "/roles", tags: ["roles"] })
  .use(requireAuth)

  .get(
    "/",
    async ({ query, principal }) => {
      /* ... */
    },
    {
      auth: { menu: "roles", mode: "view" },
      query: RoleQuerySchema,
      detail: {
        summary: "List roles",
        description:
          "Retrieve a page of roles. Requires 'view' access to the roles menu.",
      },
      response: commonPaginatedResponse(RoleListSchema, {
        include: [200, 401, 403, 422, 500],
      }),
    }
  );
```

`resolve` runs before the handler, so a refusal costs no query. A check inside the handler runs after
the handler has started and is easy to skip on the next route someone adds by copy-paste. The macro is
also what keeps the generated OpenAPI document accurate: declaring it per route is what lets a mobile
client see which routes are guarded (`src/plugins/auth.ts`, header comment).

`commonPaginatedResponse` is **not yet**; today's routes declare `response: { 200: Schema, … }` by
hand. See [handlers.md](./handlers.md).

## Scope is the second half of the gate

The menu and mode decide whether the caller may use the route. **Scope** decides which rows. It lives
in the `where` clause, not in the macro and not after the rows are fetched:

- `scopeWhere(principal, { dept, self })` and `nikInScope(principal, nik)` in
  `src/modules/auth/scope.ts` build the predicate. Pass the table's department column and NIK column;
  a table with neither yields an empty set.
- It **fails closed**: a scope with no meaningful column, a NIK that matches no employee, or a device
  principal yields nothing, never the full collection.
- **Write routes respect scope the same way read routes do.** The dept-scope bug class came from write
  routes reaching past it (`.claude/rules/security.md`, rule 2).
- The service gets scope as a plain value taken from `principal`, never the HTTP context. See
  [services.md](./services.md).

`scope.ts` sits in a module today; where it lands when shared code moves to `libs/` is the refactor's
decision (#247). Until then cite it where it is.

## Menu slugs come from the contracts, not from your imagination

`MENU_SLUGS` in `@universe/contracts` is the whole catalogue (kebab-case:
`"display-fleet"`, `"fleet-allocation"`, `"users"`, `"roles"`), and the role editor, the seed
(`src/db/seed.ts`) and the API boundary all validate against it (`isMenuSlug`; `roles.ts` rejects an
unknown slug with 422 `unknown_menu_slug`). A route naming a slug not in the list does not compile,
because `MenuSlug` is a union. A route naming a slug no role holds fails **closed**: nobody reaches it.

If a route genuinely needs a menu that does not exist, add the slug to `MENU_SLUGS`, its label to
`MENU_LABELS`, and the seed in the same change, and say so in the PR. Do not point a route at a menu
that is merely close.

## Privilege-granting routes sit behind `manage` on their own menu

Routes that can escalate privilege or take over an account (change what a role grants, assign a role
to an account, reset a password, issue an integration token) are gated on `mode: "manage"` of the menu
that owns them: `roles`, `users`, `integrations` (`src/modules/auth/roles.ts`, `users.ts`,
`src/modules/integration/clients.ts`). Never on a `view`. The caller's own account is refused where
resetting it would lock them out (the `own_account` refusal in `users.ts`).

**A privilege field never appears in a request body.** A body that carries `role`, or an optional
enum that defaults to its first member, turns a signup into an admin (`.claude/rules/security.md`,
rule 1). A route that must assign a role takes it from a `manage`-gated admin route and validates the
value against the roles the account may hold; it is never a free field on a public or self-service
body.

## `403` must be in the response schema

A route with an `auth` option can return 401 and 403, so both belong in its `response`
(`commonResponse(..., { include: [...] })` once the toolkit exists). A route with no gate must **not**
list them: the spec would advertise a status nothing can produce. The reverse mistake is worse: a
gated route missing `403` under-documents a real outcome. Today's baseline lists `401` and `403` on
`/v1/roles/` (`apps/api/docs/openapi-baseline.json`).

## Checklist for a new protected route

- [ ] The module chains `.use(requireAuth)` (or the sibling it needs) above this route.
- [ ] The route declares `auth: { menu, mode }`, with `mode: "manage"` for anything that writes.
- [ ] The `menu` is a slug in `MENU_SLUGS`; a new menu also updates `MENU_LABELS` and the seed.
- [ ] A scoped read or write builds its predicate with `scopeWhere` / `nikInScope`, passed in from
      `principal`.
- [ ] `allowDevice` is set only on a read of display data.
- [ ] Privilege-granting or account-takeover routes require `manage` on `roles`, `users` or
      `integrations`, and no body schema carries a privilege field.
- [ ] `401` and `403` are in the `include` array.
- [ ] The `detail.description` states the requirement in words, e.g. "Requires 'view' access to the
      roles menu."
- [ ] `bun run openapi:check` is run; a new route changes the baseline on purpose and the PR says so
      (see [openapi.md](./openapi.md) and [routes.md](./routes.md)).

## Don't

- Don't rely on the URL prefix for authorization. `/v1/roles` is not a security boundary; only the
  per-route `auth` option is. The web proxy and shell are user experience, not the boundary.
- Don't inline `if (principal.scope !== "all") throw ...` or a hand-written permission check in a
  handler: declare the macro, so the 401-before-403 order, the device rules and the error shape stay in
  one place.
- Don't put `.use(requireAuth)` on a parent instance and assume the children are gated. The macro
  only applies to routes that declare the option, and a plugin applies to what is chained after it
  (see [elysia.md](./elysia.md)).
- Don't catch the macro's refusal to soften it into an empty list or a 200. A caller who may not read
  something gets a 403.
- Don't mix a user session and a device session: a kiosk uses its own cookie and principal
  (`.claude/rules/security.md`, rule 3). Check `principal.kind` before reading `principal.scope`.
- Don't add a menu slug without adding it to `MENU_SLUGS`, `MENU_LABELS` and the seed in the same
  change.
- Don't short-circuit a macro itself when you add one (`if (!enabled) return`): the injected
  properties then vanish from every handler's context. Return the `resolve` unconditionally and
  honour the flag inside it (comment in `requireSession`).
