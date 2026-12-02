# Table filter inventory

Every table in `apps/web` and the filters on it. This is the input for the
Table Toolbar revamp (text, date range and multi-select filters shown as chips,
synced to the URL). Taken from the code on 2026-12-01 (`development` @ `3bb0a7b`).

> **Since 2026-12-02 the native `Select` is gone.** Every row below that says
> `Select` now renders `AsyncSelect` (see `docs/design.md`, "Picking one value").
> The rest of this inventory is the snapshot as taken.

Each filter row records:

- **Control**: what renders today. `SearchInput`, `Select` (native),
  `AsyncSelect` (searchable popover), `CheckFilter` (checkbox list),
  `Segmented`, `Input type=date|month`.
- **Options**: where the choices come from.
  - _static_: hard-coded in the component.
  - _master_: `masterQueryOptions(kind, true)`, the active catalogue rows.
  - _rows_: distinct values of the loaded rows.
  - _api_: a list the endpoint returns beside the rows.
- **Runs on**:
  - _server_: sent as a query param, so the API filters.
  - _client_: applied to rows already loaded.
- **Toolbar type**: the type proposed for the new toolbar.
  - `text`, `date-range`, `multi`: the three types in the reference.
  - `date-range` has a `mode` (`range`, `day`, `month`) for the date needs that are not a plain range (see §4.1).

---

## 1. Summary

Counted per component. Master is one component serving 10 routes, and Display serves 2.

| Group                                                                                           | Tables | Filters | Notes                                                                               |
| ----------------------------------------------------------------------------------------------- | -----: | ------: | ----------------------------------------------------------------------------------- |
| Operational lists (Attendance, FTW ×2, Roster ×2, Tickets, Monitoring tap, Report, Leaderboard) |      9 |      38 | Date-driven, mostly server-side, the main target                                    |
| Fleet allocation (Crew, Actual, Audit)                                                          |      3 |      16 | Densest toolbars, already use `CheckFilter` (multi)                                 |
| Registers / settings (Employees, Units, Master, devices, content, Fleet setting, Unit status)   |     11 |      26 | Mostly `text` + active/inactive status, client-side                                 |
| User management                                                                                 |      2 |       4 |                                                                                     |
| Import previews (4 components, 15 routes)                                                       |      8 |      13 | Segmented "kind" + search; transient data                                           |
| Tables inside dialogs                                                                           |      6 |       — | Pickers, not lists — out of scope                                                   |
| Tables with **no** filter                                                                       |      9 |       0 | Bus, Ops ×4, Leaderboard breakdown, RBAC matrix, Dashboard, Roster correction entry |

Number of list tables (outside imports and dialogs) that use each filter type:

| Filter type                                                   | Tables | Where                                                                                                                        |
| ------------------------------------------------------------- | -----: | ---------------------------------------------------------------------------------------------------------------------------- |
| Free-text search (`text`)                                     |     23 | Every list with filters except Report and Actual history                                                                     |
| Active / inactive status (`multi`, 2 options)                 |      9 | Units, Master (10 routes), Printers, Running text, Sound, Timeline, Fingerprint, Display (2 routes), Users: 19 routes in all |
| Department (`multi`)                                          |      9 | Attendance, FTW, Employees, Units, Roster data, Tickets, Report, Leaderboard, Crew (plus the Actual detail cards)            |
| Shift (`multi`, 2 options)                                    |      7 | Attendance (D/N), FTW (upload half), FTW history, Tickets, Crew, Actual history, Report (required)                           |
| Date range (`date-range`)                                     |      5 | Attendance, FTW, FTW history, Roster corrections, Actual history                                                             |
| Single day (`date-range`, mode `day`)                         |      3 | Tickets, Monitoring tap, Report                                                                                              |
| Month (`date-range`, mode `month`)                            |      1 | Roster data                                                                                                                  |
| Period (week / month / custom range)                          |      1 | Leaderboard                                                                                                                  |
| Company (`multi`, only when more than one company is on site) |      2 | Attendance, FTW                                                                                                              |
| Already multi-select today (`CheckFilter`)                    |      2 | Crew (simper code), Audit (FTW, check-in, simper code, result)                                                               |

---

## 2. Tables with filters

### 2.1 Attendance — `/attendance`

`components/menus/attendance.tsx` · panel title "Log absensi"

**Moved to the Table Toolbar (2026-12-02).** Fields: search (name and NIK,
each on its own), date (`required`, today, `maxSpanDays` 62, `max` today),
department (`multi`, the catalogue's names and the rows', `nullable`), roster
(`multi` D/N, `nullable`, opening on `shiftNow` through `initial`), status
(`multi`, derived: no tap, mismatch, late, on time) and company (`multi`,
`hidden` below two options). Still only the dates go to the server; the rest
filters on the client (`readiness-filters.ts`), in the URL. Export sits in
the toolbar's right zone and posts the filters as a JSON body
(`POST /v1/attendance/export`). The table below is the state before the
move.

**Columns:** Karyawan · Tanggal ↕ · Departemen · Posisi · Roster · Check-in ↕ (↕ = sortable).

**Data:** `GET /v1/attendance?from&to`. Only the dates go to the server; every other filter runs on the client. The span is limited to `MAX_SPAN_DAYS = 62`.

**Export:** sits in the `PageTitle` beside Sync, as on Fit to Work. It calls `/v1/attendance/export` with `from, to, company, department, roster, status, q`, so the export carries the filters.

**Layout:** the search sits on the title row and the filters on a second row (`ToolbarGroup mb-5`).

| Filter     | Control                          | Options                                                   | Default                        | Runs on | Toolbar type | Notes                                               |
| ---------- | -------------------------------- | --------------------------------------------------------- | ------------------------------ | ------- | ------------ | --------------------------------------------------- |
| Search     | `SearchInput` "Cari nama / NIK…" | —                                                         | —                              | client  | `text`       | Matches name or NIK                                 |
| Date       | 2× `Input type=date`             | —                                                         | today → today                  | server  | `date-range` | Required by the API; max 62 days                    |
| Department | `Select`                         | master `departemen` (name)                                | all                            | client  | `multi`      | Compared by **name**                                |
| Roster     | `Select`                         | static: D "Shift siang", N "Shift malam"                  | **current shift** (`shiftNow`) | client  | `multi`      | Only D/N are offered, not the 27 other roster codes |
| Status     | `Select`                         | static: Tidak tap · Beda roster · Tap telat · Tepat waktu | all                            | client  | `multi`      | Derived values, not a column                        |
| Company    | `Select`                         | rows                                                      | all                            | client  | `multi`      | Shown **only when there is more than one option**   |

### 2.2 Fit to Work — `/fit-to-work`

`components/menus/fit-to-work.tsx` · panel title "Log tidur operator"

**Moved to the Table Toolbar (2026-12-02).** Fields: search, date
(`required`, today, `maxSpanDays` 56 counting both ends, `max` today; it also
drops the week fetched for the strip), status (`multi`: the four verdicts and
"Upload telat"), company (`hidden` below two options), department (rows,
narrowed to the chosen company, `dependsOn: ["company"]`) and shift (`multi`
1/2, opening on `uploadShiftNow` through `initial`). The empty state still
leaves the shift out to tell "nothing matches" from "no uploads in this half
yet", and its button removes the shift chip. Still only the dates go to the
server (`readiness-filters.ts`), in the URL. Export sits in the toolbar's
right zone and posts the filters as a JSON body
(`POST /v1/fit-to-work/export`). The table below is the state before the
move.

**Columns:** Operator · Perusahaan · Departemen · Posisi · Mess · Status Karyawan · Roster · Shift · Jam tidur ↕ · Status · FTW · Tanggal ↕ · Waktu kirim ↕ · Riwayat.

**Data:** `GET /v1/fit-to-work?from&to`. The fetch starts 7 days earlier than the chosen range to feed the history strip. Only the dates go to the server. Span is limited to `MAX_SPAN_DAYS = 55`.

**Export:** sits in the `PageTitle` beside Sync, not in the toolbar. It accepts `from, to, company, department, shift, category, q`.

| Filter     | Control                        | Options                                                                       | Default                                        | Runs on | Toolbar type | Notes                                                                            |
| ---------- | ------------------------------ | ----------------------------------------------------------------------------- | ---------------------------------------------- | ------- | ------------ | -------------------------------------------------------------------------------- |
| Search     | `SearchInput` "Cari operator…" | —                                                                             | —                                              | client  | `text`       | Matches name or NIK                                                              |
| Status     | `Select`                       | static: Fit · Kurang tidur · Tidak Boleh Bekerja · Belum lapor · Upload telat | all                                            | client  | `multi`      | "Upload telat" is a flag, not a sleep category                                   |
| Company    | `Select`                       | rows                                                                          | all                                            | client  | `multi`      | Shown only when there is more than one option. Changing it **resets Department** |
| Department | `Select`                       | rows, **narrowed by the chosen company**                                      | all                                            | client  | `multi`      | Cascades from Company                                                            |
| Shift      | `Select`                       | static: "Shift 1 (00:00–11:59)", "Shift 2 (12:00–23:59)"                      | **current half of the day** (`uploadShiftNow`) | client  | `multi`      | Derived from the upload time. Excluded from the empty-state check (see note)     |
| Date       | 2× `Input type=date`           | —                                                                             | today → today                                  | server  | `date-range` | Required; max 55 days                                                            |

Note: when the table is empty, the page checks the other filters with the shift filter left out. That lets the empty state tell "nothing matches" apart from "this half of the day has no uploads yet". The toolbar's empty state needs a hook for this.

### 2.3 Fit to Work history — `/fit-to-work/history?nik=`

`components/menus/fit-to-work-history.tsx` · panel title "Riwayat tidur"

**Columns:** Tanggal · Operator · Perusahaan · Departemen · Posisi · Shift · Jam tidur · Status · FTW.

**Data:** the same `ftwQueryOptions(d1, d2)` as Fit to Work, limited to `MAX_SPAN_DAYS = 61`.

**URL:** reads `?nik=` once, as the initial operator. The page is already wrapped in `<Suspense>`.

**Pagination:** a hand-rolled `WindowPagination` with a per-page select, not the shared `usePagination`.

| Filter   | Control                          | Options                                                        | Default            | Runs on | Toolbar type                      | Notes                                                             |
| -------- | -------------------------------- | -------------------------------------------------------------- | ------------------ | ------- | --------------------------------- | ----------------------------------------------------------------- |
| Search   | `SearchInput` "Cari nama / NIK…" | —                                                              | —                  | client  | `text`                            |                                                                   |
| Operator | `Select` "Nama — NIK"            | rows (distinct NIK)                                            | from `?nik=`       | client  | `multi` (searchable; can be long) | Overlaps with Search. The page subtitle shows the chosen operator |
| Status   | `Select`                         | static: Fit · Kurang tidur · Tidak Boleh Bekerja · Belum lapor | all                | client  | `multi`                           |                                                                   |
| Shift    | `Select`                         | rows (`r.shift`, savera's own text)                            | all                | client  | `multi`                           | Unlike FTW, this uses savera's shift text, not the upload half    |
| Date     | 2× `Input type=date`             | —                                                              | today − 61 → today | server  | `date-range`                      | Required; max 61 days                                             |

### 2.4 Employees — `/employees`

`components/menus/employees.tsx` · panel title "Data Karyawan"

**Moved to the Table Toolbar (2026-12-01).** Fields: search, department,
position (by id; a shared name carries its department), status, SIMPER type
(`kosong` for none); in the URL, and the export takes the same query. Added
2026-12-02: Exp. SIMPER (open-ended date range) and Kode SIMPER (`kosong` for
none). Rows come most recently edited first, inactive last. The table below
is the state before the move.

**Columns:** Nama · NIK · Departemen · Posisi · SIMPER · Status · Aksi.

**Data:** `GET /v1/employees?q&departmentId&status`. **All filters run on the server.** The search is debounced (`SEARCH_DEBOUNCE_MS`).

**Export:** `/v1/employees/export`, which **ignores the filters**.

**Toolbar:** also holds Export, Import and the reset button.

| Filter     | Control                         | Options                            | Default | Runs on | Toolbar type | Notes                       |
| ---------- | ------------------------------- | ---------------------------------- | ------- | ------- | ------------ | --------------------------- |
| Search     | `SearchInput` with clear button | —                                  | —       | server  | `text`       | Debounced                   |
| Department | `Select`                        | master `departemen` (id)           | all     | server  | `multi`      | The API takes **one** id    |
| Status     | `Select`                        | static: Aktif · Standby · Nonaktif | all     | server  | `multi`      | The API takes **one** value |

### 2.5 Unit database — `/database-unit`

`components/menus/database-unit.tsx` · panel title "Unit terdaftar"

**Moved to the Table Toolbar (2026-12-01).** Fields: search, department
(`kosong` for no department), class, type, model, brand, qualification code,
status, FTW; in the URL, sent through `table-filter-query.ts`, and the export
takes the same query. The table below is the state before the move.

**Columns:** Kode unit · Kelas Unit · Jenis Unit · Model · Merk · Kode Simper · Departemen · Machine S/N · Engine Brand · Description · Status · FTW · Aksi.

**Data:** `GET /v1/units?q&departmentId&active&ftw`. **All filters run on the server.** The search is debounced.

**Export:** `/v1/units/export`, which **ignores the filters**.

**Toolbar:** also holds Export, Import and bulk delete. Row selection uses checkboxes, and a filter change clears the selection.

| Filter     | Control                                                                    | Options                                                                | Default | Runs on | Toolbar type                | Notes                                                                                    |
| ---------- | -------------------------------------------------------------------------- | ---------------------------------------------------------------------- | ------- | ------- | --------------------------- | ---------------------------------------------------------------------------------------- |
| Search     | `SearchInput` (360px) "Cari kode, kelas, jenis, model, merk, kode simper…" | —                                                                      | —       | server  | `text`                      | One box searches **six columns**. Class and brand dropdowns were removed in favour of it |
| Department | `Select`                                                                   | master `departemen` + **"Aset global perusahaan"** (`UNIT_UNASSIGNED`) | all     | server  | `multi` + `kosong` operator | "No department" is a value people look for, so it maps to `empty`                        |
| Status     | `Select`                                                                   | static: Aktif / Nonaktif → `active=true/false`                         | all     | server  | `multi` (2 options)         |                                                                                          |
| FTW        | `Select`                                                                   | static: FTW / Non-FTW → `ftw=true/false`                               | all     | server  | `multi` (2 options)         |                                                                                          |

### 2.6 Roster data — `/roster-data`

`components/menus/roster-data.tsx` · panel title "Roster per bulan"

**Moved to the Table Toolbar (2026-12-01).** Fields: search, department,
status (Aktif / Arsip, sent as the one `status`), period (`month` mode); in
the URL. The server prefetch still matches, because a link with no filter
asks the same unfiltered query. The table below is the state before the move.

**Columns:** Periode · Departemen · Sumber · Karyawan · Baris · Status · Aksi.

**Data:** `GET /v1/roster?q&departmentId&month&status`. **All filters run on the server.** The search is not debounced.

| Filter     | Control                                             | Options                  | Default    | Runs on | Toolbar type               | Notes                                             |
| ---------- | --------------------------------------------------- | ------------------------ | ---------- | ------- | -------------------------- | ------------------------------------------------- |
| Search     | `SearchInput` "Cari periode / departemen / sumber…" | —                        | —          | server  | `text`                     | Reaches the joined department and uploader names  |
| Department | `Select`                                            | master `departemen` (id) | all        | server  | `multi`                    |                                                   |
| Status     | `Select`                                            | static: Aktif · Arsip    | all        | server  | `multi`                    |                                                   |
| Month      | `Input type=month`                                  | —                        | none (all) | server  | `date-range`, mode `month` | A year-month. A document covers exactly one month |

### 2.6.1 Roster detail — `/roster-data/detail?p=`

`components/menus/roster-detail.tsx` · one document's grid, paged by the API

**Moved to the Table Toolbar (2026-12-02).** Fields: search (berisi, tidak
berisi) and date (an open-ended range inside the document's month: the
calendar cannot leave it, and one end alone runs to the month's edge); in
the URL beside `?p=`. The calendar opens on the document's month, not on
today's. The file name, counts and status badge sit in the toolbar's right
zone. The server prefetch still matches a link with no filter. The table
below is the state before the move.

**Data:** `GET /v1/roster/:id/days?q&qNot&from&to&page&pageSize`. **All
filters run on the server**; the tally above the grid counts the filtered
set, not the page.

| Filter | Control                               | Options               | Default     | Runs on | Toolbar type              | Notes                                    |
| ------ | ------------------------------------- | --------------------- | ----------- | ------- | ------------------------- | ---------------------------------------- |
| Search | `SearchInput` "Cari nama / NIK…"      | —                     | —           | server  | `text`                    | NIK and name                             |
| Span   | 2× `Select` (the document's own days) | the days of the month | whole month | server  | `date-range`, `openEnded` | `min`/`max` = the month's first and last |

### 2.7 Roster corrections — `/roster-correction`

`components/menus/roster-correction.tsx` · panel title "Daftar Koreksi"

**Moved to the Table Toolbar (2026-12-01).** Fields: search, date (open-ended
range), department (hidden without catalogue access), status, new code; in
the URL. The last seven days are an `initial` filter of `useUrlFilters`: used
when the link names no filter, gone once the chip is removed. The table below
is the state before the move.

**Columns:** Tanggal · NIK · Nama · Departemen · Roster · Alasan · Dibuat · Status · Aksi.

**Data:** `GET /v1/roster-corrections?q&from&to`. **All filters run on the server.** The search uses `useDeferredValue`.

| Filter | Control                            | Options | Default                          | Runs on | Toolbar type | Notes                                                                                |
| ------ | ---------------------------------- | ------- | -------------------------------- | ------- | ------------ | ------------------------------------------------------------------------------------ |
| Search | `SearchInput` "Cari NIK atau nama" | —       | —                                | server  | `text`       |                                                                                      |
| Date   | 2× `Input type=date`               | —       | **from = today − 7, to = empty** | server  | `date-range` | **Open-ended**: either end may be blank. The calendar must allow a range with no end |

### 2.8 Tickets — `/tiket`

`components/menus/tickets.tsx` · the toolbar has no title

**Moved to the Table Toolbar (2026-12-02).** Fields: date (one day,
required, back to today when removed), search, department (the day's, with
"kosong"), type (with "kosong" for pre-field slips), shift, status, unit
(contains, is, "kosong" for the spares' slips) and printer (the active
printers, with "kosong"); in the URL, sent as the API's paged list query.
The table below is the state before the move.

**Columns:** Jam absen · NIK · Nama · Departemen · Jenis · Shift · Unit · Status · Printer · Aksi.

**Data:** `GET /v1/tickets?date&q&department&role&shift&status`. **All filters run on the server.** The list refreshes every 10 s, and the search is debounced by 300 ms.

| Filter     | Control                                         | Options                                           | Default | Runs on | Toolbar type             | Notes                                                                    |
| ---------- | ----------------------------------------------- | ------------------------------------------------- | ------- | ------- | ------------------------ | ------------------------------------------------------------------------ |
| Date       | `Input type=date`, `max=today`                  | —                                                 | today   | server  | `date-range`, mode `day` | **Required**: clearing it falls back to today. No future dates           |
| Search     | `SearchInput` with clear button "NIK atau nama" | —                                                 | —       | server  | `text`                   |                                                                          |
| Department | `Select`                                        | api (`tickets.departments`, the day's whole list) | all     | server  | `multi`                  | Options come from the whole day, so choosing one does not empty the list |
| Type       | `Select`                                        | static: Tetap · Spare                             | all     | server  | `multi`                  | `role=standing\|spare`                                                   |
| Shift      | `Select`                                        | static: Siang · Malam                             | all     | server  | `multi`                  | `shift=day\|night`                                                       |
| Status     | `Select`                                        | static: Tercetak · Gagal · Cetak kering           | all     | server  | `multi`                  | `status=printed\|failed\|dry`                                            |

### 2.9 Master catalogues — 10 routes, one component

`components/menus/master.tsx`.

**Moved to the Table Toolbar (2026-12-02).** Fields: search (name,
description, code and the owner as labelled; not the equipment kind or the
fleet flag, which have their own fields), the owner on `departemen` and
`jabatan`, Jenis Alat on `jenis-unit`, Alokasi Fleet on `jabatan`, and status.
Still filtered on the client (`master-filter.ts`); in the URL, and the export
takes the same filters (`apps/api/docs/table-filter-api.md` §2.8). The table
below is the state before the move.

**Routes:** `jenis-unit`, `model-unit`, `merk-unit`, `kelas-unit`, `simper`, `kode-simper`, `departemen`, `mess`, `perusahaan`, `jabatan`.

**Columns per catalogue (`colsFor`):**

| Catalogue                       | Columns                                              |
| ------------------------------- | ---------------------------------------------------- |
| jenis-unit                      | Nama · Jenis Alat                                    |
| model-unit, merk-unit, mess     | Nama                                                 |
| kelas-unit, simper, kode-simper | Kode · Deskripsi                                     |
| perusahaan                      | Perusahaan · Kode · Deskripsi                        |
| departemen                      | **Perusahaan** · Departemen · Deskripsi              |
| jabatan                         | **Departemen** · Jabatan · Deskripsi · Alokasi Fleet |

Every catalogue also has Status and Aksi columns.

**Data:** `masterQueryOptions(cat)` loads the whole list. All filters run on the client.

**Toolbar:** also holds Export (`{cat}.xlsx`, ignores the filters), Import and bulk delete.

| Filter | Control                     | Options                        | Default | Runs on | Toolbar type        | Notes                                                                   |
| ------ | --------------------------- | ------------------------------ | ------- | ------- | ------------------- | ----------------------------------------------------------------------- |
| Search | `SearchInput` "Cari entri…" | —                              | —       | client  | `text`              | Matches **every visible column**, with the owner column matched by name |
| Owner  | `Select`                    | master of the parent catalogue | all     | client  | `multi`             | **Only on `departemen` (by company) and `jabatan` (by department)**     |
| Status | `Select`                    | static: Aktif · Nonaktif       | all     | client  | `multi` (2 options) |                                                                         |

### 2.10 Device and display-content registers (same pattern)

Each of these loads the whole list and filters on the client.

**Moved to the Table Toolbar (2026-12-02).** One module,
`components/menus/register-filters.ts`, holds every page's fields and row
accessors. Still filtered on the client, in the URL; none of them exports.
Fields:

- Printers: search (name, IP) and status.
- Running text: search (the text), Jenis, Warna and status.
- Sound: search (name) and status.
- Timeline: search (name, time, the action as labelled), Aksi, Shift (with
  "kosong" for a stage with no shift) and status.
- Fingerprint: search (name, IP, the printer's IP), Kesiapan and status.
  Kesiapan is a `multi` with option groups: "Siap", "Bermasalah (semua)",
  then the four details under "Rincian masalah". A machine carries the tags
  it matches (`readinessTags` in `lib/booth-health.ts`), so "Bermasalah"
  and a detail both hold for a machine with that problem, and an inactive
  machine carries none. The bulk actions sit in the toolbar's right zone.
- Display ×2: search (name, id, and the fleets or units the Tipe column
  lists), Koneksi, Tipe (the layout, Display Fleet only) and status.

The panels lose their title, as every toolbar page does. The table below is
the state before the move.

| Page         | Route / file                                                  | Title               | Columns                                                            | Search matches           | Other filters                     |
| ------------ | ------------------------------------------------------------- | ------------------- | ------------------------------------------------------------------ | ------------------------ | --------------------------------- |
| Printers     | `/mesin-printer` · `printers.tsx`                             | menu label          | Nama Mesin · Alamat IP · Port · Status · Aksi                      | name, IP                 | Status (Aktif/Nonaktif)           |
| Running text | `/running-text` · `run-texts.tsx`                             | menu label          | Teks · Jenis · Warna · Status · Aksi                               | text                     | Status                            |
| Sound        | `/sound` · `sounds.tsx`                                       | menu label          | Nama · File · Status · Aksi                                        | name                     | Status                            |
| Timeline     | `/timeline` · `timeline.tsx`                                  | menu label          | Nama Tahap · Jam berangkat · Aksi · Shift · Status · Aksi          | name, time, action label | Status                            |
| Fingerprint  | `/mesin-fingerprint` · `fingerprint-machines.tsx`             | menu label          | ☐ · Nama Mesin · Alamat IP · IP Printer · Kesiapan · Status · Aksi | name, IP                 | Status; **Readiness** (see below) |
| Display ×2   | `/display-attendance`, `/display-fleet` · `display-admin.tsx` | "Display terdaftar" | Nama display · (Tipe) · Koneksi · Status · Aksi                    | name, id                 | Status. Pages hold 5 rows         |

Readiness (fingerprint) is a `Select` with an `optgroup`. Its options are "Siap", "Bermasalah (semua)", then under "detail masalah": "Mesin offline", "Printer mati", "Tanpa / nonaktif printer" and "Belum dicek".

- The options are **hierarchical**: "Bermasalah (semua)" covers the four detail values.
- As a `multi`, the toolbar needs either option groups, or a plain flat list where "Bermasalah" is dropped because choosing the four detail values covers it.
- The logic lived in `lib/booth-health.ts` (`READINESS_FILTERS`, `matchesReadiness`); it is now `READINESS_OPTIONS` and `readinessTags`, with option groups.

The Status filter (Aktif/Nonaktif) is a `Select` with an empty value meaning all. It runs on the client and maps to a 2-option `multi`.

### 2.11 Fleet setting — `/fleet-setting`

`components/menus/fleet-setting.tsx` · panel title "Daftar formasi fleet".

**Moved to the Table Toolbar (2026-12-02).** Fields: search (the leader,
the member units and every ride, each on its own; member codes were not
searched before), Lokasi kerja (a `multi` of the areas the formations hold)
and status. The work area left the search for its own field. The three
pinned entries hide whenever a filter is set, as they hid during a search,
and the bulk delete sits in the toolbar's right zone. Still filtered on the
client (`fleet-filters.ts`), in the URL; no export. The panel loses its
title. The table below is the state before the move.

**Columns:** ☐ · Fleet · Lokasi kerja · Angkutan per unit · Unit anggota · Status · Aksi. Pages hold 5 rows.

| Filter | Control                              | Runs on | Toolbar type | Notes                                                              |
| ------ | ------------------------------------ | ------- | ------------ | ------------------------------------------------------------------ |
| Search | `SearchInput` "Cari fleet / digger…" | client  | `text`       | Matches the leader code, work area and member unit transport codes |

The page also has two unit lists in dialogs ("Unit tanpa fleet" and "Tambah support"). They only have a code search (`flUnitSearchPh`), so they count as dialogs (§3.3).

### 2.12 Unit status — `/unit-status`

`components/menus/unit-status.tsx` · panel title "Daftar Unit"

**Moved to the Table Toolbar (2026-12-02).** Fields: search (code, model,
brand, class, type and location, each on its own, under its own placeholder
`usSearchPh`: no SIMPER code, which the row does not carry) and status, a
`multi` (Breakdown · Standby · Ready) where the segmented control took one.
The sort (breakdown first) and the footer's breakdown count are unchanged.
Still filtered on the client (`fleet-filters.ts`), in the URL; no export.
The panel loses its title. The table below is the state before the move.

**Columns:** Kode unit · Jenis · Status · Lokasi · Update terakhir · Aksi.

**Data:** loaded whole and filtered on the client. Default sort puts breakdown first, then standby, then ready.

| Filter | Control                                                            | Options | Default | Runs on | Toolbar type | Notes                                                                                                |
| ------ | ------------------------------------------------------------------ | ------- | ------- | ------- | ------------ | ---------------------------------------------------------------------------------------------------- |
| Search | `SearchInput` "Cari kode, kelas, jenis, model, merk, kode simper…" | —       | —       | client  | `text`       | Matches code, type and location only. The placeholder is shared with Unit database and promises more |
| Status | **`Segmented`** Semua · Ready · Breakdown · Standby                | static  | Semua   | client  | `multi`      | Currently a segmented control                                                                        |

### 2.13 Users and roles — `/users`, `/roles`

`um-users.tsx`, `um-roles.tsx`. Both load the whole list and filter on the client.

**Moved to the Table Toolbar (2026-12-02).** Users: search (email, name and
NIK, each on its own; not the role, which has its own field), role (any role
the user holds, the default or an extra; choices from the role catalogue),
password (Wajib ganti · Sudah diganti, from `mustChangePassword`) and status.
Roles: search (name and description) and scope (Lingkup data orang). One
module, `um-filters.ts`; in the URL. Each CSV export, which used to write the
whole list, writes the rows the filters leave. The RBAC matrix still shows
every role. The tables below are the state before the move.

**Users:**

- Columns: Email · Nama · NIK · Role · Status · Aksi.
- The toolbar also holds Import, plus an Export that builds a CSV on the client from **all** users and ignores the filters.

| Filter | Control                                   | Options                                             | Default | Runs on | Toolbar type | Notes                                                           |
| ------ | ----------------------------------------- | --------------------------------------------------- | ------- | ------- | ------------ | --------------------------------------------------------------- |
| Search | `SearchInput` "Cari email / nama / role…" | —                                                   | —       | client  | `text`       | Matches email, name and NIK (not role, despite the placeholder) |
| Status | `Select`                                  | static: Semua · Aktif · Nonaktif (`all`/`on`/`off`) | `all`   | client  | `multi`      | Uses `"all"` as the sentinel, not `""`                          |
| Role   | `Select`                                  | api `roles`                                         | `all`   | client  | `multi`      | A user can hold several roles, so "has any of" fits             |

**Roles:**

- Columns: Role · Deskripsi · Lingkup data orang · Permission · User · Aksi.
- The only filter is a search ("Cari role…") on name and description, run on the client (`text`).
- The page also has a CSV export.
- The RBAC matrix table below it has no filter.

### 2.14 Monitoring tap — `/monitoring-tap`

`components/menus/monitoring-tap.tsx`. The toolbar has no title.

**Moved to the Table Toolbar (2026-12-02).** The view switch stays a
`Segmented` control beside the chips. Tap mentah: date (one day, required,
back to today when removed), search, department (hidden without catalogue
access, with "kosong"), direction and machine (the active machines from the
menu's own status endpoint, asked for by address); in the URL, sent as the
API's paged list query, and the export takes the same filters. Perangkat
shows only the date chip; the other filters wait for Tap mentah. Live has no
filters. The tables below are the state before the move.

**View switch moved to the title (2026-12-02).** The `Segmented` now sits in
the `PageTitle`, right of the title as on Unit No-Operator, and the view is
in the URL as `?view=devices` / `?view=live` (Tap mentah is the default and
writes nothing), so a copied link opens on the same view with its filters.
Live shows no toolbar at all.

**Views:** a `Segmented` control switches between "Tap mentah", "Perangkat" and "Live", each with its own table.

| View       | Columns                                                                   |
| ---------- | ------------------------------------------------------------------------- |
| Tap mentah | Waktu · NIK · Nama · Departemen · Arah · Mesin                            |
| Perangkat  | Mesin · Status · Isi memori · Kontak terakhir · Tap hari ini · Permintaan |
| Live       | Jam mesin · Diterima · Selisih · NIK · Nama · Mesin                       |

**Data:**

- Tap mentah: `GET /v1/monitoring-tap?date&q`, filtered on the server, search debounced by 300 ms.
- Perangkat: the device status endpoint, read for the chosen `date`.

**Export:** sits in the right zone and applies to Tap mentah only.

| Filter | Control                               | Default | Runs on | Toolbar type             | Notes                                                 |
| ------ | ------------------------------------- | ------- | ------- | ------------------------ | ----------------------------------------------------- |
| View   | `Segmented`                           | taps    | —       | **not a filter**         | Picks the table. Should stay outside the chips (§3.1) |
| Date   | `Input type=date`, `max=today`        | today   | server  | `date-range`, mode `day` | Required; clearing it falls back to today             |
| Search | `SearchInput` "NIK, nama, atau mesin" | —       | server  | `text`                   | Hidden on the other two views                         |

### 2.15 Reports — `/report`

`components/menus/report.tsx`. The toolbar title is the chosen report's name. Six report cards sit above the table, and choosing one is not a filter.

**Moved to the Table Toolbar (2026-12-02).** The report cards stay. Fields:
date (one day, required; locked to today on Induction operators), shift (a
`single` multi field: one of Siang or Malam, required, at the current shift;
absent on Induction operators), department ("Name · Company", adalah and
bukan; locked to the caller's own when `scope ≠ all`), and on Final
validation only, position (by id, the sheet's own, `dependsOn` date,
department and shift). The filters live in the URL and outlast a change of
report; a locked field keeps what the URL says for it, so the date comes
back after a look at Induction operators. Export sends the same query. The
table below is the state before the move.

**Columns:** each report's columns come from `REPORT_COLUMNS` in `packages/contracts/src/report.ts`:

| Report                | Columns                                                                               |
| --------------------- | ------------------------------------------------------------------------------------- |
| Equipment no operator | UNIT · CODE SIMPER · FLEET · NO BUS · LOCATION                                        |
| Operator no equipment | NIK · NAME · POSITION · DEPARTMENT · MATRIX SIMPER                                    |
| Operator no FTW       | NIK · NAMA · ROSTER · POSISI · DEPARTMENT · STATUS SAVERA                             |
| Operator no finger    | NIK · NAMA · ROSTER · POSISI · DEPARTMENT · JAM IN                                    |
| Final validation      | NIK · NAME · POSITION · DEPARTMENT · JAM FINGER IN · UNIT · FLEET · NO BUS · LOCATION |
| Induction operators   | NIK · NAMA LENGKAP · POSISI · ROSTER · DEPARTMENT · JAM TIDUR · KETERANGAN            |

**Data:** all filters are sent to the server.

| Filter     | Control                    | Options                                     | Default                        | Runs on | Toolbar type                | Notes                                                                                        |
| ---------- | -------------------------- | ------------------------------------------- | ------------------------------ | ------- | --------------------------- | -------------------------------------------------------------------------------------------- |
| Date       | `Input type=date`          | —                                           | today                          | server  | `date-range`, mode `day`    | Required. **Disabled** for Induction operators (today only). Changing it **resets Position** |
| Department | `Select`                   | api `reportDepartments` ("Name · Company")  | all                            | server  | `multi`                     | **Locked to the user's own department** when `scope ≠ all`. Changing it resets Position      |
| Position   | `AsyncSelect` (searchable) | api `report.positions` (only those present) | all                            | server  | `multi` (searchable)        | **Final validation only**                                                                    |
| Shift      | `Segmented` Siang · Malam  | static                                      | **current shift** (`shiftNow`) | server  | **single select, required** | No "all". Hidden for Induction operators. Changing it resets Position                        |

**Export:** the Export button sits in the toolbar and applies the filters.

### 2.16 Leaderboard — `/leaderboard`

`components/menus/leaderboard.tsx`, `leaderboard-period.tsx`, `leaderboard-table.tsx`

**Columns:** Peringkat · Operator · (Unit dioperasikan | Departemen) · Rasio operasi · Penalti · Streak · (Kehadiran · Rata-rata tidur) · Poin. The bracketed columns depend on whether a unit-type tab is chosen.

**Data:** `leaderboardQueryOptions({from,to,unitType,department})` sends the period, unit type and department to the server. The search runs on the client.

**URL:** reads `from`, `to`, `unitType` and `department` once, when coming back from the breakdown page (`readBreakdownFilter`). This is the only page that already rebuilds its filters from the URL.

| Filter     | Control                                                                                          | Options                        | Default    | Runs on | Toolbar type                                             | Notes                                                                                                                    |
| ---------- | ------------------------------------------------------------------------------------------------ | ------------------------------ | ---------- | ------- | -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| Period     | `PeriodControls`: Segmented Minggu/Bulan/Kustom + `date` (week containing) / `month` / 2× `date` | —                              | this month | server  | `date-range` + presets "Minggu ini", "Bulan ini"         | Lives in the `PageTitle`. Custom range is limited to `LEADERBOARD_MAX_DAYS = 366`, and the page reports a reversed range |
| Department | `Select`                                                                                         | api ("Name · Company")         | all        | server  | `multi`                                                  | Locked when `scope ≠ all`. Lives in the `PageTitle`                                                                      |
| Unit type  | `Segmented variant="tabs"`                                                                       | api `unitTypes` (+ a held tab) | all types  | server  | **not a filter**: tabs that pick the board's view (§3.1) | Changes the columns and the podium                                                                                       |
| Search     | `SearchInput` with clear button "Cari nama atau NIK…"                                            | —                              | —          | client  | `text`                                                   | Does not affect the podium                                                                                               |

### 2.17 Fleet allocation: Crew table — `/fleet-allocation` (Plan tab)

`components/menus/fleet-allocation/crew-table.tsx` · panel title "Daftar operator hari ini (n/N)"

**Columns:** Operator · Departemen · Kode simper · Roster · Fleet · Unit.

**Data:** derived from the plan board that is already loaded. Everything runs on the client.

**Layout:** the filters sit on their own row, spread across the full width. The search takes two shares, the other controls one each. The selects use `autoComplete="off"` so the browser does not restore old filter values after a reload.

| Filter      | Control                               | Options                                     | Default                        | Toolbar type          | Notes                                                                               |
| ----------- | ------------------------------------- | ------------------------------------------- | ------------------------------ | --------------------- | ----------------------------------------------------------------------------------- |
| Row kind    | `Select`                              | static: Unit & spare · Unit saja · Spare    | all                            | `multi`               |                                                                                     |
| Shift       | `Select`                              | static: Semua shift · Siang · Malam         | from the parent (`shift` prop) | `multi`               | State shared with the board above. A unit still shows when its operator is on leave |
| Vacancy     | `Select`                              | static: Terisi & kosong · Hanya unit kosong | all                            | `multi` (or a toggle) | Reads together with Shift                                                           |
| Simper code | **`CheckFilter`**                     | rows (every crew member's simper codes)     | none                           | `multi`               | **Already multi-select**. Matches when a row has any of the chosen codes            |
| Department  | `AsyncSelect` (searchable)            | rows                                        | all                            | `multi` (searchable)  | Shown only when there are options                                                   |
| Fleet       | `AsyncSelect` (searchable)            | rows (leader codes) + Support + Tanpa fleet | all                            | `multi` (searchable)  | Includes the two special groups                                                     |
| Search      | `SearchInput` "Cari operator / unit…" | —                                           | —                              | `text`                | Matches unit code, crew name and NIK                                                |

### 2.18 Fleet allocation: Actual history — `/fleet-allocation?mode=actual`

`components/menus/fleet-allocation/actual-table.tsx` · panel title "Riwayat ACTUAL"

**Columns:** Tanggal · Shift · Digenerate · Teralokasi · Sesuai plan · Spare · Manual · Tanpa Operator · ›.

**Data:** `GET /v1/fleet-allocation/actual` returns every generated board, filtered on the client.

**Toolbar:** also holds the Generate button.

**URL:** `?mode=actual` picks the Actual tab.

| Filter | Control              | Options                          | Default       | Runs on | Toolbar type | Notes                                            |
| ------ | -------------------- | -------------------------------- | ------------- | ------- | ------------ | ------------------------------------------------ |
| Shift  | `Select`             | static: Shift pagi · Shift malam | all           | client  | `multi`      |                                                  |
| Date   | 2× `Input type=date` | —                                | today → today | client  | `date-range` | Either end may be blank, so it can be open-ended |

### 2.19 Fleet allocation: Audit — `/fleet-allocation/detail?date&shift`

`components/menus/fleet-allocation/detail.tsx` (`AuditTable`) · panel title "Rincian perhitungan"

**Columns:** Fleet · Unit plan · Operator · Kode simper · Fit To Work · Check-In ↕ · Unit actual · Hasil.

**Data:** one board, filtered on the client.

**Pagination:** hand-rolled, with a per-page select.

**URL:** `?date` and `?shift` are validated with a regex and a whitelist. This is an example of handling the URL as untrusted input.

| Filter      | Control                                    | Options                                                                                                                      | Default | Toolbar type | Notes                                              |
| ----------- | ------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------- | ------- | ------------ | -------------------------------------------------- |
| Fleet       | `Select`                                   | rows (leader codes) + Support + Tanpa fleet                                                                                  | all     | `multi`      |                                                    |
| Operator    | `Select`                                   | static: Semua operator · Operator spare · Operator plan                                                                      | all     | `multi`      |                                                    |
| Fit To Work | **`CheckFilter`**                          | static `AUDIT_FTW`: Lolos · Gagal · Telat upload · Tidak ada data · Tidak terbaca · Tidak wajib, **only the values present** | none    | `multi`      | Already multi. Hidden when it has no options       |
| Check-In    | **`CheckFilter`**                          | static `AUDIT_FINGER`: Tap tepat waktu · Tap lewat batas · tidak tap (values present)                                        | none    | `multi`      | Already multi                                      |
| Simper code | **`CheckFilter`**                          | rows                                                                                                                         | none    | `multi`      | Already multi                                      |
| Result      | **`CheckFilter`**                          | static `AUDIT_DECISION`: Tetap di unitnya · Menggantikan · Manual · Tidak lolos · Tidak kebagian (values present)            | none    | `multi`      | Already multi                                      |
| Search      | `SearchInput` "Cari nama, NIK, atau unit…" | —                                                                                                                            | —       | `text`       | Matches name, NIK, plan and actual unit, and fleet |

### 2.20 Import previews: 4 components, 15 routes

The routes are `/{master-catalogue}/import` ×9, `/database-unit/import`, `/employees/import` (all three use `master-import.tsx`), `/fleet-setting/import`, `/fleet-allocation/import` and `/users/import`.

Each import page has a **Preview** table and, after commit, a **Results / errors** table. The data comes from the uploaded file, not an endpoint, so it is transient and filtered on the client.

| Component                     | Preview filters                                       | Results / error filters                         |
| ----------------------------- | ----------------------------------------------------- | ----------------------------------------------- |
| `master-import.tsx`           | `Segmented` Semua · Diperbarui · Baru · Sama + search | `Segmented` Semua · Error · Peringatan + search |
| `fleet-setting-import.tsx`    | `Segmented` Semua · Diperbarui · Baru · Sama + search | search                                          |
| `fleet-allocation/import.tsx` | `Segmented` Semua · Dipindah · Baru · Sama + search   | search                                          |
| `um-users-import.tsx`         | `Segmented` Semua · Diperbarui · Baru + search        | search                                          |

**Decided (owner, 2026-12-01): out of the toolbar.** They keep their segmented control and search. They are short-lived lists, a segmented control with a count is already enough, and URL sync makes no sense for an upload.

### 2.21 API clients — `/integrations`

`integrations.tsx` · panel title "Klien Terdaftar". Had no filter before.

**Columns:** Nama · Token · Akses · IP Diizinkan · Dibuat · Terakhir Dipakai · Masa Berlaku · Status · Aksi.

**Data:** `GET /v1/integration-clients`, the whole list, revoked clients included. No pagination and no export.

**Added with the Table Toolbar (2026-12-02).** Fields: search (name, token
prefix, creator and the allowed IPs, each on its own) and status (Aktif ·
Segera habis · Terjadwal · Kedaluwarsa · Dicabut). The status is the Status
badge's verdict on the site's day (`clientStatus` in
`integration-filters.ts`): revoked first, whatever the dates; a client with
no end date is Aktif. No access field while there is one scope. Filtered on
the client; in the URL.

---

## 3. Controls that are not table filters

### 3.1 View switches: keep them out of the chips

These controls look like filters, but they pick **which table or board** is shown. Turning them into removable chips would let someone "remove" the page they are on.

| Page                  | Control                                           | Why it is not a filter                                     |
| --------------------- | ------------------------------------------------- | ---------------------------------------------------------- |
| Monitoring tap        | Segmented Tap mentah / Perangkat / Live (`?view`) | Each option renders a different table                      |
| Fleet allocation      | Segmented Plan / Actual (`?mode`)                 | Different page content                                     |
| Leaderboard           | Unit-type tabs                                    | Changes the columns and the podium                         |
| Leaderboard           | Period kind (Minggu / Bulan / Kustom)             | The kind is how the period value is entered, not a filter  |
| Report                | Report cards                                      | Picks the report, and with it the columns                  |
| List pages with pages | Rows per page                                     | Pagination, not a filter                                   |
| Several tables        | Column sorting (Attendance, FTW, Audit)           | Sorting. Could sync to the URL later, but it is not a chip |

### 3.2 Card boards with the same filter pattern (not tables)

These are card grids, not tables. They are listed because they use the same controls, and a shared toolbar could cover them later.

**Decided (owner, 2026-12-01): not in the first rollout.** The toolbar is proven on tables first. The boards are reconsidered afterwards, as their own change. If they move, the Plan board's status segments (with their counts, read at a glance during the muster) stay outside the chips.

| Board                      | File                          | Filters                                                                                                                             |
| -------------------------- | ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| Plan board                 | `fleet-allocation/board.tsx`  | Segmented status (`all/unalloc/alloc/vacant/clash/issue`, with counts) · Fleet `AsyncSelect` · Shift `Select` · search "Cari kode…" |
| Plan board: spare list     | `fleet-allocation/board.tsx`  | Department `Select` · search "Cari operator…"                                                                                       |
| Actual detail (slot cards) | `fleet-allocation/detail.tsx` | Department `Select` · Fleet `Select` · Segmented Semua / Belum dialokasi / Sudah dialokasi / Spare · search                         |

### 3.3 Tables inside dialogs (out of scope)

These are pickers inside a dialog, where a toolbar of chips would be heavier than the task.

| Dialog                              | File                                              | Filters                                                                                 |
| ----------------------------------- | ------------------------------------------------- | --------------------------------------------------------------------------------------- |
| Pick a candidate operator           | `fleet-allocation/detail.tsx` (`CandidatePicker`) | Status (Siap / Sudah di unit lain / Tidak lolos) · FTW (values present) · Sort · search |
| Pick an operator for a unit (plan)  | `fleet-allocation/board.tsx`                      | Segmented eligible / all · search                                                       |
| Fingerprint network check           | `fingerprint-netcheck-dialog.tsx`                 | "Only problems" checkbox                                                                |
| Units without a fleet / add support | `fleet-setting.tsx`                               | Code search                                                                             |
| Pick units for a display            | `display-admin.tsx`                               | Search                                                                                  |

### 3.4 Tables with no filter

| Table                   | File                                 | Why                                                                   |
| ----------------------- | ------------------------------------ | --------------------------------------------------------------------- |
| Bus schedule            | `bus.tsx`                            | One row per bus unit, a short list                                    |
| Ops panels ×4           | `app/ops/_components/ops-panels.tsx` | Live health tables (timeline, TVs, sessions, …)                       |
| Leaderboard breakdown   | `leaderboard-breakdown.tsx`          | Filters come from the URL. Has pagination only                        |
| RBAC matrix             | `um-roles.tsx`                       | A fixed matrix                                                        |
| Dashboard chart tables  | `dashboard-charts.tsx`               | Summaries                                                             |
| Roster correction entry | `roster-correction-new.tsx`          | A form, not a list (its date, person and code inputs are form fields) |

---

## 4. Findings for the toolbar design

### 4.1 Types the toolbar has to cover

| Type                   | Reference has it? | Used by                                | What it needs                                                                                                                  |
| ---------------------- | :---------------: | -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `text`                 |        yes        | 23 tables                              | Most searches match **several columns** (name or NIK, or six unit columns). The field is "Pencarian", not a single column      |
| `date-range`           |        yes        | 5 tables                               | `maxSpanDays` (55 / 61 / 62 / 366); `max = today`; **open-ended** ranges (Roster corrections, Actual history)                  |
| `multi`                |        yes        | most of the remaining filters          | Static, master or row options; search when the list is long (Department, Fleet, Position, Operator); option groups (Readiness) |
| mode `day`             |     no, mode      | Tickets, Monitoring tap, Report        | Required, `max = today`, can be disabled (Report: Induction)                                                                   |
| mode `month`           |     no, mode      | Roster data                            | A year-month                                                                                                                   |
| Leaderboard period     |    no, presets    | Leaderboard                            | `range` with presets "Minggu ini" and "Bulan ini"                                                                              |
| required single select |      **no**       | Report shift (Siang / Malam, no "all") | Always has a value: removing the chip resets it to the current shift (§4.2 (1))                                                |

**Decided (owner, 2026-12-01):** these are modes of the one date field, not new types. The toolbar keeps the three types from the reference (`text`, `date-range`, `multi`), and a date field picks a `mode`:

- `range` (default): the two-month range calendar from the prototype. Chip: `Tanggal 25 Nov – 1 Des`.
- `day`: the same calendar, and one click is the whole selection. Chip: `Tanggal 1 Des 2026`. Used by Tickets, Monitoring tap and Report.
- `month`: a 12-month grid with year arrows. Chip: `Bulan Des 2026`. Used by Roster data.
- The Leaderboard period is `range` with extra presets "Minggu ini" and "Bulan ini". The Minggu / Bulan / Kustom switch goes away, and the 366-day limit stays. Picking a week becomes picking its range instead of "the week containing a date": same result, different gesture.

### 4.2 Behaviour the current filters rely on

1. **Required filters with a default.**
   - Attendance, FTW and FTW history: the API **requires** `from` and `to`.
   - Tickets, Monitoring tap and Report: one date, falling back to today.
   - Report: the shift.

   **Decided (owner, 2026-12-01):** required chips stay removable, so the date is not locked. Removing one puts the field back to its default: today, or the current shift for the Report shift. The rules that follow:
   - The chip comes straight back showing the default value. It does not disappear.
   - The × only does something when the value differs from the default. At the default it can be hidden.
   - "Hapus semua" resets required fields to their defaults and removes every other filter.
   - In the URL, a required field at its default is left out. A missing param means "use the default", so a shared link with no date opens on the reader's today.
   - Filters that have a default but are **not** required work differently: removing them means "all". These are the Attendance roster and the FTW shift (both default to the current shift) and the Roster corrections start date (today − 7).

2. **Defaults that depend on the clock.**
   - Today: most date filters.
   - Current shift: Attendance roster, FTW upload half, Report shift.
   - Today − 7 days: Roster corrections.
   - Today − 61 days: FTW history.

   Defaults are applied only when the URL carries no filter.

3. **Cascading filters.**
   - FTW: changing Company clears Department, and the Department options narrow to the chosen company.
   - Report: changing Date, Department or Shift clears Position.

   The toolbar needs a dependency hook, e.g. `dependsOn` on a field.

4. **Fields that appear only sometimes.**
   - Company: only when there is more than one option.
   - Crew table Department and Fleet: only when they have options.
   - Report Position: only on Final validation.
   - Report Shift: hidden for Induction operators.
   - Audit check lists: hidden when they have no options.

   Fields need a `hidden` or `when` flag.

5. **Fields locked by access scope.** Report and Leaderboard disable Department when `scope ≠ all`, and the API also enforces that. The chip should show the fixed value without ×.
6. **"No value" as a value.** Unit database's "Aset global perusahaan" means `departmentId IS NULL`. It maps to the `kosong` (empty) operator on a nullable field.
7. **Where the options come from.**
   - Static enums.
   - Master catalogues (`departemen`, by id or by **name**: Attendance compares by name, Employees, Units and Roster by id).
   - Distinct values of the loaded rows.
   - Lists returned by the API (Tickets departments, Report positions, Leaderboard unit types).
   - URL values have to be checked against these lists (§4.4).
8. **Values computed on the client, not columns.**
   - Attendance status (no tap, roster mismatch, late, on time).
   - FTW "Upload telat".
   - FTW shift half.
   - Fingerprint readiness.
   - Crew vacancy.

   The filter predicates have to be functions, not plain column comparisons.

### 4.3 Server vs client

| Runs on           | Pages                                                                                                     | What it means for multi, negation and empty                                                                                                                                                           |
| ----------------- | --------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Fully server      | Employees, Unit database, Roster data, Roster corrections, Tickets, Monitoring tap, Report                | The APIs take **one value per parameter**, equality only. `multi`, `bukan`, `tidak berisi` and `kosong` need API changes. **Deferred to the backend phase** (see `apps/api/docs/table-filter-api.md`) |
| Dates only server | Attendance, FTW, FTW history, Leaderboard (+ department, unit type)                                       | The rest is client-side, so the new operators work now                                                                                                                                                |
| Fully client      | Master ×10, registers (§2.10), Fleet setting, Unit status, Users, Roles, Fleet allocation tables, Imports | New operators work now                                                                                                                                                                                |

### 4.4 URL state today

| Page                    | URL params                             | How it is read                                                  |
| ----------------------- | -------------------------------------- | --------------------------------------------------------------- |
| FTW history             | `nik`                                  | Once, as the initial operator                                   |
| Leaderboard             | `from`, `to`, `unitType`, `department` | Once, on return from the breakdown page (`readBreakdownFilter`) |
| Leaderboard breakdown   | the same                               | Builds its query from them                                      |
| Fleet allocation        | `mode=actual`                          | Initial tab                                                     |
| Fleet allocation detail | `date`, `shift`                        | Checked with a regex and a whitelist before use                 |

None of them **write** filter changes back to the URL. The new `useUrlFilters` would be the first.

### 4.5 Export

| Page           | Placement            | Respects filters? |
| -------------- | -------------------- | ----------------- |
| Attendance     | toolbar (2026-12-02) | yes (JSON body)   |
| Fit to Work    | toolbar (2026-12-02) | yes (JSON body)   |
| Monitoring tap | toolbar right        | date + search     |
| Report         | toolbar              | yes               |
| Employees      | toolbar              | **no**            |
| Unit database  | toolbar              | **no**            |
| Master ×10     | toolbar              | yes (2026-12-02)  |
| Users, Roles   | toolbar (client CSV) | **no**            |

The agreed toolbar puts Export in the right zone and exports the filtered rows. Five pages would change behaviour, so this needs to be said in the PRD when they are rolled out.

---

## 5. Decisions (all open questions closed)

1. ~~**Required filters.**~~ Decided: removing the chip resets the field to its default. See §4.2 (1).
2. ~~**Single day, month and period.**~~ Decided: modes (`range`, `day`, `month`) of the date field. See §4.1.
3. ~~**Single-value server APIs.**~~ Decided (owner, 2026-12-01): the 7 fully server-side pages are **deferred to the backend phase**. They keep their current filters until the API supports the toolbar's operators, then move in one step. The API work is specified in `apps/api/docs/table-filter-api.md`.
4. ~~**Import previews and dialog tables.**~~ Decided: they stay out of the toolbar (§2.20, §3.3).
5. ~~**Card boards (§3.2).**~~ Decided: not in the first rollout. Reconsider after the tables, keeping the Plan board's status segments outside the chips.
