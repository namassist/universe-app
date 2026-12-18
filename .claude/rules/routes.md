---
paths:
  - "apps/api/**"
---

# Rule: Route structure and where the route list lives

## Convention: versioned, resource-named, composed by prefix

Every route lives under `/v1`. A route's full path is the concatenation of the `prefix` on each
Elysia instance it passes through: the `api` group in `src/app.ts` carries `/v1`
(`API_VERSION` from `@universe/contracts`), the module carries its own prefix, and the route adds its
segment. `rolesRoutes` (`prefix: "/roles"`) mounted in `api` answers `GET /v1/roles/`.

**Differs from the reference: there is a `/v1` prefix.** The reference has no global prefix and no URL
versioning. Ours does because web deploys in lockstep with the API but a shipped mobile build does
not: users sit on an old version for weeks, and adding the prefix later means touching every route and
every client (comment in `src/app.ts`). A module never sets `/v1` itself; only the `api` group does.

Two things sit outside `/v1`: `GET /health` on the root app, and the generated document at
`/openapi` and `/openapi/json` (see [openapi.md](./openapi.md)).

Resource segments are kebab-case (`/roles`, `/bus-schedules`, `/fingerprint-machines`,
`/fleet-allocation`). Collections of rows are plural; a feature area or a singleton is a singular
noun (`/dashboard`, `/me`, `/auth`). Follow the neighbouring modules rather than renaming one side.

Access is enforced by the per-route `auth` option, never by the path. `/v1/roles` is not a security
boundary. See [rbac.md](./rbac.md).

## Method conventions

| Operation | Verb + path              | Body status |
| --------- | ------------------------ | ----------- |
| list      | `GET /<resource>`        | 200         |
| create    | `POST /<resource>`       | 201         |
| detail    | `GET /<resource>/:id`    | 200         |
| update    | `PATCH /<resource>/:id`  | 200         |
| delete    | `DELETE /<resource>/:id` | 200         |

**Use `PATCH`, never `PUT`.** A sub-resource action gets a trailing segment on the id
(`POST /v1/devices/:id/pairing`, `POST /v1/integration-clients/:id/rotate`) and keeps the parent
resource's menu unless the action genuinely warrants its own (see [rbac.md](./rbac.md) on
privilege-granting routes). A read that is not one of the five (`/export`, `/matrix`, `/options`) is a
`GET` with its own static segment (`/v1/roles/export`).

**Differs from the reference: the list and create routes pass `"/"`, not `""`.** The reference passes
`""` so the path has no trailing slash. Every module here passes `"/"`, so the committed document
carries `/v1/roles/` with the slash (`apps/api/docs/openapi-baseline.json`), clients call that path,
and `bun run openapi:check` fails on any change to it. Match the module you are in. Changing the
slash is a contract change and is out of scope for a rule.

**Legacy: one `PUT` exists** (`PUT /v1/allocation-priority/`, `src/modules/allocation/priority.ts`).
New code uses `PATCH`; the route stays until a contract change is meant.

## The route list is the OpenAPI baseline

**Differs from the reference: there is no hand-kept route map in this file.** The reference carries a
"Current route map" table and says to keep it current. We do not, because a table in prose goes stale
and the repository already holds the list in a file that cannot:
**`apps/api/docs/openapi-baseline.json`** is the composed app's generated OpenAPI document, one entry
per path and method, with each route's tag, summary, parameters and the statuses it answers. CI runs
`bun run openapi:check` (`.github/workflows/ci.yml`, in `apps/api`), which fails when the app's
document differs from the baseline. So the list of routes is always the baseline, and it is always
true.

What follows from that:

- To find a route, read or search the baseline; do not trust a copy in prose.
- Adding, renaming, re-gating or removing a route changes the baseline in the same change:
  `bun run openapi:dump --write`, then say so in the PR. A refactor that is meant to change nothing
  must leave it untouched; an empty diff is the proof (ADR-0011).
- The guard on each route is in the route's source (`auth: { menu, mode }`), not in the baseline: the
  document lists the statuses `401` and `403`, not the menu. Read the module.

## OpenAPI tagging

Tags are set once per module in the Elysia constructor and inherited by every child route:

```ts
new Elysia({ prefix: "/roles", tags: ["roles"] });
```

**Differs from the reference: flat, lowercase tags set on the constructor, not `detail.tags`.** The
reference nests tags as `Settings/Users` and sets them under `detail`. Ours are one lowercase word
per module that matches its prefix (`auth`, `roles`, `users`, `devices`, `fleet-allocation`,
`mobile`), because our modules are flat and the constructor option is what every module uses today.
Do not repeat a tag per route.

`src/app.ts` lists a description for the tags it documents (`auth`, `roles`, `users`, ...); a module
whose tag is missing there still appears in the document, with the tag and no description. Add the
description when you add a module. The reference's "set `security: []` on a public module" rule does
**not** apply: our document declares no global security requirement, so a public route needs nothing;
the one scheme it declares is `integrationToken`, set per route on the integration routes
(`src/modules/integration/index.ts`).

## Registering a route

1. Define it in the module's `index.ts` (see [handlers.md](./handlers.md)).
2. Make sure the module is mounted: `.use(<name>Routes)` in the `api` group of `src/app.ts`.
   There is no `src/modules/index.ts` and no nested parent to compose into (see
   [modules.md](./modules.md)).
3. Run `bun run openapi:dump --write` and review the baseline diff: it should be exactly the route you
   added. The PR says the contract changed.

## Don't

- Don't invent a route map here or in another doc; point at the baseline.
- Don't change a path, a verb or a status on a shipped route to match this rule without the PR saying
  the contract changed. Mobile builds in the field depend on them.
- Don't put a route outside the `api` group unless it is `/health` or the document.
- Don't use `PUT`.
