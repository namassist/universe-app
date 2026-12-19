# API architecture

Elysia on Bun. PostgreSQL through Drizzle, sessions in Redis, uploaded files
on disk streamed with `Bun.file`. Everything mounts under `/v1`.

## Module map

```
src/
  app.ts          # composes every route module under /v1 (no listen)
  index.ts        # process entry: listens, starts scheduler and prober, exports `App`
  env.ts          # validated environment (fails fast at startup)
  openapi-export.ts # the whole API's document for an API tool (`bun run openapi:export`):
                  # 3.0, a local server, the cookie each guarded route takes; gitignored
  db/
    schema/       # Drizzle schema, one file per aggregate — source of truth for the database
      index.ts    # the barrel: `db` and drizzle-kit read the schema through it
    index.ts      # client + isUniqueViolation
    seed.ts, seed-master.ts
  libs/           # shared infrastructure (see ADR-0011); tests in a test/ beside the file
                  # New shared code goes in function buckets with an alias and an index.ts
                  # barrel (ADR-0016): repositories/ (@repositories, every Drizzle query of
                  # new code; EmployeeRepository answers scope, all / dept / self),
                  # domain/ (@domain, business logic two modules need: a caller's access to one
                  # catalogue, the shift rules shift.ts), utils/ (@utils:
                  # the clock, clock.ts; the response envelope and its schemas; password hashing, four
                  # verifications at once; the principal cache; the spreadsheet import engine,
                  # workbook-import.ts and import-columns.ts), errors/ (@errors, the
                  # six error classes), types/ (@types, the page shape) and
                  # logger/ (@logger, the structured logger, ADR-0017)
    redis.ts      # ioredis client
    storage.ts    # SOUND_DIR / PHOTO_DIR / IMPORT_DIR / APK_DIR, health-checked at boot
    http-cache.ts, netcheck.ts, ipv4.ts, client-ip.ts
    nik.ts        # normalizeNik: the NIK join key with the external sources (digits, no
                  # leading zeros); imports no module
    openapi-30.ts, openapi-examples.ts, openapi-responses.ts
    schemas.ts    # TypeBox schemas shared between route modules
  plugins/
    auth.ts       # the auth macro — THE security boundary for every route;
                  # `self` (requireSelf) for /v1/me: a person, no menu (D13)
  test/           # cross-feature OpenAPI tests
  modules/        # one folder per feature (ADR-0011). Each has controllers (Elysia instances
                  # `app.ts` mounts), logic files, `service.ts` (what other modules import),
                  # sometimes a pure `model.ts`, and `test/`. Lint enforces the import rules.
                  # The listing below is the legacy layout. A new module is index.ts,
                  # schema.ts, service.ts and test/, imports no other module, and queries
                  # through @repositories (ADR-0016).
    points/       # index.ts controller (/v1/leaderboard); service.ts settles a shift
                  # (used by the scheduler); rules, leaderboard, breakdown: pure logic
                  # operator-breakdown.ts: the breakdown reads + schema; test/
    allocation/   # index.ts (/v1/fleet-allocation), generate.ts (plan), import.ts, priority.ts,
                  # actual.ts (the board); service.ts: allocation.ts (the seat), board-audit.ts,
                  # fleet-scope.ts, induction-hold.ts, lookups.ts (unit / person / pairing),
                  # spare-ride.ts; plan.ts (recording a PLAN change); model.ts (pure
                  # not-allocated reasons); plan-generate.ts, board-card-facts.ts; test/
    muster/       # index.ts (/v1/timeline), devices.ts (walls: /v1/devices, /v1/display),
                  # display-content.ts (run texts, sounds); service.ts: scheduler.ts (in-process
                  # scheduled jobs: timeline stages → hooks), stage-time.ts, sound-cue.ts; test/
    operations-center/ # index.ts (/v1/ops): its own shared-password sessions (session.ts), request
                  # metrics (metrics.ts), the overview, the scheduler's stage log and the
                  # running muster's stages (D14); service.ts is what the rest takes; test/
    ticket/       # index.ts (/v1/tickets), list.ts (its one paged query), printers.ts, id-card.ts (/v1/id-card); service.ts:
                  # issue.ts (a slip), rules.ts, escpos.ts + printer.ts (the print path),
                  # printer-check.ts; card.ts / cards.ts assemble an ID card; test/
    readiness/    # service.ts: ingest.ts (source → snapshot, ingest windows), derive-readings.ts
                  # (taps → readings), ftw-obliged.ts, ftw-rules.ts, arrival-window.ts,
                  # attendance-scans.ts, rows.ts; model.ts is the pure verdict logic (import it
                  # directly from libs); controllers ingest-sync.ts, display.ts, scans.ts; test/
    fingerprint/  # index.ts (/v1/fingerprint-machines), monitoring-tap.ts; service.ts: model.ts
                  # (booth health), prober.ts, device-log.ts, device-taps.ts, live-listener.ts; test/
    external-sources/ # read-only adapters (ADR-0007): nakula.ts (taps), savera.ts (FTW
                  # verdicts), unggul.ts (roster), fingerprint*.ts (machines); service.ts is
                  # the public face
    roster/       # index.ts (/v1/roster: paged list, /periods, grid), corrections.ts, employees.ts (/v1/employees);
                  # service.ts: roster in force (in-force.ts), sync.ts, registered-niks.ts,
                  # timeline-edit.ts; month.ts + export.ts: the month grid and its workbook;
                  # employees-import.ts: the employee template, export and import target; test/
    fleet/        # index.ts (/v1/fleets), units.ts (/v1/units, bus schedules), unit-status.ts;
                  # service.ts: a unit's status reading, category, identity; fleets-import.ts;
                  # units-import.ts: the unit template, export and import target; test/
    auth/         # index.ts (/v1/auth), users.ts, users-list.ts (the list's search and Status filter), users-import.ts (import and
                  # export workbooks), user-roles.ts, me.ts (the signed-in
                  # user's own endpoints); service.ts is what the API takes: session.ts
                  # (Redis sessions, httpOnly cookie), principal.ts (user or kiosk device),
                  # scope.ts (hands on to EmployeeRepository), password.ts (the policy),
                  # login-throttle.ts (D11), site-network.ts (D11), provision.ts
    roles/        # index.ts (/v1/roles: the list, export, matrix, options and the routes
                  # by id), schema.ts, service.ts (RoleService; queries in RoleRepository);
                  # the module built fully to the .claude/rules; test/
    notice/       # index.ts (/v1/notifications), photo-submissions.ts; service.ts is what
                  # the rest of the API takes; one file per person-notice kind, all written
                  # through announce.ts (D14); person-notify.ts holds a person's seat notices
                  # until the slip would print; photos.ts: a photo an employee sent (D17);
                  # devices.ts, fcm.ts (push); safety-notices.ts; test/
    report/       # index.ts (/v1/reports), dashboard.ts (/v1/dashboard) + dashboard-analytics.ts.
                  # /reports/:kind is the phone's whole read; /:kind/list (paged) and
                  # /:kind/export are the web's, their Tanggal, Shift, Departemen and Posisi
                  # read by list-query.ts. service.ts: which departments a caller may
                  # read; rows.ts builds the sheets, then the web's search (`q`) and
                  # Posisi narrow them; data.ts loads their inputs, export.ts writes the
                  # workbook; test/
    mobile/       # index.ts controller (/v1/mobile); service.ts is "Unit saya": holder or
                  # spare and why, from plan or board (D13); apk-manifest.ts reads the
                  # package / versionCode / versionName from an APK; test/
    integration/  # a group: index.ts only mounts its two nested modules (no service,
                  # no route); app.ts mounts the group.
                  # clients/ (/v1/integration-clients): the admin of Integration
                  # clients: index.ts, schema.ts, service.ts, test/;
                  # employees/ (/v1/integrations): the public integration API and the
                  # `integration` macro: index.ts, schema.ts, service.ts, test/.
                  # They share nothing directly: the `uvk_` token helpers and
                  # `normalizeIp` are in @utils, the queries in
                  # IntegrationClientRepository (@repositories), the register reads in
                  # EmployeeRepository; the document handed to other services is
                  # src/openapi-integration.ts
    master/       # index.ts controller (/v1/master); schema.ts; service.ts:
                  # CatalogueService (list, options, detail, the writes, the
                  # position scope, and the sheets: export, template and the
                  # catalogue import target, whose engine is @utils); queries
                  # in CatalogueRepository; no module imports it; test/
```

## Request flow

1. `app.ts` mounts each domain router under `/${API_VERSION}` (`/v1`).
   A route module that is not mounted there does not exist.
2. Every protected route declares the auth macro from `plugins/auth.ts`. The
   macro resolves the session cookie → principal → effective permissions
   (menu × mode × scope) and rejects before the handler runs. Where one path
   serves several menus (`/v1/master/:kind`), the route's `menu` is a function
   of its validated params. The web proxy and shell are user experience;
   **this macro is the boundary**.
3. Handlers validate with TypeBox (`body`, `params`, `response` — all three,
   always) and talk to Postgres through Drizzle.
4. Non-2xx responses use the shared `ApiError` shape
   (`{ code, message }` from `@universe/contracts`).

## Operations Center

`/v1/ops/*` is the one surface outside the auth macro, by design: it is opened
with a shared password (`OPS_PASSWORD_HASH`), not an account, and its session
(`ops-session:` in Redis, cookie `universe_ops`) opens nothing else — nor does
a user or device session open it. Unset, every route there is 404. Five wrong
passwords lock a client address out for fifteen minutes; the address comes
from `X-Forwarded-For` only with `TRUST_PROXY=true`.

`modules/operations-center/metrics.ts` is mounted first on the root app. Its hooks are global and run
after the response, never awaited by it: every request bumps a per-minute
Redis hash (count, 4xx, 5xx, duration sum and max, per route pattern), slow
requests and 5xx land in short lists (an error by its _name_, never its
message), and a signed-in user's name, role, browser and last route are kept
for a day — never their NIK or address. `/health`, `/openapi` and `/v1/ops/*` are not counted.

## Integration API

`/v1/integrations/*` is read by other services on the site network, not by
people. It is guarded by its own macro (`requireIntegration`, `modules/integration/employees/index.ts`), never by the
auth macro, and the two never read each other's credentials: the user macro
takes a bearer as a session id, and the integration macro only accepts a
`uvk_` token (`presentedToken` refuses anything else). A token is minted
under the **Integrasi API** menu (`/v1/integration-clients`, menu slug
`integrations`), shown once, and kept only as its sha256 in
`integration_clients`. Each client holds scopes over reads (today
`employees:read`), an optional allow-list of addresses (checked with the same
`clientIp` the ops login uses, so `TRUST_PROXY` matters here too), and a budget
of `INTEGRATION_RATE_PER_MINUTE` requests (429 with `Retry-After` past it).
Refusals: no/unknown/revoked token 401, before `valid_from` 401
`token_not_yet_valid`, after `valid_until` 401 `token_expired` (site dates,
`localDate`), missing scope or wrong address 403. `GET /:id` serves one client (never its token) and `PATCH /:id` edits name,
scopes, addresses and dates with the token kept (dates judged only when sent;
each change is one `[integration] edited …` log line, never the token), and
`/:id/rotate` replaces the token in place.
The document handed to other teams is `docs/openapi/integration-api.openapi.json`,
generated by `bun run openapi:integration` from an app that mounts only these
routes (`src/openapi-integration.ts`) — never a filter of `/openapi`, which
describes every internal route; a test fails when the committed copy drifts.
Every read and refusal is logged through `@logger` with the client's name,
method, path and address — never the token or the query string.
What a route returns is chosen field by field — see `modules/integration/employees/service.ts`.

## The integration module's split

`modules/integration/` is a group (`.claude/rules/modules.md`):
its `index.ts` only `.use`s the two nested modules and `app.ts` mounts the
group, so the lint reads the folder as a group (no `service.ts` of its own, two
children that have one) and lets that `index.ts` import its children and no
other file. The two halves read different callers and share nothing directly:

- **`clients/`** is the admin of Integration clients, `/v1/integration-clients`,
  under the **Integrasi API** menu (`integrations`): list, create, detail,
  update, rotate and revoke, in the envelope, with thrown refusals. Create and
  rotate answer the client and its token in `data`, `no-store`.
- **`employees/`** is the public integration API, `/v1/integrations`, which
  another service reads with a token. It keeps its bare success bodies and
  its query, because the service that reads it is not deployed with us. The
  `integration` macro lives in its `index.ts`, as `requireOps` does in
  `operations-center`; a second read scope for another kind of data would make
  a second module need it, and the macro would then move to `src/plugins/`.
- **`@utils`** holds what both need: `normalizeIp` (`ip-address.ts`) and the
  token helpers (`integration-token.ts`: minting, the sha256, the shown prefix,
  reading a bearer, refusing a session id). `auth` imports `normalizeIp` from
  there too.
- **`@repositories`** holds the queries: `IntegrationClientRepository` for both
  halves (the admin list and writes, and the token check with its last-use
  stamp), and the public register reads on `EmployeeRepository`.
- **`src/openapi-integration.ts`** builds the integration document beside the
  whole-API export builder. It mounts the `employees` module alone, so no
  internal route leaks into it.

## #313 The integration employees module

`modules/integration/employees/` is the public half of the integration module,
built to the rules like `roles` and `master`: `index.ts` (routes and the
`integration` macro, as `operations-center` defines its `ops` macro),
`schema.ts`, `service.ts` and `test/`. The macro reads the bearer and calls
`IntegrationEmployeesService.authenticate`, which looks the client up through
`IntegrationClientRepository`, checks the dates, the scope and the address,
takes from the Redis budget (one `INCR` on `integration:rate:<client>:<minute>`)
and throws the refusal in the order 401, 403, 429; Redis down still fails
closed. The employee reads go through `EmployeeRepository`'s register reads.

The success shape stays exactly as FMS decodes it (the bare employee, the page
`{ data, page, limit, total }`, the photo's ETag and 304), because the service
that reads it is not deployed with us; the refusals are thrown error classes, so
their body only gains `status`, `success` and `data: null`
(`.claude/rules/errors-and-responses.md`, "The integration API"). The
last-use stamp is detached and its failure logged. The builder of the integration
document sits beside the whole-API one, in `src/openapi-integration.ts`; it
mounts this module alone, and `eslint/module-boundaries.mjs` lets it import it
as it lets `app.ts`.

## Type export

`app.ts` defines `type App = typeof app` and `index.ts` re-exports it, so the package entry stays the same. The web app's Eden Treaty
client consumes this type directly — no codegen. Renaming a field in a route
breaks the web typecheck; that is the point.

## Startup

Boot pings Postgres, Redis, and each storage directory (`/health` reports
them). The scheduler starts in-process — there is no separate worker.

## Readiness ingest

External readiness data (FTW verdicts from savera, fingerprint taps from
Nakula) is **snapshotted, never queried live from a request path**. The
`ftw-ingest` / `finger-ingest` timeline stages open a bounded ingest window
(`INGEST_WINDOW_MINUTES`, default 5): one pull immediately, another each
minute until it closes, every pass an idempotent upsert on `(nik, date)` —
so the window is retry and late-arrival tolerance in one. Manual pulls:
`POST /v1/fit-to-work/sync`, `POST /v1/attendance/sync` (manage mode).
Source connections are lazy, read-only at the session level, and idle out
between windows. The post-deadline snapshot is _final for the day's
decision_ by business rule — an upload after the deadline does not count.

## Points settlement

The leaderboard is read from a ledger, not computed per request. The
`shift-start` hook settles the shift that just closed (`previousShift`):
`settleShift` reads that board's audit lines (`boardAudit`), savera's sleep
minutes and the last streak per person, scores each line (`scoreShift`) and
replaces the shift's rows in `operator_points` in one transaction. It runs
detached from tap collection and logs `points for … settled` (or the reason
it did not) to the server log only, not the stage log: the Operations Center
shows a stage's latest run, and the settle must not cover `collect`'s answer
for `shift-start`. A shift with no board writes nothing.
`GET /v1/leaderboard` only sums and ranks the ledger for a period
(`from`..`to`, a week, a month or up to 366 days). The order lives in one pure
function, `rankLeaderboard` (`modules/points/leaderboard.ts`): points, streak,
then the sleep of those who owe an FTW. Who owes one is read from the register
at request time (`ftwObligedWhere`), not from the ledger.
`GET /v1/leaderboard/operators/:employeeId` breaks one person's points down
shift by shift for the same period, type and department: their ledger rows,
plus the in-force roster days the ledger has none for (`off-roster`,
`unsettled`), summed by the board's rules (`modules/points/breakdown.ts`, reads
in `modules/points/operator-breakdown.ts`). Nobody in scope with a settled shift
is a 404.

## The prober

`modules/fingerprint/prober.ts` runs an interval (`PROBE_INTERVAL_SECONDS`, 30 s) — not a timeline
stage, because monitoring is continuous rather than deadline-driven. A full
sweep of ~58 machines takes about 3.5 s, so the interval is chosen for how fast
an outage should surface, not for cost. Each cycle TCP-connects to every active
fingerprint machine on port 4370 and closes immediately: never a ZK session, so
it cannot contend with whatever collects taps into Nakula. Ping would be the
wrong instrument (one machine on site drops ICMP but accepts 4370).

The same cycle then checks each active printer paired with an active machine —
by ICMP ping only, never its raw port (9100): a dead printer means taps that
never become slips, but probing the port every 30 s coincided with most booth
printers swallowing their slips (2026-10-10), so the port is left to the slips.
Both checks are injectable (`probe(ip, port)`, `ping(ip)`), so tests never
touch a network. The two pools run one after the other so the concurrency bound
is never doubled. `modules/fingerprint/model.ts`
folds a machine and its printer into one verdict (`ready`, `unchecked`, `offline`,
`printer_offline`, `printer_inactive`, `no_printer`) that the registry list and
the wall both read.

Two details are load-bearing. Probes run **pooled** (`PROBE_CONCURRENCY`)
because firing all of them at once was measured to time out the slower machines
and report them offline while they were reachable. And a machine flips offline
only after `PROBE_MISSES_BEFORE_OFFLINE` consecutive misses, with the counter
persisted so a restart cannot walk a machine back to online.

A Redis lease per cycle keeps several API processes from double-probing, the
same mechanism as the scheduler's claim.

### The on-demand network check

`libs/netcheck.ts` is the prober's opposite. A person clicks Ping in the machine
registry and `POST /fingerprint-machines/:id/netcheck` asks the hardware right
then: ICMP ping, TCP to the machine's SOAP port and to 4370, and ping plus the
raw port of its paired printer. Each result comes back separately (`ok`,
`fail`, or `unavailable` when `ping` could not run). This is the one request
path that deliberately waits on hardware, and it writes nothing, so the wall's
debounced reading stays the prober's. `ping` is spawned with an argument array,
never a shell, on an address the registry already validated as IPv4. The
prober's own connect is the same `tcpReachable`.

## Kiosk devices

TV displays authenticate as devices (`devices` table) with their own cookie,
separate from user sessions. Device routes live in `modules/muster/devices.ts`.

A device is authorized by the menu owning its **kind** (`MENU_OF_KIND`), not
by whichever display menu the caller happens to hold — so a role scoped to the
fleet board cannot revoke an attendance TV. Pairing is a single-use, 15-minute
Redis token consumed at `GET /v1/devices/pair/:token`, which sets the device
cookie and redirects to that kind's screen. `DISPLAY_ROUTE_OF_KIND` and
`DEVICE_ID_PREFIX` live in `@universe/contracts` so the API and the web admin
share one mapping instead of drifting copies.

`GET /v1/devices` lists switched-off walls last, then by latest admin change
(`devices.updated_at`, stamped explicitly by each admin route and never by a
hook, since the heartbeat updates the same row), latest creation, name, id.

`GET /v1/devices` is paged (ADR-0012: `{ rows, total, page, pageSize }`, no
unbounded mode), requires `kind` and answers 403 when the caller lacks the grant
on that kind's menu. `q` searches name and ID; `status` is the ADR-0013 filter
declared in `DEVICE_FILTER_SPEC`. `GET /v1/devices/next-id?kind=` answers the
kind's prefix plus the highest number in use plus one (`muster/device-id.ts`,
pure and tested), is matched before the `/:id` routes and needs `manage` on the
kind.

## #162 One request saves a wall and its texts

`GET /v1/devices/:id` reads one wall with its own running texts (404
`device_not_found` for an unknown id and for a kind the caller's grants do not
cover). `POST` and `PATCH /v1/devices` take `runTexts` and write the wall, its
picks and its texts in one transaction (`writeRunTexts`, beside
`writeFleetPicks`); on a PATCH absent keeps the texts and `[]` returns the wall
to the master list. The `/:id/run-texts` routes are gone. `devicesRoutes` has
its own `onError` for validation failures: it names a failed list entry by its
list (`unitIds/0` as `unitIds`) through `libs/validation-issues.ts`, which the
app-wide handler shares, so a form with one control per list can place the
refusal. The 422 of these two routes is `FieldRefusalSchema`: `issues` is
present for a schema failure and absent for a route's own refusal.

## #163 Wall list filters per kind

`GET /v1/devices` reads its filters through `deviceFilterSpecOf(kind)`
(`packages/contracts/src/device-filters.ts`), so a field the kind does not
offer is never parsed: `subject`, `layout` and `cardLayout` exist for
`kind=fleet` only. `connection` is the row's own `online` flag as a clause
(`onlineNow()` in `muster/devices.ts`): active and `last_seen_at` newer than
now minus `DEVICE_ONLINE_WINDOW_SECONDS`, cut off in the application so the
filter and `toDevice` read one clock and one strict comparison. The clause is
never null (a wall never seen is false), so `notin` keeps it. Choice and flag
clauses go through `libs/filter-where.ts` like the other lists.

## #169 Monitoring FTW: one query

`GET /v1/fit-to-work` answers `{ rows, total, page, pageSize, lastSyncedAt,
totalAllHalves? }`; the old `from`/`to` and the unbounded read are gone. It
takes `q`, `date`, `shift`, `page` and `pageSize` (the filter spec is
`FTW_FILTER_SPEC` in `packages/contracts`). `GET /v1/fit-to-work/export` takes
the same without paging and writes every matching row in the list's order.
`GET /v1/me/fit-to-work` is unchanged and still reads `ftwListRows`.

- `readiness/ftw-clock.ts` is the pure clock seam: `resolveFtwRange`,
  `resolveFtwHalves`, `currentHalf` and `isRangeInvalid` are functions of `now`
  in the server's local time (the clock `localDate` uses), tested across
  midnight and noon in `test/ftw-clock.test.ts`. `in.now` means the current
  half; a reversed or over-62-day `between` is `422 invalid_range` (the
  grammar alone would read it as the default).
- `readiness/ftw-list.ts` builds the one statement: the readings source and
  the unfiled source joined with `UNION ALL`, then a layer adding `half`,
  `late` (the `ftw-deadline` of the half) and `cat`/`cat_rank` (the category
  group, `FTW_FIT_PREFIX`/`FTW_TIDAK_PREFIX` from contracts). Scope is a where
  clause on both sources. The strip reads the same union for the page's people
  only. New filters (department, roster, status...) are one `and` in
  `whereOf`.
- Plan on the production copy (2026-12-14): one day 100 ms, 31 days (21k rows)
  780 ms for the first page. No index was added; `ftw_readings` already has
  `(nik, date)` and `date`.
- `GET /v1/master/:kind/options` also opens with `fit-to-work` view for
  `departemen`, `jabatan` and `mess`.
- The CORS config exposes `content-disposition` so the browser reads the
  export's file name.

## #171 Monitoring FTW: column sort

`GET /v1/fit-to-work` and its export take `sort=<column>.<asc|desc>`
(`sleep`, `date`, `sentAt`; `FTW_SORT_SPEC`, parsed with `parseSort`, malformed
is no sort). `orderOf` in `ftw-list.ts` replaces the colour order with the
column; rows with no send time (or, under `sleep`, no reading) come last either
way, and `lower(name), nik, date` break every tie. The page and the export share
it, so the file follows the list.

## Related docs

- `schema.md` — database entities and relationships
- `.claude/rules/` — mandatory security and database rules (read before writing a route)
- `design.md` — why it is built this way

## #170 Monitoring FTW: the remaining filters

`GET /v1/fit-to-work` and its export also take `department`, `position`,
`mess`, `employeeStatus`, `roster`, `ftw` and `late` (the rest of
`FTW_FILTER_SPEC`), parsed by the shared `parseFilters` in `ftwFilterOf`.
`ftw-list.ts` adds the register ids (`department_id`, `position_id`,
`mess_id`, as text) to both sources and one `and` per field in `whereOf`
(`pillsOf`/`choiceClause`): values outside the field's closed list or not a
uuid are dropped, and a pill left with none is ignored. "None of" is
`not coalesce(any, false)`, so a row the predicate cannot answer for (no
register person) stays. `late` reads `sent_at is not null and not late` for
"on time", so an unfiled FTW is neither. `mess` empty reads the shown column.
Catalogue choices use the existing `fit-to-work` carve-out on
`GET /v1/master/:kind/options` (`OPTION_READERS` in `modules/master/index.ts`); no grant was widened.

## #175 to #181 Roster screens

All three roster lists are paged by the database (ADR-0012) and read their
filters through the shared grammar (`parseFilters`, ADR-0013) and the shared
`choiceWhere` / `flagWhere` (`libs/filter-where.ts`). A malformed value reads
as absent; search terms go through `literalPattern`, so `%`, `_` and `\` are
literal.

- `GET /v1/roster` answers `{ rows, total, page, pageSize }` (`pageSize` 1 to
  100, default 10). Filters `department`, `period` (`YYYY-MM`) and `status`
  (default `in.aktif`, `all` for both). Order: month newest first, department
  name, id. Scope: `documentScope` (a `self` caller sees a document that holds a
  day of theirs).
- `GET /v1/roster/periods` (declared before `/:id`): `[{ month: "YYYY-MM" }]`,
  newest first, any status, in the caller's scope. `roster-data` view.
- `GET /v1/roster/:id/days` answers `{ days, rows, total, page, pageSize,
summary }`. Params: `q` (name and NIK), `date` (`on.<day>` or
  `between.<a>,<b>`, clamped to the document's month; a span wholly outside is
  an empty grid), `position` (ids), `code` (rostered the code at least once in
  the span; `notin` never), `corrected` (`in.yes` / `in.no`, a live correction
  in the span; ignored on an archived document). The people page and total are
  `LIMIT`/`OFFSET` and a distinct count; the `summary` tally uses the same
  filters. Order: name, NIK, id. Rows are scoped on the day rows themselves.
- `GET /v1/roster-corrections` answers `{ rows, total, page, pageSize }`, no
  cap. The query lives in `modules/roster/correction-list.ts`: `q`, `date`
  (`today` is the site's day, `on`, `between`; no default), `department`,
  `status` (`active` / `withdrawn`, default `in.active`, `all`), `toCode`,
  `fromCode` (also `empty` / `notempty`; "none of" keeps the empty days),
  `createdBy`, and `sort` (`date` or `createdAt` with `.asc` / `.desc`). Default
  order: corrected day, time made (both newest first), id; sorted ties fall back
  to the other key and the id.
- `GET /v1/roster-corrections/creators` (declared before any `/:id`):
  `[{ id, name }]` of the accounts that made a correction of someone in the
  caller's scope, by name. `roster-correction` view.
- `GET /v1/master/:kind/options` also opens `departemen` and `jabatan` with
  `roster-data` view, and `departemen` with `roster-correction` view, without
  widening any catalogue grant.

## #184 Attendance: one query

`GET /v1/attendance` answers `{ rows, total, page, pageSize, present,
lastSyncedAt, totalAllShifts? }`; the old `from`/`to` and the unbounded read are
gone. It takes `q`, `date`, `roster`, `status`, `department`, `position`,
`company`, `machine`, `sort`, `page` and `pageSize` (`ATTENDANCE_FILTER_SPEC` and
`ATTENDANCE_SORT_SPEC` in `packages/contracts`). `GET /v1/attendance/export`
takes the same without paging. `GET /v1/me/attendance` is unchanged and still
reads `attendanceRows` (`rows.ts`).

- `readiness/attendance-clock.ts` resolves Roster against `now`: `in.now` and the
  default are `deskShift` (D before noon, N from noon), tested across noon and
  midnight in `test/attendance-clock.test.ts`. Tanggal reuses `ftw-clock.ts`
  (`resolveFtwRange`, `isRangeInvalid`).
- `readiness/attendance-list.ts` builds the one statement: the taps source (the
  arrival from the shift's own column, via a lateral join to the roster day in
  force) and the no-shows source joined with `UNION ALL`, then a layer adding the
  machine (by the arrival's address), `late` (against `finger-in` of the shift),
  `status` (the SQL form of `attendanceStatusOf`; `attendance-list.test.ts`
  checks the two agree on every row) and its rank. The page carries the total and
  `present` as window counts; a page past the end, and `totalAllShifts`, read the
  same view through `attendanceTotals`. Scope is a where clause on both sources.
- Choice clauses use `choiceClause` / `oneOf` / `idIn` in `libs/filter-where.ts`,
  shared with Monitoring FTW (moved out of `ftw-list.ts`). New filters are one
  `and` in `pillsOf`.
- Plan on the production copy (2026-12-14): one day (1,817 rows) 27 ms in the
  database, 84 ms end to end; 61 days (63,618 rows) about 0.6 to 1.2 s for the
  first page. The plans use `finger_readings_date_idx`, `roster_days_date_code_idx`
  and `roster_days_employee_date_idx`; no index was added.
- `GET /v1/master/:kind/options` also opens `departemen`, `jabatan` and
  `perusahaan` with `attendance` view, and `GET /v1/fingerprint-machines/options`
  (`id`, `name`, every machine) opens with `attendance` or `mesin-fingerprint`
  view, without widening any grant.

## #184, #185 review fix (2026-12-14)

- `GET /v1/attendance` also answers `deskShift` (`D` or `N`): the shift Roster's
  `in.now` resolved to on the site's clock. `resolveRosterNarrowing`
  (`packages/contracts`) is the one rule; `resolveAttendanceRosters` is it at
  `deskRosterCode(now)`.
- `page` on `GET /v1/attendance` and `GET /v1/tickets` is clamped to `MAX_PAGE`
  (1,000,000, `packages/contracts`), so the OFFSET always fits; a page past the
  end is an empty page with the true total.
- `ticket/list.ts` reads `choiceClause`, `oneOf` (`libs/filter-where.ts`) and
  `isUuid` (`libs/uuid.ts`), and takes `total` from a `count(*)`, not from the
  sum of the three statuses.
- `GET /v1/tickets/printers/options` (`id`, `name`, every printer, `tiket` view)
  is the Printer filter's list; `GET /v1/tickets/printers` stays active-only for
  the reprint dialog.

## #193 Status Unit pills and sort

- `GET /v1/unit-status/list` also takes `type`, `class` (catalogue ids, checked
  by `isUuid`) and `role` (`UNIT_ROLES`): `formation` is `isFleetConfigured`,
  `support` is `fleet_support` outside every formation, `none` is neither.
- `sort=updated.asc|desc` (`UNIT_STATUS_SORT_SPEC`) orders by each unit's
  latest `unit_status_history.created_at`, `nulls last`, then code and id. The
  correlated `max` is answered by `unit_status_history_unit_created_idx`.
- `GET /v1/master/:kind/options` also opens `jenis-unit` and `kelas-unit` with
  `unit-status` view (`OPTION_READERS`); no grant was widened.
