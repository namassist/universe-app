# API design decisions (and why)

ADR-style log. Add an entry when a decision constrains future work; delete an
entry when the constraint is gone.

## D1 — Elysia on Bun, type-first

The API exports its own type (`App`) and Eden consumes it: end-to-end types
with no codegen step. This is why the API is a workspace dependency of web
(`@universe/api` as a **type-only** import) and why every route must declare
full schemas — the types are only as good as the declarations.

## D2 — `/v1` prefix from day one

Web deploys in lockstep with the API; a shipped mobile build does not. Adding
the prefix later means touching every route and client. So it exists before
mobile does.

## D3 — RBAC as data, not code

Role → menu → mode → scope lives in `roles`/`role_permissions` rows, seeded
and editable from the UI. The shared _vocabulary_ (menu slugs, modes, scopes)
lives in `@universe/contracts` so db, API, and client cannot drift.

## D4 — The auth macro is the only boundary (design D10 in the web docs)

The Next.js proxy does a cookie-presence check for UX only. Every API route
re-authorizes independently. A caller who defeats the web layer reaches a
shell with no data.

## D5 — Sessions in Redis

Sessions are hot, small, and expiring — Redis fits, and it keeps auth reads
off Postgres. Consequence: dev needs Redis running; note it is currently
unauthenticated (dev-only convention, never production).

## D6 — Explicit deployment config over environment inference

`COOKIE_SECURE`, `SOUND_DIR`, `PHOTO_DIR`, `IMPORT_DIR`, `APK_DIR` are explicit settings,
not derived from `NODE_ENV`. A browser silently discards a `Secure` cookie
over plain HTTP, so inferring it would break login exactly where it matters
(on-site LAN without TLS). Same logic for storage paths: they depend on how
the API is deployed, not what environment it believes it is in. `/health`
probes each at startup.

## D7 — Files on disk, rows keep paths

Uploads (sounds, photos, import files) stream via `Bun.file`. Postgres never
stores bytes. Consequence: on ephemeral containers the storage dirs must be
mounted volumes or uploads vanish while rows survive.

The walls' photos (`GET /v1/fleet-allocation/actual/display/photo/:nik` and
`GET /v1/attendance/display/photo/:nik`) are sent with
`Cache-Control: private, max-age=86400, immutable` (`PHOTO_CACHE_CONTROL` in
`libs/storage.ts`, 2026-12-04). Both walls ask for them as `?v=<file name>`,
and a replaced photo gets a new file name, so a kept copy can never be the
wrong face. Before this, every wall fetched every face again at each slide:
16,672 requests and 700 MB in one hour through the tunnel, enough to fill the
site's link and slow every other page. `private` keeps the copy on the screen
and out of Cloudflare's cache. Refusals (404) carry no cache rule.

## D8 — The roster is a mirror of unggul_att, read-only here

`modules/roster/sync.ts` pulls a rolling window from the unggul_att API and reconciles
it: a plan that was cancelled at the source disappears here too. Consequence —
there is no upload and no revision screen; correcting a roster means correcting
it in unggul_att. The `roster_revisions` tables survive as the record of
decisions taken while those screens existed, and nothing writes to them.

## D9 — In-process scheduler

The morning timeline is driven by `modules/muster/scheduler.ts` inside the API process, with
stages as `timeline_stages` rows (editable). No external cron, no worker
fleet — single-site scale does not need one yet. It ticks once a minute on
second :01 of the clock, a chain of timeouts re-measured each time, so a stage
fires a second after its time whatever second the process started on.

A stage's time can mean something to code that never fires it: `ftw-deadline`
and `finger-in` are markers whose _hours_ are the pass rule, and `shift-start`
is the moment the yard walls turn over. That was `ftw-ingest` until the two
had to move apart — the walls want the changeover early so the incoming crew
sees a provisional line-up on the way in, while the pull must sit next to the
upload deadline or it closes before the last on-time upload arrives.
`shiftGates()` reads `shift-start` and falls back to `ftw-ingest`, so an
installation that has not added the stage keeps the changeover it had.

## D10 — First login provisions the account

An employee on the register logs in with their NIK and the issued default
password; if no account exists, login creates one with the `user` role and the
forced-password-change gate armed (`modules/auth/provision.ts`). The register is
already the authority on who works here, so an administrator re-typing the same
NIK into the Users screen was work the system could do itself.

Consequences, all deliberate:

- **The default password is now the gate on the whole register**, not just on
  the accounts an administrator chose to create. Anyone who knows it and a NIK
  can obtain a `self`-scoped account. Treat `DEFAULT_USER_PASSWORD` as a
  credential to be set per installation, not left at whatever the example file
  carries.
- **Deactivating an account still holds.** Provisioning only runs when _no_ row
  exists for the identifier, so `active = false` is never undone by a login.
- **An employee recorded `nonaktif` gets nothing** — the status list is
  positive (`aktif`, `standby`), so a status added later is denied a login
  until someone decides otherwise.
- Administrators are still made by hand. Raising a role is the only account
  work left in the Users screen.
- **From outside the site, D10 does not apply** (D11): login provisions
  nothing there, and an account still on the issued password is refused.

## D11 — The login is reachable from the internet, so its budget is spent first

Owner, 2026-10-17: the installation is opened through a Cloudflare Tunnel
(`docs/deploy.md`, _Opening the installation to the internet_). Until then the
person login had no throttle and D10's issued password was only as exposed as
the LAN. Three rules now hold:

- **Two guess budgets** (`modules/auth/login-throttle.ts`): 10 failures per address,
  everywhere, and 10 per account from outside the site, each per 15 minutes.
  An attempt is reserved in Redis **before** the account is read or the
  password verified, as the Operations Center's is. Success clears the
  account budget and refunds its own attempt to the address, so a carrier's
  CGNAT or an office never runs out on correct logins. It does not clear the
  address's earlier failures, or a guesser holding one real account would
  reset his own every ninth try. The account budget is not spent or checked
  on site, so an outsider can exhaust it but cannot lock its owner out at the
  muster. The price, accepted: whoever knows a NIK can keep that person's
  off-site login refused.
- **A first login happens on site** (`modules/auth/site-network.ts`): provisioning, or
  an account with `mustChangePassword`, from an address outside
  `SITE_NETWORKS` (default: private ranges and loopback) is a 403
  `first_login_on_site`. It is only said after the right password, so a wrong
  one still reads as `invalid_credentials`. A missing or unreadable address
  is outside.
- **At most four argon2 verifications at once** (`modules/auth/password.ts`), shared by
  the person and Operations Center logins. A finishing call hands its slot to
  the next waiter directly, so a newcomer cannot slip in between.

The address is `clientIp`'s. Behind the proxy, a request with no
`X-Forwarded-For` has none, rather than its socket's, which would be another
container's private address and read as the site. The address is only the
client's own because Caddy writes
`X-Forwarded-For` itself on both listeners: the peer on the LAN one, Cloudflare's
`CF-Connecting-IP` on the tunnel one (`deploy/Caddyfile`). Behind cloudflared
without that, every request would carry cloudflared's address, and one
person's typos would lock out everyone at once.

## D11 — The PLAN import saves a default; Reset applies it

The PLAN spreadsheet used to write `fleet_plan_slots` directly, adding and
moving pairings. The owner (2026-10-29) separated the two acts: the file is the
**whole default plan**, committing it replaces `fleet_plan_defaults` (plus one
`fleet_plan_default_imports` audit row) and never touches the live plan, and
`POST /plan/reset` is the only door from the default to the live plan.

Consequences, all deliberate:

- **The engine, the walls and the slips keep reading `fleet_plan_slots`
  alone.** A bad file cannot reach a running shift; a Reset can, so it goes
  through a confirmation dialog backed by `GET /plan/reset/preview`.
- **Capacity is judged within the file.** Neither the live plan nor the old
  default counts; every accepted row does, unchanged ones included.
- **Reset skips and lists, it does not force.** Default pairings that fail
  `pairingRefusal` (planning flag on) today are returned as `skipped` with the
  refusal text. A live pairing already identical to the default stands even if
  it would be refused now: Reset restores, it does not audit.
- **Serialisation.** Import and Reset take the same transaction-scoped advisory
  lock (a row lock cannot protect a table whose rows are all replaced); Reset
  additionally locks every unit either plan names, sorted, before recomputing
  the diff, like the dialog. Max 2 per unit holds because the default is
  validated to at most two per unit and every non-default live pairing is
  released.
- **No default is a state, not an error for reads.** `GET /plan/default` answers
  JSON `null`; the reset routes answer 409 `no_default`.
- `fleet_plan_defaults.employee_id` is `set null` (the kept `nik`/`name` still
  identify the pairing, and Reset lists it as skipped), `unit_id` is `restrict`,
  `import_id` cascades because a commit always replaces every row.

## D12 — PLAN Generate puts spares on today's empty units

Owner (2026-10-30): the PLAN tab fills the units nobody works today from the
shift's spares, so a unit whose operator is on leave is crewed in the plan
before the board is built. The rule is pure (`planGenerate` in
`src/modules/allocation/plan-generate.ts`); `modules/allocation/generate.ts` loads and
writes, and is mounted beside the PLAN routes under `/fleet-allocation`.

- **The engine's spare step without readiness.** Same eligibility
  (`pairingRefusal`, planning flag off, so `aktif` only) and the same order
  (Prioritas Alokasi rank, unranked last, ties `asc(code)`); no FTW, no finger.
  Spares are taken by NIK so the answer is deterministic.
- **Shift from the clock at noon**, not the timeline's `shift-start`: before
  12:00 the day shift, after it the night, on today's roster date. The owner
  named the boundary; the PLAN's crew table already opens on the same rule.
- **Spare = no PLAN slot anywhere**, rostered `D`/`N` for that shift. A holder
  whose own unit is broken down is not moved.
- **A full unit gives up a seat.** With two holders and neither on the shift,
  the standby one is released first, then one not working today, then one on
  the other shift (lower NIK on ties). Max 2 per unit holds; the released
  operator comes back through Reset.
- **Preview, then confirm.** `GET /plan/generate/preview` (view) and
  `POST /plan/generate { shift }` (manage). The commit takes the D11 advisory
  lock, locks every unit in allocation sorted by id, recomputes, and refuses
  409 `shift_changed` when the clock has crossed noon or midnight since the
  preview. History lines carry source `generate`, releases before
  assignments.
- **The commit writes what was previewed.** The preview carries a token, a
  sha256 over its (unit, spare, released holder) lines; the commit recomputes
  under lock and answers 409 `preview_stale` when the token differs, so a
  release nobody saw is never written. It reads only the units it locked.
- **Lock order is units before slots, everywhere.** The commit sets
  `lock_timeout` 5 s (55P03 and 40P01 answer 409 `plan_busy`). The slot
  release route (`DELETE /plan/slots/:unitCode/:nik`) now locks its unit
  first, like the assign route: its history insert needs a key-share lock on
  the unit, and taking the slot first could deadlock with a commit holding
  every unit.

## D13 — `/v1/me` answers only about the caller, so it needs no menu

The mobile app's operator screens (owner, 2026-10-17) are about one person:
their coming shift (`/me/shift`), past seats (`/me/seats`), FTW and
attendance history (`/me/fit-to-work`, `/me/attendance`) and notifications.
The NIK is the account's, never the request's, so no grant could widen what
they return, and an operator whose role was trimmed still sees their own
seat. The `self` macro (`requireSelf`) keeps the rest of the gate: a person
and not a screen, and not before the issued password is changed.

FTW and attendance history are `/me/fit-to-work` and `/me/attendance`
(2026-11-22): the rows the web lists build (`ftwListRows`,
`attendanceRows`), with the scope pinned to the caller's NIK. The lists
themselves narrow by the caller's _scope_ (`nikInScope`, since 2026-10-17),
which is one person only for a `self` role. Any wider account reaching the
Riwayat tabs downloaded its department or the whole site, up to 62 days over
mobile data, to show one person (mobile team). The rows are built in one
place either way, so there is still one place to get the filtering right.

`/me/shift` is about the shift that matters to the person, not the running
one: opened at 21:00 the evening before a day shift, the running shift is
tonight's. Before the board it is the plan, with the reason a holder would
not keep the unit (breakdown, out of the fleet, the board's own
`pairingRefusal`, a partner rostered alongside). After it, the board's seat,
held back as the slip is.

## D14 — A person's seat is pushed no earlier than the slip prints

`person_notifications` rows are written at the event and wait for
`available_at`: a holder's at once, a spare's and any hand placement's at
`finger-second`. `deliverDue` pushes what has come due, after a board is
stored, after a placement, and at the `finger-second` stage. Delivery never
fails the work that caused it, and with no `FCM_SERVICE_ACCOUNT_FILE` it
sends and marks nothing: the in-app list is the record, the push a nudge.

FCM is spoken directly (HTTP v1, a WebCrypto-signed JWT), not through an SDK:
two requests do not justify a dependency. Only `UNREGISTERED` drops a token.

Hardened after review (2026-10-17):

- **Claimed, then sent.** `deliverDue` claims rows with `UPDATE … WHERE
pushed_at IS NULL RETURNING` before sending, so the `finger-second` stage
  and a placement delivering at once send each row once. A row none of whose
  phones took it is released again and retried inside the 12-hour window.
- **Only an account that may still be told**: active and past its password
  change. A deactivated or reset account's phone may be in somebody else's
  hand. Every platform since 2026-12-04: an iOS token is an FCM token, and
  FCM hands its message to APNs (the `apns` block in `modules/notice/fcm.ts`).
- **A regenerated board reconciles.** What each person was last told about
  each unit is compared with the new board: a seat still waiting for the
  second finger is taken back, one already shown is retracted with
  `seat-removed`, one already known is not announced twice. A board for a
  muster already over announces nothing.
- **At most five phones per account**, the oldest dropped.
- **`/me/seats` returns only shifts strictly before the running one**, or
  before today when the timeline cannot say which is running: a board built
  early for a coming shift would otherwise name a spare's unit before the
  slip.

### Every notice after the seats (2026-12-04)

The seven kinds the owner agreed (docs/prd.md, _The notices beyond the
seat_) live in `src/modules/notice/`, one file per kind, and are all written
through `modules/notice/announce.ts`: rows inserted `ON CONFLICT (dedupe_key) DO
NOTHING`, only for employees with an active account, then `deliverDue`.
`announce` never throws, and callers wrap their recipients query in
`safely`, so a notice cannot fail the work it reports. Callers announce
**after** their transaction commits:

- `plan-changed` — `recordPlanChanges` collects each write's changes into
  a `moved` list the route announces once the transaction is done; a
  rolled-back write tells nobody.
- `roster-changed` — after `POST /v1/roster-corrections` and its revoke.
- `board-built`, `board-failed` — in `allocate`, beside the shared rows.
- `finger-open` — in the `finger-ingest` hook, detached.
- `plan-reminder` — the new `plan-notice` stage, detached. It is the one
  stage about a shift on another day: `nextStartDate` (`modules/muster/stage-time.ts`)
  reads the shift's start and announces its next one after the moment it
  fires. Worded by `planFacts` + `standing`, exactly as `/me/shift` before
  a board.
- `simper-expiring` — `sweepSimper` in `tick`, once a day from 07:00,
  claimed in Redis like a stage.

`announceBoard` reads only the `seat-*` rows when it reconciles, so a plan
reminder naming the same unit is never taken for a seat. `pushText`
(`modules/notice/push-text.ts`) words every kind; `pushData` sends
`{ id, kind, date, shift, unit }`.

## D14 — The phone reads what the walls and the Operations Center read

The mobile app (stage 3, 2026-10-18) gets no screen-shaped routes of its
own where one already answers the question, so the phone cannot disagree
with the TV or the ops console:

- **Papan ACTUAL is the fleet wall.** `GET /v1/fleet-allocation/actual/display`
  accepts the `fleet-allocation` menu as well as `display-fleet`. Its photo
  route stays the wall's own. Called with no `?device=`, it is the site:
  every formation, then the support group (`groupIntoFleets`' `site`), so the
  phone's empty count is the board's (2026-11-13). It carries `gates` (2026-11-13):
  the shift's eight gate times, "HH:MM" (`rosterIngest`, `shiftStart`,
  `fingerIngest` = `finger-ingest`, 2026-11-30, `ftwDeadline`, `fingerIn`, `board` = `spare-validate`, `secondFinger`,
  `busDepart`), built by `shiftGateTimes` in `modules/muster/stage-time.ts` and shared with
  `/me/shift` through `ShiftGatesSchema`, so the two never name a gate
  differently. All null with no running shift; null per gate with no active
  stage. A supervisor with no seat, and without the `timeline` menu, can draw
  the shift's timeline and is told when the line-up is due to be final. Each
  card also carries `className` (the unit's `unit_classes` name, empty on the
  spare wall) for the Beranda's empty-units-per-class list. Since 2026-11-30 it
  also carries `typeName` and `unitKind` (`unit_types.name` and `.kind`, the
  latter null on the spare wall), `placedAt` (the hand placement that stands,
  from `fleet_placements`, `modules/allocation/board-card-facts.ts`) and `ftwCategory` /
  `ftwSentAt` (Universe's category and the filed "HH:MM", from the reading the
  wall already loads). The unit's identity for `/me/shift`, the id card and
  `/unit-status/` is read by `modules/fleet/unit-identity.ts`.
- **The timeline monitor is the Operations Center's reading.**
  `GET /v1/timeline/runs` (menu `timeline`, view) returns the running shift,
  each stage with its claim and last logged run, and the heartbeat, from
  `modules/operations-center/muster-stages.ts`, which `/v1/ops/overview` now
  uses too. Nothing else of the Operations Center leaves through it.
- **The Pengawas Lapangan reads what the web reads** (S5): unit status and
  its trail (`/unit-status`, unpaged; the web's screen reads the paged
  `/unit-status/list` beside it, ADR-0012 amendment of 2026-12-15, and one
  unit's row at `/unit-status/:code` for its history drawer), and a
  scanned card (`/id-card/:nik` and its
  photo, scoped as every read of the register; the photo's 200 is published as
  `image/*`). Since 2026-12-02 also every card it may open at once
  (`GET /id-card/`, for scanning without signal), assembled by `modules/ticket/cards.ts`
  with the batched `seatsOf`, `firstTapsOf` and `personShifts` that the
  one-person readers now call; tagged with a weak ETag (304 on a match, named
  in the description rather than as a bodiless response, which Elysia would
  publish as invalid `content`) and gzipped on request (`libs/http-cache.ts`). The spec publishes those GETs only; a status change and the
  wall's photo feed stay out (test-asserted).
- **The Superadmin acts through the web's own routes** (S6): the Actual
  tab's candidates and hand placement (with its FTW acknowledgement), account
  reset and deactivation, and `/timeline/runs`. The spec leaves out deleting
  an account, the account import, timeline edits and regenerating a board.
- **Dashboard and Laporan are the web's** (S7): `GET /v1/dashboard/`, whose
  sections arrive only for the grants the caller holds, and
  `GET /v1/reports/{kind}`, one report for a date and shift, scoped as on the
  web. The workbook export and the departments list stay out (test-asserted).
- **`/me/shift` carries its gates** (`rosterIngest`, `shiftStart`,
  `ftwDeadline`, `fingerIn`, `board`, `secondFinger`, `busDepart`, "HH:MM" or
  null; the first two since 2026-11-13, shared with the fleet wall), so the
  app words "Batas 05:25" from the timeline and never from a constant.
- **`/me/shift` says how a seat came and went** (screen audit, 2026-11-09):
  `boardAt` (when the board was last built), `seat.source` and
  `seat.placedAt` (the hand placement that stands, from `fleet_placements`),
  and `withdrawn`, the seat the person was told of and has lost: its unit,
  when and why (`cause`, now written into each `seat-removed` notice as
  `regenerated` or `manual`), the slip that named it, and the unit's last
  status change in the day before. `withdrawn` is read from the person's
  own notices that have come due, so a seat given back to a spare stays
  withdrawn until the second finger, as the slip would; it never runs ahead.
- **`/me/profile`** (screen audit, 2026-11-09): the caller's own name, NIK,
  department, position and company, under `self` like the rest of `/me`.
  The staff Profil needs it because `/employees/:nik` asks for the
  `employees` menu, which the Pengawas Lapangan does not hold; granting it
  with scope `all` would open the whole register to read one line.
  Since 2026-11-10 it also gives the SIMPER card (`simperNo`,
  `simperTypeName`, `simperExp`) and the codes held (`skills`, each with the
  catalogue's `description`, sorted by name) for the Profil "SIMPER" list.
  The register keeps one expiry per person, not per code, and eligibility
  reads it that way, so the card's date is given once. Empty card fields
  are null, never `""`.

The phone app lives in its own repository (2026-11-25) and generates its
client from `/openapi`. This repo no longer commits a mobile document; the
integration document (`modules/integration/openapi.ts`) is the only one, converted to
OpenAPI 3.0 by `libs/openapi-30.ts`. Counts and minutes are `t.Integer`, so a
generated client reads them as integers rather than doubles.

The committed document describes every answer (`libs/openapi-responses.ts`,
2026-11-09): each operation's success; its route's refusals with the `code`
values it can send (named in the description, never an `enum`); the session
gate's `unauthenticated` / `forbidden` / `password_change_required`; and the
two the app adds around every route in `onError`, 422 `validation_failed`
(with `issues`) wherever the operation takes input and 500 `internal_error`
everywhere. A test fails on a placeholder description, a missing 422 or 500,
or a documented code on a status the route does not declare.

Every answer also carries a real example (`libs/openapi-examples.ts`, 2026-11-09),
because a viewer otherwise shows each field as `""`. Each success field gets
a value from `FIELDS`, curated per `parent.name` (a NIK, a unit code, an ISO
time…). Every closed set is listed in the field's description as
"Values: …", whether it is an enum (`status`, `reason`, `seat.source`) or a
free string with known values (`ftw.category`, `ftwDecision`, the report's
savera cells, the `refusal` sentences).
Every error example shows its route's first refusal code with the API's own
message. `openapi-examples.test.ts` fails on a field left without an
example, an error without a code, or an FTW category list that no longer
matches `modules/readiness/model.ts`.

## D15 — Nobody resets, switches off or deletes their own account

`POST /users/:id/reset-password`, `PATCH /users/:id` with `active: false`
and `DELETE /users/:id` answer 409 `own_account` when `:id` is the caller
(screen audit, 2026-11-09). Each locks the caller out, possibly mid-shift
with no other administrator on hand. The rule holds for every client. Renaming
your own account still works, and your own password is changed through
`/auth/change-password`. The last-roles-admin check stays as it was.

## D16 — Several roles per account, one per session

An account holds a default role (`users.role_id`) plus extras
(`user_roles`), so one person need not have two accounts (owner,
2026-11-27, `docs/prd.md` → Accounts and roles). A request still answers to
**one** role: the session's.

- **The session record carries the active role** (`roleId` in
  `session:<id>`). This bends the "nothing about identity travels in the
  session" rule from the session design on purpose. The value is a
  _choice among roles the account holds_, never a grant. `actingAs`
  (`modules/auth/principal.ts`) re-checks it against the account's current roles on
  every request, so a role taken away fails the next request with 401, as
  deactivation does. The session is then deleted, not just refused, so it
  does not linger until its TTL (logout itself would 401 on it). Login pins
  the role it acts as, the canonical id, compared case-insensitively. An
  administrator changing the default later does not move a working session.
  A record without `roleId`, which every session from before this change is,
  acts as the default. No one is signed out by the deploy.
- **Extras only, not every role, in `user_roles`.** Provisioning, the seed and
  the import keep writing `users.role_id` alone and stay correct, and the
  migration needed no backfill. The cost is that "who holds role X" reads two
  places. `roleHolderIds` (principal.ts) and `userCounts` (roles.ts) do that
  reading, and invalidation, deletion and scope narrowing go through them.
- **The cached principal moved to `princ:user:v2:<id>`.** An entry cached by the
  previous build has no `roles`. A new key misses, and the old entries age out
  on the backstop TTL.
- `POST /auth/switch-role` sits behind `session`, not `auth`, like
  change-password. The login picker runs before the change-password screen.
  It rewrites the record with `KEEPTTL XX`, and `issuedAt` is untouched, so
  switching never extends a session. `XX` matters: a logout landing between
  the read and the write must not recreate the key, which under `KEEPTTL`
  would come back with no expiry.
- Login with a `roleId` the account does not hold is 403 `role_not_held`
  rather than a silent fallback to the default. It is said only after the
  password was right. The login that provisions an account ignores
  `roleId` (that account holds one role), so a refusal never follows an
  account having been made.
- **Role-set writes read inside their transaction.** `PATCH /users/:id` locks
  the account row (`FOR UPDATE`) and reads its current set with `tx`.
  Otherwise an edit that read the extras before another committed writes
  them back over it.
- **The last roles administrator** is guarded on `PATCH`, `DELETE` and the
  import commit alike, under one advisory lock (`ROLES_ADMIN_LOCK`,
  `modules/auth/user-roles.ts`). Each path asks `rolesAdminExists` before and after its
  write and refuses only when the write removed the last one. An
  installation that already has none is not frozen. The lock is what stops
  two administrators removing each other at once.
- **A role deleted mid-write** fails the write on the foreign key. It is
  answered 422 `role_not_found` on the account routes and import, and 409
  `role_in_use` on the role delete, never 500.
- **Role names may not contain a comma** (422 `role_name_comma`). The import
  splits its `role` cell on commas, and the Users screen exports that way.
- **Known window:** a request that read the account just before an edit
  committed can cache the pre-edit roles after the edit's invalidation, for
  up to the 300 s backstop TTL. Deactivation has always had the same window.
  A version counter would close both, if it is ever worth it.

## D17 — A photo an employee sends waits in its own table until an admin approves it

(owner, 2026-12-07)

- **The official photo is still `employees.photo_file_name`, and only approval
  writes it.** A photo sent from the phone lands in
  `employee_photo_submissions`, so the walls, the ID card, the leaderboard,
  `/me/photo` and the integration API, none of which were touched, cannot show
  an unchecked face. That is a structural property: no reader has to remember
  to filter on a status. While one is pending the current photo stays official.
- **One pending row per employee**, held by a partial unique index. A new
  upload replaces it in one transaction and deletes the replaced file after;
  the `POST /me/photo` that loses the race removes the file it wrote. Approved
  and rejected rows stay as the trail; rejected, replaced and withdrawn files
  are deleted.
- **The same checks as the admin upload, plus the bytes**: `checkPhotoFile`
  (`modules/notice/photos.ts`) refuses a wrong type or size, and a file whose magic
  bytes are not an image, before anything is written. The stored name is
  generated, as D7.
- **The grant decides, never the NIK.** `/v1/employees/photo-submissions` and
  the per-person `GET .../photo/submission`, `approve` and `reject` need
  `employees` + `manage`, narrowed by scope as an employee edit is: a person
  outside it is a 404, so the register cannot be walked one NIK at a time.
  An admin may decide their own photo (first built the other way and
  reversed the same day: the same grant already uploads a photo for themselves
  directly, so the block only stopped a lone admin); `reviewed_by` is always
  the deciding account. An employee without the grant gets a 403.
- **Approval locks the employee row** (`FOR UPDATE`), writes the official
  column, deletes the replaced official file after the commit, then announces
  `photo-approved`. Rejection needs a reason (1–300, trimmed), deletes the file
  and announces `photo-rejected`; both go through `modules/notice/photo-decided.ts`
  and `announce`, so only a person with an active account is told.
- **An admin's direct upload** (`POST /employees/:nik/photo`) is official at
  once and withdraws the person's pending submission and any rejection not yet
  answered. Deleting an employee removes the pending file too.
- `GET /me/profile` carries `photoSubmission` (the pending one, or the latest
  rejection not yet replaced; `null` otherwise). Files are served with
  `nosniff`.

## D18 — The employee register is paged, and its rows are slim

`GET /v1/employees` returns one page, never the whole register (thousands of
people). It takes `page` (at least 1, default 1) and `pageSize` (1-100, default 10) beside `q`, `departmentId` and `status`, and answers
`{ rows, total, page, pageSize }`, the roster grid's dialect.

- **Total follows the filters.** The page and the count are built from one
  shared source (`registerSource` in `modules/roster/employees.ts`) and one
  where clause, scope included, so `total` can never describe a different set
  than `rows`, and a department-scoped caller never counts other departments.
  The count leaves out the permit-type left join: it only adds a name.
- **A page past the end is not an error.** It answers `rows: []` with the true
  `total`; clamping is the client's job.
- **Order is stable.** Inactive last, then `updated_at` and `created_at`
  descending, then name, then id, so adjacent pages never overlap.
- **Slim row.** Each row carries only what the table shows (`EmployeeListRowSchema`:
  id, NIK, name, department, position, permit type name, number and expiry,
  SIMPER code names, status, induction hold, photo file name). The rest of the skills and the personal and housing
  fields stay on `GET /v1/employees/:nik`, which is the full record.

## Known debt

- `users` links to employees by NIK string; renaming a NIK orphans the
  account and dept/self scope goes silently blind (`docs/known-issues.md`
  at the repo root).
- TLS undecided (blocks real accounts); Redis unauthenticated in dev.
