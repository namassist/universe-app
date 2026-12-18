---
paths:
  - "apps/api/**"
---

# Rule: Elysia plugins (`src/plugins/`)

A plugin is a named Elysia instance that adds cross-cutting behaviour: authentication, request timing, error mapping. Ours sit in `src/plugins/` and are imported by the modules that need them.

This rule is slated to move out of `.claude/rules/` into docs (issue #246, "move `security.md` and `plugins.md` to docs"): it describes how `src/plugins/` is built more than it binds new code. Until it moves, treat it as a rule.

Written from the reference's `plugins.md` (136 lines). The reference's plugin set is a dependency-injected stack (`baseApp`, ten plugins, a DI container) and ours is a single file, so most of its sections have no counterpart. Differs from the reference:

- **The set of plugins.** The reference lists ten files under `src/libs/plugins/` consumed through `@plugins`. Ours has one file, `src/plugins/auth.ts`, imported by relative path (there is no `@plugins` alias, `tsconfig.json` has only `@repositories` and `@domain`). `BodyLimit`, `Di`, `Docs`, `ErrorHandler`, `Locale`, `Logger`, `Performance`, `RequestId` and `Security` plugins do not exist here. See "What the reference's other plugins map to".
- **No `baseApp`.** There is no global stack composed once and reused. `src/app.ts` builds the root instance directly, and each module chains what it needs (`.use(requireAuth)`).
- **Auth is macros, not a derive plugin with guards.** The reference's `AuthPlugin` derives `user` and the handler adds `PermissionGuard`. Ours resolves the session and the permission check in one `auth: { menu, mode }` macro ([rbac.md](./rbac.md)).
- **Naming.** The reference names files `<concern>.plugin.ts` and exports `PascalCasePlugin`. Ours is `auth.ts` exporting `requireAuth`, `requireSession` and `requireSelf` (a `require...` verb, because each is a gate), with Elysia `name`s of the form `area/thing`.

## The files that exist

| File                  | Export           | Macro     | Elysia `name`    |
| --------------------- | ---------------- | --------- | ---------------- |
| `src/plugins/auth.ts` | `requireAuth`    | `auth`    | `"auth/macro"`   |
| `src/plugins/auth.ts` | `requireSession` | `session` | `"auth/session"` |
| `src/plugins/auth.ts` | `requireSelf`    | `self`    | `"auth/self"`    |

`src/plugins/auth.ts` also exports the helper types and functions its macros share: `AuthOptions`, `toUserPrincipal`, `toPrincipal` and `sessionUser`.

What each macro is for:

- `auth: { menu, mode, allowDevice? }` is the permission gate. 401 without a session, 403 without the grant (never the other way round), and it injects `principal` and `permissions`. `menu` is a `MenuSlug` or a list of them, `mode` is `view` or `manage` (`manage` satisfies a `view` requirement, not the reverse). `allowDevice` widens reads for a paired display screen; a device session is still refused on any non-read method.
- `session: true` resolves whichever session is presented, without checking permissions. It is for logout, the session read and change-password, the three routes that must stay reachable while `mustChangePassword` holds.
- `self: true` is for a person asking about themselves (`/me`, the mobile app): no menu, a user session only, refused until the issued password has been changed.

Three more macros exist, owned by their modules and not by `src/plugins/`: `requireOps` (`"ops/guard"`, macro `ops`) in `modules/operations-center/index.ts`, `requireIntegration` (`"auth/integration"`, macro `integration`) in `modules/integration/auth.ts`, and the `opsMetrics()` plugin (`"ops/metrics"`) in `modules/operations-center/metrics.ts`, which `src/app.ts` mounts first on the root app. `integration/auth.ts` is deliberately separate from `plugins/auth.ts` so a service token and a user session are never confused.

### What the reference's other plugins map to

| Reference plugin                                                               | Ours                                                                                                                                                              |
| ------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SecurityPlugin`                                                               | `cors(...)` mounted inline in `src/app.ts`; no helmet or rate-limit plugin (the login throttle is `modules/auth/login-throttle.ts`)                               |
| `DocsPlugin`                                                                   | `openapi(...)` from `@elysiajs/openapi`, mounted inline in `src/app.ts` ([openapi.md](./openapi.md))                                                              |
| `ErrorHandlerPlugin`                                                           | an `.onError(...)` on the root app in `src/app.ts`; the error classes that will replace it are **not yet** ([errors-and-responses.md](./errors-and-responses.md)) |
| `PerformancePlugin`                                                            | `opsMetrics()`, which times and counts every request for the Operations Center                                                                                    |
| `LoggerPlugin`, `RequestPlugin`, `LocalePlugin`, `BodyLimitPlugin`, `DiPlugin` | none; no request id, no logger plugin ([clean-code.md](./clean-code.md)), no i18n, no body-limit plugin, no DI container                                          |

A new plugin is written when behaviour is shared by several modules and cannot be a plain function. Do not move the inline `cors`, `openapi` or `onError` out of `app.ts` as a drive-by; that is a refactor with its own ticket.

## Shape

```ts
export const requireAuth = new Elysia({ name: "auth/macro" }).macro({
  auth(options: AuthOptions) {
    return {
      async resolve({ cookie, headers, request, status }) {
        // ...
        return { principal, permissions };
      },
    };
  },
});
```

- The file is `src/plugins/<concern>.ts`, the export is a `require<Gate>` or a camelCase plugin name, and the Elysia `name` is `"<area>/<thing>"`.
- A module composes the plugin with `.use(requireAuth)` and then declares `auth: { menu, mode }` on each route. The macro is what makes the OpenAPI spec accurate: declare it per route, not once for the group.
- A macro's `resolve` is returned unconditionally and honours its flag inside. Short-circuiting the macro itself (`if (!enabled) return`) makes it infer as `undefined | { resolve }` and the injected properties vanish from every handler's context. `requireSession` carries a comment saying so; keep it.
- A plugin returns a refusal with `status(401 | 403 | 404, body)` today. Once the error classes exist, a plugin throws one of them instead ([errors-and-responses.md](./errors-and-responses.md)); that is **not yet**.
- Plugins do **not** register routes.
- Plugins may `.use()` other plugins; `src/plugins/auth.ts` composes none today.

## Composition: the root app

`src/app.ts` is the only place plugins are composed globally, in this order:

```ts
export const app = new Elysia()
  .use(opsMetrics()) // first: its clock starts before CORS, auth and validation
  .use(cors({ ... }))
  .use(openapi({ ... }))
  .onError(...)
  .get("/health", ...)
  .use(api); // new Elysia({ prefix: "/v1" }) with every module's routes
```

The order is a dependency chain, not a preference: `opsMetrics()` is first so the rejections of CORS and auth are timed and counted too. Don't reorder without tracing what reads what.

**A new global plugin goes on the root app in `src/app.ts`**, not into each module by hand. Everything under `api` is mounted under `/v1`; the root-level `/health` is the one route outside it.

## Scope: `as: "global"` is load-bearing

A bare `.derive(...)`, `.resolve(...)`, `.onBeforeHandle(...)` or `.onAfterHandle(...)` is scoped **local** by Elysia: it applies only to routes declared inside that plugin instance, which, for a plugin that declares no routes, is none at all. `opsMetrics()` shows the pattern: its `onError` and `onAfterResponse` pass `{ as: "global" }` so they see every route, and its `onRequest` takes no scope because it always runs app-wide.

So: **when you add a lifecycle hook or a derive to a plugin that must see every route, pass `{ as: "global" }`**, and verify it by request rather than by reading. The macros in `src/plugins/auth.ts` are the opposite case on purpose: they apply only to a route that declares the macro, so each module chains `requireAuth` itself.

Authentication proves _who_; it does not decide _whether_. In ours the same macro does both, so a route that declares `auth: { menu, mode }` is both authenticated and permission-checked. A protected route without it is open.

## Plugin dependencies on modules

`src/plugins/auth.ts` imports `modules/auth/service` (sessions, users, permissions). ADR-0011 allows this (a plugin is the module's adapter into Elysia) and ADR-0016 lists `plugins/auth.ts` among its legacy exceptions, so it is not a pattern to copy. A new plugin does not import a module: what it needs moves to `libs/` ([shared-code.md](./shared-code.md)).

## Don't

- Don't hold per-request state on a plugin. Instantiated middleware (cors) is fine; a module-level mutable variable is not. `opsMetrics()` keeps its per-request state in `WeakMap`s keyed by the `Request`, inside the factory, and that is the pattern. Per-request data goes on the context via `.derive` or `.resolve`.
- Don't put business logic in a plugin. Resolving a session and its grants is plugin work; deciding what a user may then do with a record is a service's.
- Don't build an error response ad hoc in a new plugin. Use the refusal shape the module returns today until the error classes exist ([errors-and-responses.md](./errors-and-responses.md)).
- Don't reuse an existing `name`. Elysia silently drops the second `.use()`, and the symptom is a plugin that "does nothing" for no visible reason. `opsMetrics()` passes `seed: slowMs` so two instances with different options are not deduped.
