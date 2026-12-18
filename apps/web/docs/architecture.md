# Web architecture

Next.js (App Router) over the Elysia API. Data via Eden Treaty + TanStack
React Query. Vendored shadcn-style design system (see `design.md`).

## Layers (dependency flows downward only)

| Layer         | Path                        | Role                                                                                                 |
| ------------- | --------------------------- | ---------------------------------------------------------------------------------------------------- |
| Routes        | `app/(app)/{menu}/page.tsx` | Thin wrappers: set `metadata`, render a menu component. Never put logic here.                        |
| Pages         | `components/menus/*`        | One component per menu/sub-page; owns local state, fetches through `lib/queries`.                    |
| Shell         | `components/layout/*`       | Sidebar, topbar, role shell — visibility from `RoleProvider` permissions.                            |
| Auth pages    | `components/auth/*`         | Login and change-password forms.                                                                     |
| Design system | `components/ui/*`           | Vendored compound components. Backend/data-agnostic.                                                 |
| Contexts      | `components/providers/*`    | Theme, role/permissions, React Query, i18n, toast. No data stores.                                   |
| Data & rules  | `lib/*`                     | `api.ts`, `queries/*`, `access.ts` (re-export from contracts), `nav.ts`, `i18n/`, `query-client.ts`. |

New menu = slug + label in `@universe/contracts` + component in
`components/menus/` + registration in `components/menus/registry.tsx` + thin
`page.tsx` under `app/(app)/` + **a leaf in `lib/nav.ts`**. The nav leaf is not
cosmetic: `lib/um-data.ts` builds the Roles permission matrix from `NAV`, not
from `MENU_SLUGS`, so a menu missing there cannot be granted to any role
through the Roles screen. Typecheck will not catch it — everything else keyed
by `MenuSlug` is either `Partial<>` or derived at runtime.

## Routing & auth (three layers, one boundary)

1. `proxy.ts` — cookie **presence** check only. Redirects anonymous requests
   to `/login`. UX, not security; do not add authorization here (it runs on
   every request and must not touch the database).
2. `app/(app)/layout.tsx` — server-side session re-check for the shell. Kiosk
   pages sit outside this layout, so for them layer 3 is the only re-check.
3. **The API auth macro** — the actual boundary; every route re-authorizes.
   A caller who defeats 1–2 reaches a shell with no data.

Kiosk pages under `/display/*` accept **either** the device cookie
(`universe_device`) or a user session, because a kiosk has two legitimate
viewers: a wall-mounted TV that logs in as nobody and carries only what a
pairing link minted, and a person checking the same wall from their desk.
Admitting the device cookie alone sent every human visit to a login page that
could not help — signing in produced a session, and a session was exactly what
the check refused. A person still needs the menu's `view` grant from the API;
a device is still refused on writes and on any route not marked `allowDevice`.

**The API resolves the user session before the device session**
(`auth/macro.ts`), so signing a low-privileged account into a paired TV's own
browser darkens that screen: the session wins, fails the grant check, and the
device cookie beside it is never consulted. Pair TVs and leave them logged out.

**An account with several roles chooses one per session.** `login-form.tsx`
renders `auth/role-picker.tsx` after the password is accepted when
`principal.roles` has more than one entry (every time), and the topbar's account
menu lists the same roles under **Masuk sebagai**. Both call
`POST /v1/auth/switch-role`. The topbar then goes to `/dashboard` with
`router.refresh()`, because the shell's grants are read from the session in
`app/(app)/layout.tsx`, and the page on screen may not exist for the new role.
`principal.roleId` / `scope` / the permissions are always the **active** role.

The device cookie is set by the API and read by the web app. Cookies ignore
ports, so a dev cookie set on :3001 is sent to the web app on :3000; a
**split-origin deployment breaks that** and needs the `sameSite`/`secure` pair
changed together.

Note also that the shell's own `display-attendance`/`display-fleet` menus
share the `/display` prefix without the trailing slash — the proxy
distinguishes them deliberately.

**Finding this file:** Next 16 renamed `middleware.ts` to `proxy.ts`. Grepping
for a middleware file finds nothing and the redirect looks like it comes from
nowhere.

## Data flow

- Eden Treaty clients in `lib/api.ts`: `api` (browser) and `serverApi()`
  (Server Components, forwards cookies). Typed by `App` from `@universe/api`
  — type-only import, no server code in the bundle, no codegen.
- React Query definitions per domain in `lib/queries/{domain}.ts`
  (`query-client.ts` holds defaults). Menus call these, never raw fetch.
- The Karyawan list is server-paged: `employeesQueryOptions` takes
  `page`/`pageSize` beside the filters, passes the query's abort signal to
  Eden, and answers `{ rows, total, page, pageSize }` of slim rows
  (`EmployeeListRow`); the full record (`EmployeeRow`) comes from
  `employeeQueryOptions`. `menus/employees.tsx` keeps the previous page as
  placeholder data, prefetches the next, and clamps after a delete. Roster
  detail still pages the same way from component state (ADR-0012).
- A list's state lives in the URL. `lib/list-state.ts` is the shared pure seam:
  `createListState({ spec, defaultPageSize, pageSizes })` returns the only code
  that knows the parameter names and how they parse, serialize and transition
  (`parse`, `serialize`, `with*`, `clampPage`, `toFilters`, `toExportQuery`).
  Malformed values read as defaults, defaults are not written, and a search or
  filter change returns to page 1. A screen configures it with its filter spec;
  the register's `lib/employees-url-state.ts` is that configuration and keeps
  its exported names. Two callers do the actual I/O through it: the route
  (`app/(app)/employees/page.tsx`) reads the server's `searchParams`, and the
  screen reads `useSearchParams` and is the only writer. The route stays a thin
  wrapper. `lib/list-prefetch.ts` (`prefetchList`) is the shared server helper:
  it hands each of the screen's prefetches the server client (`serverApi()`),
  so every prefetch is built from the screen's own query options and key and
  its `queryFn` cannot drift, and it swallows a failed prefetch so the client
  query runs.
  `lib/employees-prefetch.ts` uses it for the page, the active catalogues and
  (manage access only) the photo queue. They are handed over in a
  `HydrationBoundary` inside `<Suspense>`. The screen writes the URL with
  `window.history.replaceState(null, …)` (never `window.history.state`: Next
  skips its `useSearchParams` sync for a state that carries its own `__NA`
  marker), not `router.replace`, which would re-run the server prefetch on every
  change; the search is debounced 250 ms before it reaches the URL.
- The ten catalogue screens are server-paged the same way. `menus/master.tsx`
  reads its state through `lib/master-url-state.ts` (`catalogueListState(kind)`,
  the shared list state configured with `CATALOGUE_FILTER_SPECS` from
  contracts), and its route (`menus/master-route.tsx`, one line per
  `app/(app)/<kind>/page.tsx`) prefetches through `lib/master-prefetch.ts`: the
  requested page and the selection list behind the parent picker.
  `masterListQueryOptions(kind, query)` is the paged list (key
  `["master", kind, "list", query]`); `masterOptionsQueryOptions` is the
  selection list (ADR-0012), and a write invalidates `["master", kind]` and so
  both. Rows carry the parent's names, so no screen reads a second catalogue to
  label them. Bulk selection is the pure `menus/master-selection.ts` (id to
  display name, accumulating across pages), with a `bun test` beside it.
- The add and edit employee pages open with their data loaded. Their routes
  (`employees/new`, `employees/[nik]/edit`) are async server components;
  `lib/employee-form-prefetch.ts` prefetches the six active catalogues, the
  edited employee's record and, for a department-scoped session, the caller's
  own record, through the form's own query options with `serverApi()`
  (`masterOptionsQueryOptions` and `employeeQueryOptions` take the client as
  an argument). A failed prefetch is not rethrown: the form's query runs and the edit page keeps its
  not-found state for an unknown NIK. No loading skeleton. Active-only catalogue
  queries have a 10-minute `staleTime` (`CATALOGUE_STALE_TIME` in
  `lib/queries/master.ts`); the paged list read keeps the global 30 s.
- The unit register (`menus/database-unit.tsx`) is split the same way: the unit
  selection list (`unitOptionsQueryOptions`, key `["units", "options"]`, active
  units, slim, 10-minute stale time; Fleet Setting's pickers read it) and the
  paged list (`unitsQueryOptions(query)`, key `["units", "list", query]`), so a
  unit write invalidating `["units"]` refreshes both. Its URL state is
  `lib/units-url-state.ts` (the shared list state with `UNIT_FILTER_SPEC`;
  `unitReturnTo` is the safe return address for the add, edit and import pages).
- The account list (`menus/um-users.tsx`) is split the same way: the paged
  list (`usersQueryOptions(query)`, key `["users", "list", query]`, so an
  account write invalidating `["users"]` refreshes it), its URL state
  `lib/accounts-url-state.ts` (the shared list state with `ACCOUNT_FILTER_SPEC`;
  `accountReturnTo` is the safe return address of the import page), its filter
  fields `lib/accounts-filters.ts` and its prefetch `lib/accounts-prefetch.ts`.
  The route (`users/page.tsx`) is an async server component. The export is
  `GET /v1/users/export` with the list's search and filters.
- The add and edit unit pages (`database-unit/new`, `database-unit/[code]/edit`)
  are async server components like the employee form: `lib/unit-form-prefetch.ts`
  prefetches the six active catalogues (Kelas, Jenis, Model, Merk, Kode SIMPER,
  Departemen) and the edited unit through the form's own query options, with no
  skeleton. The pickers are `AsyncSelect` in local-options mode, starting empty.
  The form's decisions (field order, required Kode/Kelas/Jenis/Model/Merk, API
  errors to fields with `unit_exists` onto Kode, first invalid field, the
  next-unit reset of Simpan & tambah lagi, safe return) are the pure
  `lib/units-form-rules.ts`, with a `bun test` beside it.
- The add and edit account pages (`users/new`, `users/[id]/edit`) are async
  server components like the unit form: `lib/account-form-prefetch.ts` prefetches
  the role selection list (`roleOptionsQueryOptionsFor(client)`, key
  `["roles", "options"]`) and the edited account (`userQueryOptions(id, client)`,
  key `["users", "detail", id]`) through the form's own query options, with a
  loading skeleton; an unknown id is `notFound()` on the server. The form
  (`menus/account-form.tsx`) is closed to anyone without `users:manage`. Its
  decisions (field order Nama, Email, NIK, roles, default role, Aktif; the
  Email/NIK rule; API refusals to fields, including the 409 `own_account` and
  `last_roles_admin` and the 422 `nik_not_registered` and `identifier_required`
  that carry a code of their own; how ticking a role moves the default; safe
  return; the add and edit links) are the pure `lib/accounts-form-rules.ts`,
  with a `bun test` beside it. The employee suggestions still come from
  `loadEmployeeSuggestions`, applied by `menus/um-user-suggest.ts`.
- The add integration client page (`integrations/new`, menu `integrations`,
  `manage` only: a `view` holder gets not-found) is an async server component
  that reads `returnTo` through `safeReturnTo` and prefetches nothing, because
  the form needs no data. Its route has its own `loading.tsx`
  (`menus/integration-form-skeleton.tsx`). The list's Tambah passes the list's own
  address as `returnTo` (`addIntegrationHref`). The form is
  `menus/integration-form.tsx`: name, access (one checkbox per scope, listing
  its endpoints, nothing ticked at the start), addresses and the dates
  (`ValidityFields`). Buat is enabled from the start; pressing it marks a missing
  name and an unticked access group and a date problem, each on its field, and
  focuses the first. After creating, the same page swaps to the token panel
  (`menus/integration-token.tsx`, shared with the Ganti token dialog): the token,
  Salin (the selection fallback is the path that runs on plain http) and the
  `Authorization: Bearer` usage. The `beforeunload` guard stays on while the
  token shows, **Sudah saya salin** takes it off and returns through safe return,
  and the create mutation has `gcTime: 0` and is reset on leaving, so the token
  is not left in the mutation cache. The form's decisions (field order, required
  name and access, the dates' problems onto their fields, API codes to fields,
  the request body, safe return) are the pure `lib/integrations-form-rules.ts`,
  with a `bun test` beside it.
- The edit integration client page (`integrations/[id]/edit`) is the same form
  (`IntegrationForm` with an `id`), replacing the Ubah masa berlaku dialog.
  Its route prefetches the client (`prefetchIntegrationClient`, key
  `["integration-clients", "one", id]`, `retry: false`) and has its own
  `loading.tsx`; an unknown id or a revoked client shows the not-found state.
  The record seeds the form's state in a `useState` initializer of a child
  component (a refetch never overwrites typing). `editBody` sends only the
  changed fields and `validateFields` takes the opening values, so an
  untouched past end is not flagged. A save puts the answer into the one-client
  cache, invalidates the `["integration-clients"]` prefix, takes the guard off,
  toasts and returns by safe return. The list's Edit action (live clients) goes
  through `editIntegrationHref`.
- The role list (`menus/um-roles.tsx`) is the same shape: its URL state is
  `lib/roles-url-state.ts` (the shared list state with `ROLE_FILTER_SPEC`), its
  filter fields `lib/roles-filters.ts`, and `app/(app)/roles/page.tsx` prefetches
  through `lib/roles-prefetch.ts` the requested page
  (`rolesQueryOptions(query)`, key `["roles", "list", query]`) and the RBAC
  matrix (`roleMatrixQueryOptions()`, key `["roles", "matrix"]`), which never
  follows the list's view. A role write invalidates `["roles"]`, so the list,
  the matrix and the selection list refresh together. Export is `fetchBlob` on
  `/v1/roles/export` with the list's search and filters.
- The add and edit role pages (`roles/new`, `roles/[id]/edit`, with their own
  `loading.tsx` skeleton) render `menus/role-form.tsx`. The edit route is an async
  server component: `lib/role-form-prefetch.ts` prefetches the role
  (`roleQueryOptions(id)`, key `["roles", "detail", id]`, no retry on 404/422) with
  `serverApi()`; the add route prefetches nothing. The form's decisions (field
  order name, description, Lingkup; the required name; `role_name_comma` and
  `scope_unsatisfiable` onto their fields with the API's words, `role_exists` onto
  the name; the request body; the add and edit hrefs; safe return through
  `roleReturnTo`) are the pure `lib/roles-form-rules.ts`, with a `bun test` beside
  it. The form opens only for `roles:manage` (`notFound()` otherwise, as for an
  unknown id), a locked role renders read-only with Kembali, and a save
  invalidates `["roles"]`.
- The wall lists (`menus/display-admin.tsx`, one component for Display
  Attendance and Display Fleet, parameterised by kind) are the same shape: URL
  state `lib/walls-url-state.ts` (the shared list state with
  `DEVICE_FILTER_SPEC`; `wallsQuery(kind, state)` adds the kind to the query),
  filter fields `lib/walls-filters.ts`, and each route
  (`app/(app)/display-attendance/page.tsx`, `display-fleet/page.tsx`) is an async
  server component that prefetches the requested page through
  `lib/walls-prefetch.ts` (`wallsQueryOptions(query)`, key
  `["devices", kind, "list", query]`, refetched every 30 s so Online/Offline
  stays true). A wall write invalidates `["devices", kind]`, so the list and the
  next-ID suggestion refresh together. The add page
  reads `nextWallIdQueryOptions(kind)` (`GET /v1/devices/next-id`, prefetched by
  its route) and opens with the ID field filled; see #164.
  Each module has a `bun test` beside it.
- List filters (ADR-0013) have three homes. The grammar (`field=operator.value`,
  field types, operators, parse and serialize) is `packages/contracts/src/filters.ts`,
  with each endpoint's declared fields beside it (`employee-filters.ts`); the
  browser's URL state, the server prefetch and the API all read through it. The
  data-agnostic helpers (field definitions, the menu's sections, pill text) are
  `lib/filters.ts`, and a screen's columns declare their fields
  (`lib/employees-filters.ts`). The components are `components/ui/filter-bar.tsx`
  (`FilterBar`, `FilterFieldMenu`, `FilterEditor`, `FilterPill`), which take
  definitions and applied filters and hold no data. The date type's editor is
  `components/ui/calendar.tsx`, with its month grid and click state in the pure
  `components/ui/calendar-model.ts` beside it. A month's title opens the
  month picker (a year stepper over twelve months, #221); its bounds
  (`monthOutOfRange`, `yearOutOfRange`) and where the focus lands
  (`stepMonthPicker`, `sameDayIn`, `focusInView`) are in the model too. The
  panes are keyed by position, so a pressed arrow survives the move. A click
  that re-renders what it hit leaves a detached `e.target` by the time
  `DropMenuWrap`'s `document` listener runs (React handles it first, on the
  same node), so the wrap tests `e.composedPath()`, the path as the click
  began, never `contains(e.target)`. As React hears a key first, the wrap leaves an
  Escape that is already `defaultPrevented`: the month grid claims it to go
  back to the days (`clampMonth` opens the grid inside the bounds).
- Binary downloads go through `fetchBlob` (see `rules.md` for why).
- Legacy: a few `lib/*-data.ts` sample modules feed menus the API does not
  serve yet (notifications, parts of display). They shrink over time; never
  add one. The fit-to-work menu and the attendance
  menu read the readiness snapshots via `lib/queries/readiness.ts` —
  date-range queries plus a manage-mode manual sync, with `lastSyncedAt`
  shown as the page's freshness stamp.
- The Peringkat Operator menu (`menus/leaderboard.tsx`, with
  `leaderboard-period.tsx`, `leaderboard-podium.tsx`, `leaderboard-table.tsx`)
  reads `lib/queries/leaderboard.ts`: one page of a period's leaderboard (see
  _#230 Leaderboard paging_). Its table helpers
  (`leaderboard-rows.ts`) carry a `bun test`. The podium's metals are the
  `--podium-*` tokens in `globals.css`. A row's points link to
  `/leaderboard/[employeeId]` (`menus/leaderboard-breakdown.tsx`), the
  board's filter in the search params; the page reads
  `leaderboardOperatorQueryOptions`, and its reason, unit and count helpers
  (`leaderboard-breakdown-rows.ts`) carry a `bun test`.

## i18n

`I18nProvider` + `useI18n()` → typed dict `t`. Dictionaries in
`lib/i18n/id.ts` (source of the `Dict` type) and `en.ts`. Default language
Indonesian, persisted in localStorage. `FixedLanguage` pins a subtree to one
language — `app/display/layout.tsx` uses it to keep the walls Indonesian.

Helpers beside the dictionaries, each with a `bun test`:

- `fmt.ts` — fills `{name}` slots in a dictionary sentence.
- `menu-labels.ts` — `menuLabel(t, slug)`, the menu names the sidebar,
  breadcrumb and page titles read. `lib/nav.ts` holds dictionary keys for its
  group and section headings.
- `contract-labels.ts` — the contracts' vocabularies (shift kind, report,
  timeline action, running-text kind, sound offset) in the reader's language.
  The tests pin every Indonesian word to the contracts' own `*_LABELS`.

## Forms

Create and edit forms share the behaviour rules of ADR-0015 through one core,
`lib/form-rules.ts` (pure, with a `bun test`): `apiFieldErrorsFor` maps an API
refusal to a form's fields (a 422's `errors[].field` the form renders, or
`issues[].field` on a route still in the older shape, a 409
code the form names, a route's own 422 code the form names (`refusals`, shown
with the API's words); everything else is a toast message), `firstInvalidFieldIn`
picks the first wrong field in the form's declared order, and `safeReturnPath`
returns only a list's own path with at most a query string.
`lib/use-dirty-guard.ts` is the `beforeunload` guard as a hook. A form supplies
only a declaration (its field order, API field names, 409 codes and, if it has
any, 422 codes) and its own validation; `lib/employees-form-rules.ts` is the
employee form's, `lib/units-form-rules.ts` the unit form's,
`lib/integrations-form-rules.ts` the integration client form's,
`lib/accounts-form-rules.ts` the account form's and `lib/roles-form-rules.ts` the role form's (`role_name_comma` is one of its 422
`refusals`; its 409 `scope_unsatisfiable` is the one coded refusal it maps itself
onto Lingkup, in the API's words, because the core's 409 mapping says only
"taken").

## #162 Display walls: one read, one save

The Display Attendance and Display Fleet wall form (a dialog until #164, now `components/menus/wall-form.tsx`)
reads a wall with its running texts in one request (`deviceQueryOptions` in
`lib/queries/devices.ts`, `GET /v1/devices/:id`, never stale) and opens only
once it has them, instead of opening on the list's row and fetching the texts
after. Saving sends the wall and its `runTexts` in one `POST` or `PATCH`; the
per-wall running-text queries and the `run-texts` calls are gone. The detail
has its own query root (`["device", id]`), marked stale after a save, so the list's
keys never match it.

## #163 Display walls: filters per kind

`wallListStateOf(kind)` (`lib/walls-url-state.ts`) builds the list state from
`deviceFilterSpecOf(kind)`, so Display Attendance's URL state reads Status,
Koneksi and Suara and drops Subjek, Layout and Tampilan kartu, and
`wallsQuery(kind, state)` never sends a field the kind does not offer; the
route's prefetch and the screen therefore meet at one key per kind.
`wallFilterFields(t, kind)` (`lib/walls-filters.ts`) declares the menu from
`DEVICE_FILTER_FIELDS_OF_KIND`: columns first (Status, Koneksi, Subjek,
Layout), then Lainnya (Suara, Tampilan kartu). All are choices with any of /
none of.

## #164 The wall form on its own pages

Adding and editing a wall (`components/menus/wall-form.tsx`) is a page on both
menus: `app/(app)/display-{attendance,fleet}/new` and `[id]/edit`, each with its
own `loading.tsx` (`wall-form-skeleton.tsx`). One component and one module set,
parameterised by kind, as the list is:

- `lib/walls-form-rules.ts` (pure, with a `bun test`) holds the field order
  (`id`, `unitIds`, `fleetIds`, `rotateSeconds`, `name`), the validation, the
  declaration for the shared form rules (`device_exists` on the ID;
  `reserved_id`, `units_required`, `unit_not_in_fleet_setting`,
  `fleet_not_found` as `refusals`), the create and edit bodies, the dirty check
  (`wallFormChanged`, by value: a change reverted is clean) and the add, edit
  and safe-return addresses per kind.
- `lib/wall-form-prefetch.ts` fills the cache under the page's own query keys:
  the wall (`deviceQueryOptions`) on edit, the next ID on add, and on Display
  Fleet the formations and the unit options. The routes call it with the
  server's client; an unknown id (404) or a wall of the other kind is
  `notFound()` in the route, and the component repeats the check for a client
  load. `deviceQueryOptions`, `fleetUnitOptionsQueryOptions` and
  `fleetOptionsQueryOptions` take the client as the list's options do.
- The component is split in two for the same reason as the integration form:
  `WallAdd` and `WallEdit` wait for the suggested ID or the wall, and only then
  mount `WallFields`, which seeds its state once so a background refetch never
  overwrites what is typed. Tambah and Edit on the list go through
  `useNavigation()` and pass their state to `Button`'s `pending`.
- The unit picker takes the `id` the form focuses and the error text it shows
  (the API's own words when it refused).

## #167 Filter grammar: past presets and fields with a default

The shared grammar (`packages/contracts/src/filters.ts`) and the shared pill builder (`lib/filters.ts`) gain what Monitoring FTW needs, with no screen changed (ADR-0013, amendment 2026-12-14).

- A `FilterSpec` field may declare `presets` (a date field's value-less presets; none means the expiry presets), `default` (a parameter value such as `today` or `in.now`, applied when the parameter is absent) and `maxRangeDays`. `parseFilters` returns a field's default when its parameter is absent or malformed, and `{ type: "all" }` for `all` (valid only with a default, never on a field with a maximum range); `serializeFilters` leaves a default out.
- `pillItems(fields, filters)` is the one place a filter becomes a pill (all seven migrated screens use it). A `FilterFieldDef` with a `default` is always listed, never offered by the menu, and its pill is `resettable`: the screen's remove handler deletes the parameter, which returns the default. `dateRangeError` makes the date editor refuse a range over `date.maxRangeDays` with the field's message, and `datePresetOptions` / `dateOperatorsAllow` limit the calendar and the operator list to the declared presets.

## #169 Monitoring FTW: server paging and URL state

`/fit-to-work` is an async server component: it parses the URL through
`ftwListState` (`lib/ftw-url-state.ts`, the shared `createListState` over
`FTW_FILTER_SPEC`) and prefetches the first page with `prefetchFtw`
(`lib/ftw-prefetch.ts`) through the shared `prefetchList`. The screen reads the
same parser and `ftwQuery`, so the two build one query key
(`ftwQueryOptions` in `lib/queries/readiness.ts`).

- Tanggal and Shift are fields with a default, so a bare URL parses to
  `date=today` and `shift=in.now`; they stay relative in the query and the API
  resolves them against the site's clock. `shift=all` is written when both
  halves are chosen (`shiftRaw`). `lib/ftw-filters.ts` declares the two
  `FilterFieldDef`s, wires the date editor's `rangeTooLong` message and builds
  a second set with a `now` option so the Shift pill reads "Shift N · sekarang"
  while the editor never offers it.
- State is written with `history.replaceState` (no server round trip); the
  previous page stays on screen while the next loads; the next page is
  prefetched. No refetch interval.
- Export is `GET /v1/fit-to-work/export` with `list.toExportQuery(state)`; the
  file name comes from the response (`fetchFile`), and the API exposes
  `content-disposition` over CORS for it.
- `/fit-to-work/history` is a redirect (`lib/ftw-history-redirect.ts`); the
  history component and its breadcrumb are gone.
- The category grouping is `ftwCategoryOf` from `@universe/contracts`.

## #171 Monitoring FTW: column sort

`createListState` takes an optional `sorts` spec (`FTW_SORT_SPEC`: `sleep`,
`date`, `sentAt`, each with its first-click direction). A list with `sorts`
carries `sort` in its state (`null` is the default order), parses and writes
`sort=<column>.<asc|desc>` through `parseSort`/`serializeSort`
(`@universe/contracts`) and gets `withSort`, which cycles first direction,
reverse, default through `nextSort` and returns to page 1. `toFilters` (so the
query key and the export) carries it; Hapus semua and the empty state's reset
keep it. A list without `sorts` has no `sort` key at all. The screen's
`SortHead` writes `aria-sort` and the arrow.

## Related docs

- `schema.md` — the data shapes web consumes and where they come from
- `rules.md` — mandatory conventions (read before writing components)
- `design.md` — the design system itself

## #170 Monitoring FTW: the remaining filters

`ftwFilterFields` (`lib/ftw-filters.ts`) now declares all nine fields in
`FTW_FILTER_SPEC`'s order; `FtwQuery` carries each by its parameter name, so
`ftwQuery` and `toExportQuery` pass them through with no further work.
Departemen, Jabatan and Mess take their options from the catalogues'
selection lists (`masterOptionsQueryOptions` for `departemen`, `jabatan`,
`mess`): the route prefetches them (`FTW_CATALOGUES` in `lib/ftw-prefetch.ts`)
and the screen reads the same keys. Only Mess and Roster offer empty and not
empty, read from the spec's `nullable`.

## #175 Roster Data list

`/roster-data` is an async server component: it parses the URL with
`rosterDataListState` (`lib/roster-data-url-state.ts`, the shared list state
over `ROSTER_FILTER_SPEC`, no search, no sort) and `prefetchRosterData`
(`lib/roster-data-prefetch.ts`) prefetches the page, the periods read and the
Departemen selection list. `rosterDataQuery` builds the query on both sides, so
the keys meet. `rosterDataFilterFields` (`lib/roster-data-filters.ts`) declares
the pills; Status has a default and is always shown, Departemen is hidden for a
department-scoped caller. `rosterDetailHref` carries the list's URL to the
grid as `returnTo`.

## #176 Roster Detail grid

`/roster-data/detail` is an async server component. `parseRosterDetail`
(`lib/roster-detail-url-state.ts`) reads the whole URL: `p` (the document),
`returnTo` (through the shared safe-return, bound to `/roster-data`) and the
grid's own state from `rosterDetailList`, the shared list state over
`ROSTER_DETAIL_FILTER_SPEC` (search `q`, no sort, sizes 5/10/25, default 10).
`prefetchRosterDetail` (`lib/roster-detail-prefetch.ts`) fetches the document,
then the requested grid page and the Jabatan selection list; `rosterDetailQuery`
builds the grid's query on both sides so the keys meet (`rosterDetailKeys` is
what the tests compare). The page passes the site's today (`siteToday`, server
render) to the screen: the calendar opens on it when it falls inside the
document's month, else on the month's first day, and never on the browser's
clock. The screen writes its state back with `history.replaceState`; `p` and
`returnTo` stay in the URL. Kembali follows `returnTo`. An old `?p=` link
opens the grid; the retired `from`/`to` are ignored.

## #177 Koreksi Roster list

`/roster-correction` follows the same shape: `rosterCorrectionListState`
(`lib/roster-correction-url-state.ts`, search, filters, sort, page, size) over
`ROSTER_CORRECTION_FILTER_SPEC` and `ROSTER_CORRECTION_SORT_SPEC`;
`prefetchRosterCorrections` (`lib/roster-correction-prefetch.ts`) prefetches the
page, the Departemen selection list and the creators read
(`rosterCorrectionCreatorsQueryOptions`), under the keys the screen reads.
Status has a default (`in.active`), is always shown and resets to it;
`status=all` is the explicit Semua. `rosterCorrectionNewHref` carries the
list's URL to Tambah koreksi as `returnTo`.

## #178 Koreksi Roster baru form

`/roster-correction/new` reads `returnTo` and decides the default date
(`siteToday`) in the server render. The pure rules are in
`lib/roster-correction-form-rules.ts` on top of the shared form rules: the safe
return, `validateEntry` and `firstInvalidEntryField` (field marks and focus,
no toast), `isBatchDirty` (the `beforeunload` guard, removed before the
post-save navigation) and `issuesByEntry` (a refused entry in a saved batch is
marked on its row).

## #179 Roster Detail filters

`rosterDetailFilterFields` (`lib/roster-detail-filters.ts`) declares Tanggal,
Jabatan, Kode roster and Dikoreksi in `ROSTER_DETAIL_FILTER_SPEC`'s order.
Tanggal's calendar is bounded to the document's month; Jabatan chooses among
the document's department's positions out of the Jabatan selection list
(`roster-data` view reads it). Dikoreksi is offered on the active document
only, and `forDocument(state, active)` drops a hand-edited `corrected` from the
state an archived document is read with, so its query key is the bare grid's
and no pill shows (the prefetch waits for the document to know which).

## #180 Koreksi Roster filters

`rosterCorrectionFilterFields` (`lib/roster-correction-filters.ts`) declares
Tanggal (with Hari ini), Departemen (hidden for a department-scoped caller),
Status, Kode baru, Kode lama (also empty / not empty) and Dibuat oleh, whose
choices come from the creators read. `statusFilterRaw` writes both statuses as
`all`. The four screens share `calendarLabels(t)` (`lib/filters.ts`) for the
calendar's copy.

## #181 Koreksi Roster column sort

Tanggal and Dibuat are `SortHead` buttons (`components/ui/sort-head.tsx`, shared
with Monitoring FTW) writing `sort=<column>.<direction>` through the shared list
state; a third click returns to the default order, which is not written. The
sort change returns to page 1.

## #184 Attendance: server paging and URL state

`/attendance` is an async server component like `/fit-to-work`: it parses the
URL through `attendanceListState` (`lib/attendance-url-state.ts`, the shared
list state over `ATTENDANCE_FILTER_SPEC` and `ATTENDANCE_SORT_SPEC`) and
`prefetchAttendance` (`lib/attendance-prefetch.ts`) fills the page and the
filters' choices (the Departemen, Jabatan and Perusahaan selection lists and
the fingerprint machines'). The screen and the prefetch build the query key from
`attendanceQuery(state)`, and `attendance-prefetch.test.ts` holds the two
together. Tanggal and Roster are relative in the URL and in the key; the API
resolves them.

`attendanceFilterFields` (`lib/attendance-filters.ts`) declares Tanggal, Roster,
Status, Departemen (hidden for a department-scoped caller, whose pill is also
dropped from a hand-edited URL), Jabatan, Perusahaan and Mesin. The
pill names Roster's default as the shift the API reported (`deskShift` in the
list answer: the site's clock, not the browser's; "Sekarang" alone until the
first answer; the editor never offers it), the empty state's title is
`rosterShownCode(filter, deskShift)` (the shifts the filter leaves, by its
operator), both through `resolveRosterNarrowing` in `packages/contracts`, which
the API narrows by, and
`rosterRaw` writes both shifts as `all` and drops the default's own `now` when a
shift is chosen beside it (`in.now,N` is never written; `shiftRaw` for Monitoring
FTW got the same fix). `attendanceStatusLabels` gives the five status words for
the badge and the filter. Tanggal and Jam masuk are `SortHead` buttons. The empty
state offers `roster=all` from `totalAllShifts`. Export goes through
`fetchFile` with `list.toExportQuery(state)`.

## #187 Attendance register pills

The four register pills are `attendanceFilterFields`' choice fields fed by
`choices` (`AttendanceFilterChoices`): the three catalogues' selection lists and
the fingerprint machines', read with the `attendance` grant and prefetched by
`prefetchAttendance`. A pill exists before its choices load (empty options), so
a link that names one reads the same before and after. Only Departemen is
`hidden` for a caller whose scope is not `all`; Jabatan, Perusahaan and Mesin are
offered to everyone. `attendance-filters.test.ts` holds the operators, the
options, the scope rule and the pill text.

## #185 Tiket list state

`/tiket` is an async server component like `/fit-to-work`: it parses the URL
through `ticketListState` (`lib/ticket-url-state.ts`, the shared list state over
`TICKET_FILTER_SPEC` and `TICKET_SORT_SPEC`), prefetches the page, the printers
and the Departemen selection list through `prefetchTickets`
(`lib/ticket-prefetch.ts`) and hydrates `TicketsMenu`. The prefetch and the
screen build the same key from `ticketQuery(state)` and `ticketsQueryOptions`
(`lib/queries/tickets.ts`, root key `["tickets"]`, which a reprint invalidates);
Tanggal stays relative in it, and the API resolves it on the site's clock.
`ticketFilterFields` (`lib/ticket-filters.ts`) lists Tanggal, Departemen, Tipe,
Shift, Status and Printer; Departemen is `hidden` for a department-scoped
caller (`useRole().scope`), and the menu also drops a hand-edited `department`
from the pills it shows, since the API narrows to the caller's department
regardless. Jam absen is a `SortHead`. The reprint dialog's printer select
reads the active printers (`ticketPrintersQueryOptions`); the Printer pill reads
every printer, switched off or not (`ticketPrinterOptionsQueryOptions`,
`GET /v1/tickets/printers/options`), since a slip may sit on one. Neither list
polls: `ticketsQueryOptions` has no refetch interval, as Monitoring FTW's has
none (spec #183).

## #188 Attendance column sort

Tanggal and Jam masuk are `SortHead` buttons over `ATTENDANCE_SORT_SPEC`, read
by `attendanceListState` (`lib/attendance-url-state.ts`) through the shared list
state: three clicks (latest first, reverse, default), the default never written,
a sort change returns to page 1, and `toExportQuery` carries the sort so the
export follows it. No new code: the state and the headers arrived with #184.

## #189 Tiket pills and the Jam sort

Nothing new in the architecture: the four pills and the sort are the ones
`ticketFilterFields` and `ticketListState` already declare (see `## #185`).
What this ticket pins down, in `lib/ticket-*.test.ts` and in the browser:

- The Departemen and Printer choices are two reads the menu makes beside the
  page (`masterOptionsQueryOptions("departemen")` and
  `ticketPrintersQueryOptions()`); both are prefetched by `prefetchTickets`, so
  the pills open with their options already in the cache, and both are open to
  `tiket` view alone.
- Departemen is `hidden` for a department-scoped caller, and the menu filters a
  hand-edited `department` out of the pills it renders.
- Only Tipe offers "kosong" / "tidak kosong": the choice builder reads
  `nullable` from `TICKET_FILTER_SPEC`.
- Jam is the only `SortHead`; its three clicks are `at.desc`, `at.asc`, then no
  `sort` parameter.

## #192 Status Unit list

`app/(app)/unit-status/page.tsx` is an async server component: it parses the
URL with `unitStatusListState` (`lib/unit-status-url-state.ts`), prefetches
that page through `prefetchUnitStatus` (`lib/unit-status-prefetch.ts`) and
hydrates `UnitStatusMenu`. Both sides build the key with `unitStatusQuery` and
`unitStatusListQueryOptions` (`lib/queries/unit-status.ts`). Every unit status
read sits under the root key `["unit-status"]`, so one invalidation after a
status change refreshes the list, its counts and a unit's history.
`unitStatusFilterFields` (`lib/unit-status-filters.ts`) declares the pills from
`UNIT_STATUS_FILTER_SPEC`; Status's choices are the contracts'
`UNIT_STATUSES`. "Data per" is the list's `readAt` through `siteClock`.

## #193 Status Unit pills and sort

Jenis Unit and Kelas Unit choose from `masterOptionsQueryOptions("jenis-unit")`
and `("kelas-unit")`, which `prefetchUnitStatus` reads beside the page
(`UNIT_STATUS_CATALOGUES`) and the API serves under `unit-status` view. Peran's
choices are the contracts' `UNIT_ROLES`, shown under Lainnya. Update terakhir
is the one `SortHead`: `unitStatusListState` carries `sort` through
`UNIT_STATUS_SORT_SPEC`.

## #196 Fleet selection list

`fleetOptionsQueryOptions` (`lib/queries/fleets.ts`) is what every picker of
formations reads: the Display wall list, the wall form with its prefetch, and
the Fleet Setting form's "already held by another formation" check. A picker
never reads the fleet list's rows, which belong to the screen showing them. Its
key sits under `fleetsKey`, so the invalidation after a fleet write or an import
refreshes it with the list.

## #194 Status Unit history drawer

`unit` is part of `unitStatusListState` but not a filter: `parse`, `serialize`
and `resetView` carry it beside the shared list state, `withUnit` opens and
closes the drawer, and `unitStatusQuery` leaves it out of the list's query. A
value that cannot be a path segment naming a unit (`.`, `..`, `list`) is
dropped.

The drawer reads its header from `unitStatusUnitQueryOptions` (one unit, in
the list's row shape) and its history from `unitStatusHistoryQueryOptions`,
both keyed under `["unit-status"]`; the list's row stands in for the header
until the read answers. `prefetchUnitStatus` fills both when the URL names a
unit, with `retry: false`, and a 404 in the browser removes `unit` from the
URL.

`Drawer` takes `modal={false}` here: no scrim, so the page beside it stays
usable and only the close button and Escape close it. A popover or dialog open
over it gets Escape first. Next hydrates on `document`, where React's own
handlers, `Dialog` and `DropMenuWrap` all listen, so `stopPropagation` cannot
order them: they claim the key with `preventDefault`, and `Drawer` listens on
`window`, which hears it after all of them.

## #195 Status Unit Ubah Status dialog

`UnitStatusDialog` (`components/menus/unit-status-dialog.tsx`) is open while it
is given a unit, and its form is mounted only then, so every opening starts
clean. Its decisions are in `lib/unit-status-form-rules.ts`, on the shared form
rules (ADR-0015): `status` then `reason`, both checked before a request against
the status the screen holds, and the API's `status_unchanged` mapped to
`status`. That refusal also invalidates `["unit-status"]`, as the screen's
status was stale. A refusal that arrives after the dialog was closed is a
toast.

## #197 Setting Fleet list

`menus/fleet-setting.tsx` is a server-paged list like the others: URL state
`lib/fleets-url-state.ts` (the shared list state with `FLEET_FILTER_SPEC`;
`fleetsNarrowed` says whether the fixed entries show), filter fields
`lib/fleets-filters.ts`, the paged read `fleetsQueryOptions(query)` (key
`["fleets", "list", query]`, under `fleetsKey`), and
`app/(app)/fleet-setting/page.tsx`, an async server component that prefetches
through `lib/fleets-prefetch.ts` the page and what its first paint reads beside
it (no-fleet, spare ride, unit options, the selection list). The bulk selection
is a set of ids, named for the confirmation from the selection list, since a
ticked formation need not be on the page shown.

## #198 Setting Fleet Angkutan pill

`fleetFilterFields(t, units)` (`lib/fleets-filters.ts`) takes the unit options
the screen already reads and lists the vehicles among them as Angkutan's
choices; the route prefetches those options, so a linked filter's pill names its
vehicles on the first paint.

## #201 Tambah ke Support dialog

`lib/support-form-rules.ts` (pure, on the shared form rules) is the dialog's
rules: what is missing, the rows sent, where an API refusal lands and the first
wrong field. Its fields are per row (`area:<unit id>`, `ride:<unit id>`, plus
`units` for the picker), and the API names a row by index
(`units/1/workArea`), so the declaration is built from the rows that were sent,
in on-screen order.

## #199 Fleet form pages

`app/(app)/fleet-setting/new` and `[id]/edit` are async server components that
prefetch through `lib/fleets-form-prefetch.ts` (the unit options, the fleet
selection list and, on edit, `fleetQueryOptions(id)`), each with a
`loading.tsx` showing `FleetFormSkeleton`. `menus/fleet-form.tsx` is the form;
its decisions are `lib/fleets-form-rules.ts` on the shared form rules: the field
order (`fleetFieldOrder`, with one `ride:<unit id>` per unit), the required
checks and member bounds, what the pickers leave out (`unitsHeldElsewhere`),
the request body, and the safe return address with the add, edit and import
hrefs that carry it. The form holds unit ids, not codes.

The list removes a formation's cached one-row read before opening its edit
page: a copy from an earlier visit would otherwise seed the form before the
hydration boundary replaces it, and a save would write old values back.

## #200 Fleet composition refusals

`lib/fleets-form-rules.ts` maps the API's composition codes: the leader's to
`leader`, the members' to `units`, and `ride_not_vehicle` to `ride:<unit id>`
from the body's `unitId` (one field per unit, which the shared code-to-field
table cannot name). The `*_not_found` codes are left unmapped, so they are a
toast. Each ride row is a `Field` of its own, which draws that unit's error.

## #215 Filter grammar: a required, single-value field

The shared grammar and pill builder gain what the report's Tanggal and Shift need, with no screen changed (ADR-0013, amendment 2026-12-16).

- A `FilterSpec` field may declare `required` (with a `default`: `all` is malformed) and `single` (a choice is `in` with one value; a date is `on` or a declared preset). Malformed reads as the default.
- A `FilterFieldDef` mirrors both. A `required` field with no applied filter reads as its default, not "Semua". A `single` choice edits as radios (`CheckboxList`'s `single`, with `Radio` from `components/ui/checkbox.tsx`) and its pill names no operator; a `single` date uses `Calendar`'s `single`, where each click picks one day. The editor shows no operator select.
- A screen's `onApply` hands the spec's field to `parseFilter`, so the editor's draft is held to the same rule as the URL, and a past preset is accepted.

## #216 Report pages

`/report` redirects to the first report (there is no card grid: removed on
review, see `docs/prd.md` #216). `app/(app)/report/[kind]/page.tsx` is an async server component: an
unknown kind is `notFound()`; otherwise it parses the URL with
`reportListState(kind)` (`lib/report-url-state.ts`), prefetches that page
through `prefetchReport` (`lib/report-prefetch.ts`) and hydrates
`ReportSheetMenu` (`components/menus/report-sheet.tsx`), which checks the
`report` grant itself. `loading.tsx` beside it is what picking another report shows.

- **One state per kind.** `reportListState(kind)` is the shared list state over
  `reportFilterSpec(kind)` (contracts, `report-filters.ts`). A field a kind does
  not have is neither parsed nor written, which is how Induction Operators
  never carries a date or shift.
- **Ganti laporan** (`ReportSwitch` in `report-sheet.tsx`) is a `DropMenu` of
  `DropMenuLink`s beside the title, through `PageTitle`'s `titleAction`; the
  topbar names the report after _Laporan_. Each link is built by
  `reportHref(to, state)`: it serialises
  the current filters by the target's fields, keeps the page size and drops the
  page, so a filter added to a kind's spec is carried to the kinds that have it.
- **Pills.** `reportFilterFields` (`lib/report-filters.ts`) declares Tanggal and
  Shift as `required` and `single`. As in Attendance, `withNow` adds the option
  that names Shift's default for the pill only, from the shift the API echoed;
  `date`, also pill only, makes Tanggal's presets name the day it echoed.
- **A locked field** (`FilterFieldDef.locked`) draws a read-only pill with a
  lock: no editor, no ×. The pill builder also leaves out _Tambah filter_ when
  no field can be added, and _Hapus semua_ when every pill is locked.

## #217 Report search

- **`q` is the shared list state's search**, so the prefetch, the list's query
  key and the export take it with no work of their own. The box follows
  Attendance's: it keeps what is typed and only the debounced value reaches the
  URL.
- **The report links** need to know the report being left: `reportHref(to, state, from)`
  carries `q` only when both reports search the same thing (people, or unit
  codes on Equipment No Operator).
- **`isNarrowed(kind, state, scoped)`** (`lib/report-url-state.ts`) picks
  between the "no match" state and the report's own empty message: the search,
  or any filter the spec does not mark `required` (so not Tanggal or Shift).
  Which reports list people is `REPORT_LISTS_PEOPLE` (contracts).
- While a new view loads over one that had no rows, the screen shows the
  skeleton: the old empty state would read as the new view's.

## #218 Report Departemen

Departemen is a `choice` field of `reportFilterSpec` for every kind, so the URL
state, the report links, the list query and the export carry it with no code of their
own.

- `reportFilterFields` takes `scoped` and `departments`. It marks the field
  `hidden` for a scoped caller, and files it under _Lainnya_ on a report with
  no department column (ADR-0013).
- A hidden field still gets no pill: `ReportSheet` leaves it out of the fields
  `pillItems` reads. The URL's value is still sent, which is how a link naming
  another department shows the API's "Akses ditolak" instead of being
  quietly dropped.
- The choices are `reportDepartmentsQueryOptions`, prefetched by
  `prefetchReport` with the server's client.

## #219 Report Posisi

- `reportFilterSpec` gives `position` to every kind but
  `equipment-no-operator`; report links, URL state and the query key follow from that.
- `reportFilterFields` takes the pill's choices from the list answer:
  `positions` (what the sheet holds) and `chosenPositions` (the URL's ids, as
  names). A chosen one the sheet does not hold is added to the options, so its
  pill does not read as an id and it can be unticked. The field's `unnamed`
  counts the ids no answer has named yet ("2 dipilih").

## #229 Leaderboard ranking

- Sleep on the leaderboard reads as hours and minutes: `sleepDuration` for one
  reading, `sleepFigure` for a row's average, which marks somebody who owes no
  FTW (`leaderboard-rows.ts`, both tested). The hour and minute letters are
  the dictionary's (`lbSleepDuration`).
- `leaderboard-sleep.tsx` (`SleepAverage`) draws that figure for the table and
  the podium, with the _Tidak wajib FTW_ tooltip on an exempt row.

## #230 Leaderboard paging

- `lib/leaderboard-url-state.ts`: the shared list state (search, filters,
  page, page size) plus `from`, `to` and `unitType`. It holds the
  transitions, the list query, the server's redirect
  (`leaderboardRedirect`) and the addresses to Rincian Poin and back. The
  period is always written.
- `lib/leaderboard-period.ts`: the period arithmetic, what reads as a period
  (`readPeriod`), and `pickerView`, which keeps the picker's choice of kind and
  a refused range over the address they were made on.
- `app/(app)/leaderboard/page.tsx` redirects, then prefetches through
  `lib/leaderboard-prefetch.ts`. All of the above carry a `bun test`.
- `menus/leaderboard.tsx` holds no leaderboard state of its own beyond the
  picker's and the search box's text. The podium and the tab of a type with no
  points come from the answer (`podium`, `unitType`).
- `app/(app)/leaderboard/loading.tsx` is the leaderboard's skeleton. Rincian
  Poin has its own under `[employeeId]/`, which would otherwise take the
  leaderboard's. Rincian Poin draws every line, with no pager.

## #231 Leaderboard departments

- `department` is the leaderboard state's one filter, declared as
  `LEADERBOARD_FILTER_SPEC` in contracts and read by the browser, the
  prefetch and the API. `leaderboardChoice` is what chooses a leaderboard
  under the API's names, which Rincian Poin asks with.
- `lib/leaderboard-filters.ts` gives the pill builder its field, hidden for a
  scoped caller (tested).
- `menus/leaderboard.tsx` lays `FilterBar` on the page header's row, beside
  the period, through its `className`. Its `addAlign` opens the menu and a new
  filter's editor leftwards while the button closes the row.
  `clearNarrowing` is the _Hapus semua_ of both empty states.
