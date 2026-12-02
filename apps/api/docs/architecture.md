# API architecture

Elysia on Bun. PostgreSQL through Drizzle, sessions in Redis, uploaded files
on disk streamed with `Bun.file`. Everything mounts under `/v1`.

## Module map

```
src/
  index.ts        # composes every route module under /v1, exports `App`
  env.ts          # validated environment (fails fast at startup)
  redis.ts        # ioredis client
  scheduler.ts    # in-process scheduled jobs (timeline stages → hooks)
  ingest.ts       # readiness sync engine: source → snapshot, ingest windows
  sources/        # the two external readiness sources, read-only
    nik.ts        # NIK normalization (the cross-system join key)
    savera.ts     # FTW verdicts from saverawatch (company-filtered)
    nakula.ts     # first-in/first-out taps from the raw tap log
  storage.ts      # SOUND_DIR / PHOTO_DIR / IMPORT_DIR, health-checked at boot
  points-rules.ts # one shift's points from its audit line (pure)
  points-settle.ts # a closed shift's points onto operator_points
  leaderboard.ts  # month range + ranking for the leaderboard (pure)
  leaderboard-breakdown.ts # one operator's lines + the board's sums (pure)
  list-filter.ts  # where builders for the toolbar's list filters (pure)
  site-clock.testing.ts # tests: run a case at the site's midnight
  auth/
    macro.ts      # the auth macro — THE security boundary for every route;
                  # `self` (requireSelf) for /v1/me: a person, no menu (D13)
    session.ts    # Redis-backed sessions, httpOnly cookie
    principal.ts  # who is calling (user or kiosk device)
    scope.ts      # all / dept / self scope resolution
    password.ts   # hashing; verification bounded to four at once
    login-throttle.ts # per-address and per-account login budgets (D11)
    site-network.ts   # SITE_NETWORKS: whether an address is the site (D11)
  my-shift.ts     # "Unit saya": holder or spare and why, from plan or board (D13)
  person-notify.ts # a person's seat notices, held until the slip would print (D14)
  push/
    fcm.ts        # FCM HTTP v1 sender, WebCrypto-signed JWT, off when unconfigured
    devices.ts    # phones registered for pushes, dropped at logout
  ops/
    session.ts    # Operations Center password sessions + login lockout
    metrics.ts    # per-request counters, slow/error lists, user activity (Redis)
    stage-log.ts  # scheduler runs + heartbeat, for the Operations Center
    muster-stages.ts # the running muster's stages, for ops and /timeline/runs (D14)
    overview.ts   # composes GET /v1/ops/overview (read-only)
  integrations/
    tokens.ts     # mint / hash / read `uvk_` tokens, IP allow-list check
    auth.ts       # the `integration` macro — the boundary for /v1/integrations
    rate-limit.ts # per-client requests per minute (Redis)
  db/
    schema.ts     # Drizzle schema — source of truth for the database
    index.ts      # client + isUniqueViolation
    seed.ts, seed-master.ts
  routes/
    *.ts          # one Elysia instance per domain; *.test.ts colocated
    schemas.ts    # TypeBox schemas shared between route modules
    list-filter.ts # query schema builders for list filters (anyOf, …)
```

## Request flow

1. `index.ts` mounts each domain router under `/${API_VERSION}` (`/v1`).
   A route module that is not mounted there does not exist.
2. Every protected route declares the auth macro from `auth/macro.ts`. The
   macro resolves the session cookie → principal → effective permissions
   (menu × mode × scope) and rejects before the handler runs. The web proxy
   and shell are user experience; **this macro is the boundary**.
3. Handlers validate with TypeBox (`body`, `params`, `response` — all three,
   always) and talk to Postgres through Drizzle. TypeBox's `format: "date"`,
   as Elysia registers it, is lax (it takes `02/03/2026` and `2026-02-30`);
   a range a handler hands to SQL is checked with `isCalendarDay`
   (`calendar-day.ts`) first, as the attendance and FTW routes do.
4. The server reads at most `MAX_REQUEST_BYTES` of a body
   (`request-limits.ts`, Bun's `maxRequestBodySize`): the largest upload (an
   employee photo) and its multipart frame. A bigger body gets 413 before
   anything parses it.
5. Non-2xx responses use the shared `ApiError` shape
   (`{ code, message }` from `@universe/contracts`).

## List filters

The lists the web's Table Toolbar filters (Employees, Unit database, Roster
data, Roster corrections, Tickets, Monitoring tap, Report) take one query
shape, specified per endpoint in `table-filter-api.md`:

| Filter            | Parameters                          | Where                                                                       |
| ----------------- | ----------------------------------- | --------------------------------------------------------------------------- |
| any of / none of  | `{field}=a&{field}=b`, `{field}Not` | `IN`, `NOT IN` (`OR IS NULL` on a nullable column)                          |
| empty / not empty | `{field}Empty=true` / `false`       | `IS NULL` / `IS NOT NULL`                                                   |
| contains / not    | `q`, `qNot`                         | `OR` of `ILIKE`, literal (`escapeLike`); `qNot` reads a null column as `''` |
| a range of days   | `from`, `to`                        | `>=`, `<=`                                                                  |

Two modules carry it, and an endpoint spreads both instead of writing its own:

- `routes/list-filter.ts` builds the query schema: `anyOf(key, item)` gives
  `{key, keyNot}` as bounded arrays (50 values), `emptiness(key)` gives
  `{keyEmpty}`, `search()` gives `{q, qNot}` (100 characters). Every one also
  accepts a blank.
- `list-filter.ts` builds the `where`: `inFilter`, `emptyFilter`,
  `searchFilter`, `rangeFilter`. Each returns `undefined` when its filter was
  not asked for, and drops blanks, so "blank means absent" is one rule in one
  place.

What holds across them:

- **Values are ids or enum literals, never names.** Elysia splits an array
  parameter on commas, even an encoded `%2C`, and a name may hold one.
  Report's positions moved to ids for that reason. The attendance and FTW
  exports filter on names (the rows carry no ids), so they take the same
  parameters in a JSON body instead (`POST`, `readiness-export-filter.ts`).
- **Scope is the first `and()` term.** A filter only narrows what the caller
  may already see; on a list an out-of-scope id matches nothing. Report keeps
  its 403 for a department outside a `dept` role's own (`reportDepartments`).
- **The export takes the list's query object and `where` function**, not a
  copy, so the two cannot answer differently (Employees, Unit database,
  Monitoring tap, Report).
- **A list that can outgrow a screen is paged, never cut.** `paging()` and
  `pageOf()` in `routes/list-filter.ts` give `page` and `pageSize` (25 by
  default, 200 at most), and the answer carries `total`, `page` and
  `pageSize` (Roster corrections, Tickets, Monitoring tap). Order with a unique
  tiebreak (`id`) so a row cannot move between two pages. Counts shown under
  the table are of the whole filtered set, not the page.
- **A list's `where` is built once** and handed to everything that reads the
  same rows: its page count (Roster corrections) and its export. Most are a
  named function (`unitListWhere`, `employeeListWhere`, `ticketListWhere`,
  `tapsOn`).

## Operations Center

`/v1/ops/*` is the one surface outside the auth macro, by design: it is opened
with a shared password (`OPS_PASSWORD_HASH`), not an account, and its session
(`ops-session:` in Redis, cookie `universe_ops`) opens nothing else — nor does
a user or device session open it. Unset, every route there is 404. Five wrong
passwords lock a client address out for fifteen minutes; the address comes
from `X-Forwarded-For` only with `TRUST_PROXY=true`.

`ops/metrics.ts` is mounted first on the root app. Its hooks are global and run
after the response, never awaited by it: every request bumps a per-minute
Redis hash (count, 4xx, 5xx, duration sum and max, per route pattern), slow
requests and 5xx land in short lists (an error by its _name_, never its
message), and a signed-in user's name, role, browser and last route are kept
for a day — never their NIK or address. `/health`, `/openapi` and `/v1/ops/*` are not counted.

## Integration API

`/v1/integrations/*` is read by other services on the site network, not by
people. It is guarded by its own macro (`integrations/auth.ts`), never by the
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
`localDate`), missing scope or wrong address 403. `/:id/validity` changes the
dates (same token) and `/:id/rotate` replaces the token in place.
The document handed to other teams is `docs/openapi/integration-api.openapi.json`,
generated by `bun run openapi:integration` from an app that mounts only these
routes (`integrations/openapi.ts`) — never a filter of `/openapi`, which
describes every internal route; a test fails when the committed copy drifts.
Every read and refusal is logged as `[integration] …` with the client's name,
path and address — never the token.
What a route returns is chosen field by field — see `routes/integrations.ts`.

## Type export

`index.ts` exports `export type App = typeof app`. The web app's Eden Treaty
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
(`from`..`to`, a week, a month or up to 366 days).
`GET /v1/leaderboard/operators/:employeeId` breaks one person's points down
shift by shift for the same period, type and department: their ledger rows,
plus the in-force roster days the ledger has none for (`off-roster`,
`unsettled`), summed by the board's rules (`leaderboard-breakdown.ts`, reads
in `routes/leaderboard-breakdown.ts`). Nobody in scope with a settled shift
is a 404.

## The prober

`prober.ts` runs an interval (`PROBE_INTERVAL_SECONDS`, 30 s) — not a timeline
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
is never doubled. `fingerprint-health.ts`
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

`netcheck.ts` is the prober's opposite. A person clicks Ping in the machine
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
separate from user sessions. Device routes live in `routes/devices.ts`.

A device is authorized by the menu owning its **kind** (`MENU_OF_KIND`), not
by whichever display menu the caller happens to hold — so a role scoped to the
fleet board cannot revoke an attendance TV. Pairing is a single-use, 15-minute
Redis token consumed at `GET /v1/devices/pair/:token`, which sets the device
cookie and redirects to that kind's screen. `DISPLAY_ROUTE_OF_KIND` and
`DEVICE_ID_PREFIX` live in `@universe/contracts` so the API and the web admin
share one mapping instead of drifting copies.

## Related docs

- `schema.md` — database entities and relationships
- `rules.md` — mandatory conventions (read before writing a route)
- `design.md` — why it is built this way
- `table-filter-api.md` — the list filters, endpoint by endpoint
