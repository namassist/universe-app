# List screens are paginated by the server and keep their state in the URL

Every list screen, however small, is paged by the server (owner, 2026-12-10: one pattern across the app, so filters behave the same everywhere; ADR-0013) and keeps its search, filters, page and page size in the URL. The employee register (`/employees`) is the pilot; the other lists migrate one at a time. The register used to return all of its ~2,759 rows (256 kB) on every open, sliced the page in the browser, rendered a skeleton behind a hydrate-then-fetch waterfall, and lost its place on Back or refresh.

- **Contract.** A list endpoint takes `page` and `pageSize` and answers `{ rows, total, page, pageSize }`, the dialect the roster grid already uses. There is no unbounded mode: omitting the parameters gives the first default page, never everything. A page past the end answers `rows: []` with the true `total`; the client clamps, the API does not redirect. The caller's scope is a where clause on both the page and the count.
- **URL state.** The URL is the single source of truth, under the API's own parameter names. Values at their defaults are not written, so the default view is a bare path. A pure module parses (malformed values fall back to the default, never an error), serializes and defines the transitions (a search or filter change returns to page 1; a page past the last clamps). Changes are written with the native `history.replaceState`, which Next syncs into `useSearchParams` with no server round trip; `router.replace` would re-run the server prefetch on every change. `replace` rather than `push`, so Back leaves the screen and returning lands on the URL that holds the view.
- **Server prefetch.** The route is an async server component that parses the same parameters and prefetches the requested page (and what the first paint needs beside it) through the session-forwarding server client, into a hydration boundary. A failed prefetch is not rethrown; the client query runs instead. Server and client must build the query key from the same parsed state, or the prefetch is silently unused. The global 30 s `staleTime` stays so a client refetch does not undo the prefetch it hydrated from.
- **Migration.** `/employees` is the pilot. Roster detail keeps its component-state paging for now and is the documented, temporary exception. Each further list migrates in its own change, and adopts the filter pattern of ADR-0013 as it does.
- **Integration API unchanged.** `/v1/integrations/employees` keeps its `page`/`limit`/`data` dialect: it is a public contract consumed by other services, and the two dialects serve different audiences.
- **Selection lists are not list screens (owner, 2026-12-11).** A picker needs every choice it may offer, so a catalogue's choices come from their own read, `GET /v1/master/:kind/options`: active entries only, slim (`id`, `name`, the parent's id where the catalogue has one, and for `simper` also its `description`, which the employee form's picker shows as `NAME — description`), unbounded, under the same permission as the catalogue's list. The list endpoint `GET /v1/master/:kind` is then paged like any other, with no unbounded mode left behind a query flag. Keeping `?active=true` as an unbounded mode of the paged endpoint was rejected: it is exactly the escape hatch this decision rules out.

## Amendment 2026-12-14: column sort

Monitoring FTW (spec #166, ticket #171) is the first list whose columns sort. With server paging a browser-side sort would order one page, so the sort is the server's.

- **One parameter.** `sort=<column>.<asc|desc>`, on the list and on its export. The browser and the API read it through the same grammar (`parseSort` in `packages/contracts`); a list declares its sortable columns and each one's first-click direction. A malformed or unknown value is no sort, never an error.
- **The default order is not written.** A list's own order (for Monitoring FTW the verdict's colour) applies when there is no `sort`, and a sort replaces it.
- **Clicks.** The first click on a column writes its declared direction, the second reverses it, the third removes `sort` and returns to the default order. A click on another column starts that column at its own first direction. Any sort change returns to page 1.
- **Ties and gaps.** A sort is applied to the whole result in SQL, and ties break on a stable key (for Monitoring FTW: name, NIK, date) so equal rows never swap places between refreshes. Rows with nothing to compare sit at the end whichever way the column points.
- **The export follows the sort**, as it follows search and filters.
- **Headers** show the active direction through `aria-sort`.

## Amendment 2026-12-14: Roster Detail is no longer an exception

Spec #174 (ticket #176) migrates Roster Detail's grid. The exception named under **Migration** is closed: the grid keeps its search, Tanggal, page and page size in the URL beside `p` through the shared list-state module, prefetches the document and the requested grid page on the server, and uses the standard page sizes (5/10/25, default 10) in place of 10/25/50 (default 25). The people page and its total are the database's (`LIMIT`/`OFFSET` and a count). The response keeps its extra members (`days`, `summary`) beside `{ rows, total, page, pageSize }`.

## Amendment 2026-12-15: the phone's unit status reads are not list screens

Status Unit (spec #191, ticket #192) migrates the web's list, and the Pengawas Lapangan app keeps what it reads today.

- `GET /v1/unit-status/` (every active unit, unpaged) and `GET /v1/unit-status/:code/history` are not list screens. They are a separate audience with a published contract, as the Integration API is, and they stay exactly as they were.
- The web's list is its own route, `GET /v1/unit-status/list`, paged like every other. It is not an unbounded mode behind a flag on one route: the phone's read takes no paging parameter and the web's read has no way to ask for everything.

## Amendment 2026-12-16: the phone's report read is not a list screen

Laporan (spec #214, ticket #216) migrates the web's screen, and the Pengawas Lapangan app keeps what it reads today, for the same reason as the unit status reads above.

- `GET /v1/reports/:kind` (one whole report, unpaged, with its name-based `?position=` and its 422 `today_only`) is not a list screen. It is a separate audience with a published contract and it stays exactly as it was.
- The web's list is its own route, `GET /v1/reports/:kind/list`, paged like every other. It is not an unbounded mode behind a flag: the phone's read takes no paging parameter and the web's read has no way to ask for the whole report. The workbook (`/:kind/export`) is web-only and takes the list's query without its paging.
- One resolver decides scope, day, shift and rows for all three, so the phone, the screen and the workbook cannot name a different outcome for one operator.
- The rows are built in memory, as before, and the page is cut from them; `total` counts them all.

## Amendment 2026-12-17: a leaderboard is a list whose order is its subject

Peringkat Operator (spec #228, ticket #230) follows this ADR where it is a list: server paging, `{ rows, total, page, pageSize }`, no unbounded mode, URL state through the shared module, a server prefetch and `history.replaceState`. It departs where it is a ranking.

- **Rank before search and page.** The rank is counted over the whole leaderboard before the search narrows it and before the page is cut. Neither changes a rank.
- **The podium is the leaderboard's, not the page's.** It is its own member of the response, the first three ranked rows, unaffected by the search and the page.
- **No column sort.** The order is the ranking.
- **The period is always written** as `from`/`to`, an exception to "values at their defaults are not written": a leaderboard is a statement about one period, and a link must not drift to another month. The server redirects a bare or unreadable address to this month.
- **The period and the unit type are not filter pills.** They choose which leaderboard is read, and neither can be removed.
- **Rincian Poin is not a list screen.** It is one operator's period, one line per shift, read whole, because the running total and the streak after each line do not survive a page break. The period bounds its length, not the number of operators.
- **The route is changed in place.** No phone or integration reads it, so there is no second read to keep, unlike Status Unit and Laporan.
- The rows are built in memory and the page is cut from them, as Laporan's are.

## Amendment 2026-12-18: the reference's list shape wins

Spec #248 adopts the reference's list shape (its paging members and envelope) in place of `{ rows, total, page, pageSize }`, and its `filter[key]=value` parameters in place of the paging names and per-field parameters set here. The text above stays as the record of the pilot; from now on the reference wins, and the code follows in the refactor (#247), with `apps/web`, in one release. `/v1/mobile/*` and the phone's unpaged reads keep their contracts (ADR-0016).

## Amendment 2026-12-18: what the reference's shape keeps from this record (#262)

The grill of #262 settled how the reference's list contract reads the points above. It holds from the first route that adopts it (#264) and through the refactor (#247).

- **Paging.** A request takes `page` and `perPage` and the answer's `meta` is `{ page, limit, totalCount }`. No unbounded mode, a page past the end answers empty `data` with the true `totalCount`, and the scope narrows the page and the count alike, as above. `perPage` is bounded at 100; the screens keep offering 5, 10 and 25.
- **Search** is `search`, in place of `q`.
- **Sort** is `sort` plus `sortDirection` in place of `sort=<column>.<dir>`. The clicks, `aria-sort`, the export following the sort and the stable tie-break all stand.
- **The default order stays the list's own.** A request with no `sort` reads in the order its list declares (the register's "active first, most recently edited", Monitoring FTW's verdict colour, a leaderboard's rank), not one order shared by every list. A list declares its default as one of its own sort keys, and a key may be an expression or a compound of several, so such an order is expressible.
- **The API refuses what the URL drops.** The browser still reads a malformed value in the URL as its default, so an old link never shows an error. The API no longer does: an unknown sort or direction is a 422 and an unknown filter key or an unreadable filter value a 400, because the browser never sends one and a client that does should be told.
