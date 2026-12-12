# universe-app

Monorepo: Elysia (Bun) API + Next.js web, with a mobile client to follow.

```
apps/
  api/         Elysia on Bun — :3001
  web/         Next.js 16 App Router — :3000
packages/
  contracts/   Types + constants shared with the browser. Nothing server-only.
```

## What UNIVERSE does

UNIVERSE automates the one decision that sets the tone of a mining shift:
**putting a qualified, fit operator on every unit the moment the shift starts.**
When a unit's regular operator is on leave, fails Fit To Work, or never clocks
in, that unit would otherwise sit idle — and an idle unit is lost production.
UNIVERSE fills the gap automatically from a pool of spare operators, so the
target is **zero unit downtime at the start of the shift.**

### The allocation model

- **Roster first.** An admin (or any role with the right) uploads the monthly
  roster; every operator's shifts for the month come from it — spares included,
  so a spare is never an ad-hoc call-up.
- **Two operators per unit.** Each unit is crewed by two fixed operators on
  opposite shifts (one day, one night) so the same machine runs around the
  clock. Operators with no unit of their own fall into the **spare pool.**
- **Two gates to operate.** Before taking a unit an operator must clear **Fit To
  Work** (sleep hours, uploaded from a separate app and read straight from the
  database) and **fingerprint** attendance (owned by another app — UNIVERSE only
  ingests the resulting check-in data).
- **The core job — fill the gaps.** If a fixed operator is off, on leave, or
  fails FTW/attendance, their unit goes empty and is handed to a spare. This
  substitution is the whole point of the product.
- **Priority by readiness + skill.** Among spares, whoever clears FTW and
  fingerprint _earliest_ is preferred for an empty unit — but only when their
  **skill matches the unit.** Skill is the operator's SIMPER code; a unit can
  only go to a spare whose SIMPER covers it.

### PLAN vs ACTUAL

Fleet Allocation has two layers:

- **PLAN** is the standing pairing — at most two operators per unit. It carries
  no shift information: which of them drives on a given shift is read from the
  roster (`D`/`N`), not from the pair (the Day/Night pair rule was dropped on
  2026-09-23).
- **ACTUAL** is the board built for each shift by the `spare-validate` stage
  (and regenerable from the Actual tab). It is driven by the units in
  allocation, keeps a standing operator who passes the gates, fills the empty
  units from the spare pool, and is what the fleet TV displays render.

See `GLOSSARY.md` for the terms and `docs/adr/` for the decisions behind them.

### The timeline

Allocation runs against a schedule that is **data** (`timeline_stages`, edited
on the Timeline menu), never hard-coded. Seeded for a new installation, day
shift (night is the same twelve hours later):

- **04:00** — shift start; walls turn over, FTW pulling begins
- **04:30** — live listening opens on every active machine
- **05:22** — Fit To Work upload deadline
- **05:25** — first fingerprint deadline
- **05:26** — the board is built (`spare-validate`)
- **05:28** — second fingerprint: spares collect their slip
- **05:30** — buses depart

Taps are read from the fingerprint machines directly — every active machine is
both listened to live and pulled; inactive ones are ignored — not from Nakula.
FTW is pulled from savera.

### Units & competencies

- **FTW is per-unit.** Some units require an FTW upload before use; others only
  require attendance.
- **Some units are department-scoped.** A unit may be operable only by a
  specific department, while others are global.
- **SIMPER is the skill key.** An employee's SIMPER record carries a category
  (F = full permit, P = probation), a number, an expiry, and a skill list drawn
  from the SIMPER codes on the unit master. Matching a spare to an empty unit is
  a SIMPER-code match.

### Roles

Access is server-enforced. Roles are database rows, seeded with the seven below
and editable at runtime through the Roles screen; permissions are rows of
(role, menu slug, mode) where mode is `view` or `manage`, and the absence of a
row means no access. `MENU_SLUGS` stays static in `@universe/contracts` — a
slug names a page that exists in code — so menus are a code change while roles
are data.

Every role also carries a data **scope** (`all` / `dept` / `self`) that filters
what it may see. `dept` and `self` both resolve through the caller's NIK to its
employee record, so both require the account to carry one; departemen is
deliberately not duplicated onto the account.

The organisation those scopes resolve through is a chain, not three lists: a
**department belongs to one company** and a **position to one department**, and
each is unique per owner rather than globally. That is what lets two companies
each run a `MINING OPERATION` and every department have its own `ADMIN` — which
a flat catalogue cannot express, since the first row to claim a name owns it
installation-wide. An employee still carries all three keys, and the API checks
that they describe one place: three ids that each resolve but do not fit
together is a person who works nowhere, and no foreign key can catch it.
The owner is set when a record is created and never edited — moving a
department between companies would move everyone filed under it.

A position also carries **`fleetAllocation`**: whether someone holding it is
allocated a unit. It sits on the job rather than on the person because that is
the question it answers — whether an operator is in today's allocation is a
roster question, but whether a payroll officer could ever be is a property of
the post. It defaults to false, so a position nobody has classified is left out
rather than silently offered a dump truck.

Sessions are opaque ids in Redis, delivered as an httpOnly cookie to the web
app or as an `Authorization: Bearer` header to a mobile client — one session
store, two transports. Nothing about identity or permissions travels in the
token, which is what lets a permission revoked through the Roles screen apply
on the caller's very next request rather than at token expiry. A web session
slides on a 4-hour idle window but expires 12 hours after issuance regardless:
one shift's length, so a session left open on a shared terminal does not carry
into the next crew's shift.

Display TVs are a third kind of principal: paired once through a single-use
link, read-only, confined to `/display/*`, and revocable individually. They
carry no role, no scope, and no NIK. Their `online` state is derived from a
heartbeat rather than asserted: reading `GET /v1/display/:kind` _is_ the
heartbeat, and the kiosk pages poll it for their running-text content, so a TV
that has content is by definition one that has just reported in.

The web proxy and shell are user experience, not the boundary — every API
route re-checks session, permission, and scope independently. Accounts are
provisioned in bulk by uploading a spreadsheet; initial and reset passwords
come from configuration and cannot survive first login.

The seven seeded roles, each scoped to how much of the workforce it can see:

- **Superadmin** — workforce across every division; read/write on all menus.
- **Admin** — own division only. Writes Employees, Roster Data, Roster Revision,
  Attendance; reads the dashboards, Fit To Work, Unit Status, Fleet Allocation,
  Fleet Setting.
- **Manajer** — own division only. Writes Revision Approval; reads everything
  else in the operations set.
- **Manpower** — cross-department, plus display and fleet configuration.
  Read/write across its whole set: the dashboards, Fit To Work Display,
  Fingerprint Monitoring, Unit Status, Fleet Allocation, Fleet Setting, all
  master data, and Settings.
- **Medic** — workforce across every division. Writes Fit To Work; reads the
  dashboards, Fit To Work Display, and Employees.
- **User** — themselves only. Writes their own Fit To Work; reads Dashboard,
  Employees, Roster Data, Roster Revision, Attendance. On the mobile app, also
  their own coming shift, past seats and notifications (`/v1/me`, no menu).
- **Pengawas Lapangan** — every formation, read only, on the mobile app: Fleet
  Allocation, Unit Status, the dashboards, Reports, Scan ID Card and
  Notifications.

### Scalable, secure, fast — non-negotiables

These are operating constraints, not aspirations. Today's fleet is **500–1000
units and roughly 2000 employees**, and the design has to hold at that size and
leave room to grow past it:

- **Scalable.** Allocation resolves the whole fleet — up to a thousand units
  against two thousand operators, spares included — every shift. Rosters, FTW
  records, and fingerprint check-ins arrive in monthly and daily batches at that
  volume, so ingestion and the matching pass are sized for the full fleet, not a
  sample of it.
- **Secure.** The data is workforce PII and attendance — who is fit, who showed
  up, who is on leave. Role scoping (the matrix above) is an access boundary, not
  a UI convenience, and it is enforced on every API route; FTW and
  fingerprint data crossing from external apps is read-only and never widened by
  UNIVERSE.
- **Fast.** The whole allocation runs against a five-minute window — spares are
  validated at 05:25 and buses leave at 05:30. The generation and its displays
  have to settle in seconds, because every minute of delay is a minute a fit
  operator waits for a unit assignment.

> Authentication, RBAC, User Management, the master catalogues, the unit
> registry, the employee register, the roster (upload / revision / approval),
> display content, and the allocation timeline are wired to the API.
> Still a **static design port** — sample data, no persistence, mutations are
> toast-only: Dashboard, Attendance, Fit To Work, Unit Status, Fleet Allocation,
> and Fleet Setting.
> Those last screens read master data from the API for their dropdowns and
> filters, so a value added in a master menu appears in them immediately — only
> their own records are still sample. The allocation engine and the external
> FTW/fingerprint integrations above remain the target the design is built
> toward; the timeline now fires on schedule, into hooks that are documented
> no-ops until that engine lands.
>
> With the employee register persisted, the matching relation the product turns
> on is closed on both sides: `employee_skills → simper_codes ← units` means
> "which spares may take this unit" is one query, even though the engine that
> asks it does not exist yet. Two consequences worth knowing before provisioning
> a site: a `dept`-scoped account resolves its department **through** its NIK's
> employee record, and the account import refuses a NIK the register does not
> carry — so employees are imported first and accounts second.
>
> The roster now answers the first question allocation asks — _who is scheduled
> for this shift today_ — and adds a third step to that provisioning order:
> employees, then accounts, then rosters, because every roster row has to find
> its NIK in the register. A roster is a **monthly document per department**;
> re-uploading a month archives the previous document rather than overwriting
> it, so an archived grid still renders exactly as it stood. Its spreadsheet is
> the first with a width that is not constant —
> `no | nik | nama | departemen | posisi | 01 Aug 26 … `, decided by the month
> the operator states rather than by anything in the file. The template is not a
> blank form: it arrives carrying that department's active employees, so the
> only thing left to type is the codes.
> Approving a revision writes the new code straight onto the roster day, which
> is why the morning query stays one indexed read; the `from → to` chain on the
> entry is the history. Nothing is seeded: an empty roster is a valid state, and
> an invented one for two thousand people would be mistaken for real.

## Getting started

```bash
bun install
cp apps/api/.env.example apps/api/.env
cp apps/web/.env.example apps/web/.env.local
# fill in DATABASE_URL, SUPERADMIN_PASSWORD and DEFAULT_USER_PASSWORD, then:
bun run --cwd apps/api db:migrate
bun run --cwd apps/api db:seed   # roles, superadmin, master catalogues, sample fleet & crew
bun run dev          # turbo runs api + web together
```

Sign in at http://localhost:3000/login with `SUPERADMIN_IDENTIFIER` and
`SUPERADMIN_PASSWORD`. The seed is idempotent, so re-running it is safe — it
recreates the bootstrap account if it is ever lost, and leaves roles an
administrator has edited alone. Master catalogues are seeded by name and skip
what already exists; the sample fleet, the sample workforce, and the sample
accounts go in **only when their table is empty**, so a database that has ever
held a real unit or a real person can never receive an invented one.

The sample workforce is generated from one tree — two companies, fourteen
departments, forty-eight positions, a hundred and sixty-eight people. Every
department gets an `admin` and a `manajer` account, each mining department also
gets a `self`-scoped `user`, and the two roles that belong to no department —
`manpower` and `medic` — get one account each, filled from a real post (HRM and
the site clinic) because a login nobody can look up in the register is not a
person. Generated but not random: every NIK, name and date is a function of the
person's index, so two runs produce the same register and a screenshot naming a
NIK still means something tomorrow.

`db:seed:fresh` empties the workforce, the three owned catalogues, the sample
fleet and the roster before seeding, keeping only the bootstrap superadmin. It
is a separate script rather than a flag on `db:seed` because it is the one
destructive thing here, and it refuses to run with `NODE_ENV=production`.

- Web: http://localhost:3000
- API: http://localhost:3001/health — reports `database`, `cache`, and both upload directories separately, 503 if any is down
- OpenAPI: http://localhost:3001/openapi

## Code style & tooling

Prettier formats, ESLint lints, and a Husky `pre-commit` hook runs `lint-staged`
so nothing unformatted or unlinted lands in a commit. The hook only touches
staged files; it is not a substitute for `bun run lint` in CI.

```bash
bun run format         # prettier --write across the repo
bun run format:check   # verify formatting (use this in CI)
bun run lint           # eslint every package
bun run lint:fix       # eslint --fix every package
```

- **One ESLint config at the root** (`eslint.config.mjs`), scoped per package
  with `files`. It has to live at the root, not per package, because the
  pre-commit hook runs `eslint` from the repo root — a config nested in
  `apps/web` would be invisible to it. `typescript-eslint` covers `apps/api` and
  `packages/*`; `eslint-config-next` covers `apps/web`; `eslint-config-prettier`
  runs last so lint rules never fight the formatter.
- **All lint/format tooling is a root devDependency**, not per package. Bun's
  isolated linker only exposes a package's deps inside that package, so a plugin
  declared in `apps/web` cannot be resolved when the tool runs from the root.
  Keep new shared tooling at the root for the same reason.
- **Prettier style is `semi: true`, double quotes, `printWidth: 80`.**
  `apps/web` extends it with import sorting and the Tailwind class sorter.
- **No arbitrary hex colors in `className`** (`bg-[#fff]`) — ESLint rejects them;
  use a design token from `app/globals.css`.
- **`.editorconfig` + `.vscode/`** are committed: install the recommended
  extensions and format-on-save matches the hook, so you rarely hit it.

## Operations Center

`/ops` is a read-only monitoring page — infrastructure, API traffic, today's
muster, devices and active users — opened with its own password rather than an
account. It is off until `OPS_PASSWORD_HASH` is set (`bun run --cwd apps/api
ops:hash` prints one); see `docs/prd.md` → _Operations Center_ and
`docs/deploy.md`.

## Mobile app

The phone app is a separate repository, `universe-mobile`, and calls this API
as a client. It keeps no list of the routes it calls: each is hard-coded in one
`*Api.kt` file per area under `shared/src/commonMain/kotlin/com/example/universe/core/network/api/`,
with the response shapes beside them in `network/dto/`. Its `docs/openapi.json`
is a snapshot of this whole API, not the subset it uses. To learn whether a
route is in use, search those `api/` files for its path.

A change to the shape of a route the phone calls is a contract change: say so
in the PR, because the phone breaks until its own repository follows.

## AI coding workflow

Agent work follows [mattpocock/skills](https://github.com/mattpocock/skills),
installed per machine as a Claude Code plugin:

```bash
claude plugin install mattpocock-skills@claude-plugins-official
```

Work starts with `/grill-with-docs`, then `/to-spec` and `/to-tickets`, and is
built with `/implement-spec` (or `/implement` for one ticket). Domain terms
live in `GLOSSARY.md`. The root `CLAUDE.md` says how each step is done in this
repo and which two steps need human approval.

```bash
bunx skills update                 # bump the committed ElysiaJS skill (.agents/skills/elysiajs, pinned in skills-lock.json)
```

Code navigation uses [codebase-memory-mcp](https://github.com/DeusData/codebase-memory-mcp),
a code-graph MCP server installed per machine:

```bash
curl -fsSL https://raw.githubusercontent.com/DeusData/codebase-memory-mcp/main/install.sh | bash
codebase-memory-mcp cli index_repository --repo-path "$PWD"   # or ask the agent to "index this project"
```

A newly installed skill or command is picked up by the _next_ agent session.

## Database

Postgres via Drizzle, Redis via ioredis. Both live in the shared dev containers
under `~/Workspaces/databases`, which host several projects. This one owns the
Postgres role and database `universe_app` and Redis db index 2 — never point at
another database or index on those containers.

```bash
bun run --cwd apps/api db:generate   # schema change -> SQL migration
bun run --cwd apps/api db:migrate    # apply pending migrations
bun run --cwd apps/api db:seed       # roles, permissions, bootstrap superadmin
bun run --cwd apps/api db:studio     # browse data
```

Schema lives in `apps/api/src/db/schema.ts`, migrations are committed under
`apps/api/drizzle/`. Enum values come from `@universe/contracts` so the database,
the API schema, and the client cannot drift apart.

Use `isUniqueViolation(error, 'constraint_name')` from `src/db` rather than
checking `error.code` — Drizzle wraps driver errors, so the Postgres error code
sits on `.cause`, and a bare `error.code` check silently turns every duplicate
into a 500.

## How the type safety works

`apps/api` exports `type App = typeof app`. `apps/web` imports it and hands it to
Eden Treaty:

```ts
import { treaty } from "@elysiajs/eden";
import type { App } from "@universe/api";

export const api = treaty<App>(API_URL);
await api.v1.users.get(); // return type inferred from the route
```

Type-only, so no server code reaches the browser bundle, and there is no codegen
step. Rename a field in an Elysia route and the web app fails to typecheck.

## Data fetching on the web (TanStack Query)

Two paradigms live side by side, on purpose:

- **Server Components fetch on the server.** The first paint of a route runs the
  Eden call server-side (the API need not be reachable from the browser).
- **Client Components read from TanStack Query.** Anything interactive —
  mutations, refetch-on-focus, polling, optimistic updates — goes through the
  cache, not another `await`.

The two are bridged by prefetch + hydration, so the client renders with data on
the first frame and never double-fetches:

```tsx
// page.tsx (Server Component)
const queryClient = getQueryClient();
await queryClient.prefetchQuery(usersQueryOptions);
return (
  <HydrationBoundary state={dehydrate(queryClient)}>
    <UsersList /> {/* useQuery(usersQueryOptions) — data already there */}
  </HydrationBoundary>
);
```

Rules that keep this safe:

- **A query is defined once, in `lib/queries/*`, via `queryOptions`.** Server
  prefetch and client `useQuery` import the same object, so the key and the
  fetcher cannot drift. Its `queryFn` is `unwrap(api…)` — Eden's typed client
  behind the value-or-throw shape `queryFn` expects.
- **`getQueryClient()` makes a fresh client per request on the server** and
  reuses a singleton in the browser. A server-side singleton would leak one
  user's cache into another's.
- **Mutations invalidate, they do not `router.refresh()`.** `useMutation` throws
  Eden's error so it lands in `onError` with the status union intact, and
  `onSuccess` calls `invalidateQueries` to refetch just the affected key.
- **Server data never goes into client state (Zustand, etc.).** TanStack Query
  is the cache; a second copy is a sync bug waiting to happen.

## Conventions worth keeping

**Every route declares `body`, `params`, and `response` schemas.** Not
boilerplate — that is what makes the generated OpenAPI spec complete, which is
what a Flutter or native mobile client will generate its client from. A route
missing `response` produces a spec that is useless downstream.

**Routes live under `/v1`.** Web deploys in lockstep with the API; a shipped
mobile build does not. Users sit on old versions for weeks, so the API has to
stay backward compatible and versioned from the start.

**`packages/contracts` must stay browser-safe.** No db client, no secrets, no
node builtins — it is imported by the client bundle. Server-only code, including
`src/db`, belongs in `apps/api`.

**Never put a privilege field in a request body.** Beyond the obvious reason,
`t.Optional(t.UnionEnum([...]))` injects the _first_ enum value when the field
is absent — an optional `role` on the create route silently made every signup an
admin. Plain `t.Optional(t.String())` and `t.Optional(t.Union([t.Literal…]))` do
not do this; `UnionEnum` needs an explicit `{ default: … }` if you must use it.

**TypeBox schemas stay in `apps/api`.** They are runtime values; putting them in
`contracts` would pull Elysia into the browser bundle. Web and mobile get their
types from Eden and OpenAPI instead.

## Not done yet

- **iOS push needs an APNs key.** Push goes through FCM for Android and iOS
  alike, and FCM hands iOS messages to APNs. Until an Apple Developer account
  exists and its APNs auth key (`.p8`) is uploaded to Firebase, pushes to iOS
  fail (D14 in `apps/api/docs/design.md`).
- **Open defects** are listed in `docs/known-issues.md`, each by its symptom.

## Good to know

- **HTTPS is live on site.** The installation is opened to the internet through
  a Cloudflare Tunnel, and the same domain is served over HTTPS on the LAN
  (`SITE_TLS=cloudflare`, `docs/deploy.md`, _Opening the installation to the
  internet_). `COOKIE_SECURE` is explicit configuration rather than a
  derivation of `NODE_ENV`, because a browser silently discards a `Secure`
  cookie over plain HTTP, so tying it to the environment would break login in
  any setup still on HTTP. A new installation turns it on together with TLS and
  not before.
- **Uploads need directories that survive a redeploy.** `SOUND_DIR`,
  `PHOTO_DIR`, `IMPORT_DIR` and `APK_DIR` are explicit configuration, for the
  same reason `COOKIE_SECURE` is: the right path depends on how the API is
  deployed, not on which environment it believes it is in. Sound files, employee
  photos, roster imports and app releases are written there and streamed back
  with `Bun.file`, never through Postgres. On an ephemeral container all four
  **must** be mounted volumes, or every upload is lost on the next deploy. The
  database keeps the row and the file is simply gone, so an employee goes on
  claiming a photo that cannot be served, and an offered app update cannot be
  downloaded. `/health` reports each directory as writable, so a missing mount
  surfaces at startup rather than at the first upload. Writable is not
  persistent, though, and no probe can tell those apart.
- **Redis in dev is unauthenticated.** The shared dev container has no password
  and no ACL, so the db index in `REDIS_URL` is a convention between projects,
  not a boundary: anything on this machine can read or flush our keys. The
  deploy compose file sets `--requirepass` and publishes no Redis port.
- **Mobile** — the phone app (Kotlin, Compose Multiplatform) lives in its own
  repository since 2026-11-25. This repo keeps the API it calls (`/v1/mobile/*`,
  `/v1/me/*` and the routes behind its grants); the app is generated from
  `/openapi`, not Eden.

## Deploy server on-site

<!-- `apps/api`  is a long-lived Bun process — Fly.io, Railway, or Docker on a VPS. -->
<!-- Not serverless: mobile clients need a stable endpoint, and cold starts hurt. -->
<!-- `apps/web` goes to Vercel. They deploy separately. -->
