# Table Toolbar: API requirements for the server-filtered pages

The Table Toolbar (`apps/web`, see `apps/web/docs/table-filter-inventory.md`)
offers three filter types, each with its own operators:

| Type         | Operators                                                                                           |
| ------------ | --------------------------------------------------------------------------------------------------- |
| `text`       | berisi (contains), tidak berisi (does not contain), adalah (is), kosong (empty), terisi (not empty) |
| `date-range` | range, one day, one month, kosong, terisi                                                           |
| `multi`      | adalah (any of), bukan (none of)                                                                    |

Seven pages send every filter to the API. Their endpoints today take **one value
per parameter, equality only**. The owner decided on 2026-12-01 that these pages
keep their current filters until the API can answer the toolbar, and then move
in one step. This document is that API work.

Taken from the code on 2026-12-01 (`development` @ `3bb0a7b`).

| Page               | Web                     | List endpoint                | Export endpoint                 |
| ------------------ | ----------------------- | ---------------------------- | ------------------------------- |
| Employees          | `employees.tsx`         | `GET /v1/employees`          | `GET /v1/employees/export`      |
| Unit database      | `database-unit.tsx`     | `GET /v1/units`              | `GET /v1/units/export`          |
| Roster data        | `roster-data.tsx`       | `GET /v1/roster`             | —                               |
| Roster corrections | `roster-correction.tsx` | `GET /v1/roster-corrections` | —                               |
| Tickets            | `tickets.tsx`           | `GET /v1/tickets`            | —                               |
| Monitoring tap     | `monitoring-tap.tsx`    | `GET /v1/monitoring-tap`     | `GET /v1/monitoring-tap/export` |
| Report             | `report.tsx`            | `GET /v1/reports/:kind`      | `GET /v1/reports/:kind/export`  |

---

## 1. Shared convention

Every endpoint below should take its filters in one shape, so that the web side
needs a single serializer and the API a single set of helpers.

### 1.1 Query parameters

| Toolbar filter                    | Query parameters                                     | SQL                                                                                        |
| --------------------------------- | ---------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `multi`, adalah (any of)          | `{field}=a&{field}=b`                                | `col IN (a, b)`                                                                            |
| `multi`, bukan (none of)          | `{field}Not=a&{field}Not=b`                          | `col NOT IN (a, b)`, plus `OR col IS NULL` when the column is nullable                     |
| `multi` / `text`, kosong / terisi | `{field}Empty=true` / `{field}Empty=false`           | `col IS NULL` / `col IS NOT NULL`                                                          |
| Search, berisi                    | `q=…` (as today)                                     | `OR` of `ILIKE '%…%'` over the searched columns                                            |
| Search, tidak berisi              | `qNot=…`                                             | `NOT (` the same `OR` `)`, with `COALESCE(col, '')` so a null column does not drop the row |
| `date-range`, range               | `from=YYYY-MM-DD&to=YYYY-MM-DD`, either end optional | `col >= from AND col <= to`                                                                |
| `date-range`, one day             | `date=YYYY-MM-DD` (as today)                         | `col = date`                                                                               |
| `date-range`, one month           | `month=YYYY-MM` (as today)                           | `col = first day of month`                                                                 |

These rules apply to every parameter:

- **Same field in two operators.** Both conditions are `AND`ed. The toolbar never
  sends that, because one field holds one chip, but the API must not crash on it.
- **Empty means absent.** `{field}=` with an empty string means the parameter is
  absent. This is inconsistent today: most handlers skip a blank string, but on
  an enum parameter (`status`, `shift`, `role`) a blank fails validation with 422. The web avoids both by leaving the key out. The shared builders should
  make the rule explicit.
- **Values are ids or enum literals, never display names.** Elysia parses a
  `t.Array` query from repeated keys **and** from a comma-separated value
  (`?a=x,y`). A department or position name that contains a comma ("PT A, Tbk")
  would split into two values. Ids and enum literals cannot contain a comma.
  This needs a test per endpoint (§4).
- **Bounds.**
  - Arrays: `maxItems` (proposed 50).
  - `q` and `qNot`: `maxLength: 100`, as `integrations.ts` already does.
  - Ids: `format: "uuid"`.
  - Dates: the existing `DATE_PATTERN` / `format: "date"`.
- **Enum arrays.** Build them with `t.Array(t.Union([t.Literal(…)]))`, as
  `schemas.ts` already does for single values. **Do not use
  `t.Optional(t.UnionEnum(…))`**: it injects the first enum value when the field
  is absent (see `apps/api/AGENTS.md`).
- **Two-valued fields need no new parameter.** Shift (day/night), active
  (true/false), FTW (true/false), roster status (aktif/arsip) and ticket role
  (standing/spare) all have two values. The web maps the toolbar to the
  existing single parameter:
  - adalah both → omit the parameter;
  - adalah one → `=that`;
  - bukan one → `=the other`.

  This holds as long as the column is not nullable. Ticket `role` is nullable
  (§2.5), and then the mapping is not exact.

- **Access scope comes first.** Scope (`scopeWhere`, `documentScope`,
  `reportDepartment`, …) stays the first `AND` term. A filter can only narrow
  what the caller may already see. A requested id outside the scope matches
  nothing on list endpoints. For Report, which refuses out-of-scope departments
  with 403 today, see §2.7.

### 1.2 Shared code

| Piece                 | Where (proposed)            | What it does                                                                                                                              |
| --------------------- | --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Query schema builders | `src/routes/list-filter.ts` | `anyOf(t.String({format:"uuid"}))` → `{ x, xNot }` optional arrays, bounded; `emptiness()` → optional boolean; `search()` → `{ q, qNot }` |
| Where builders (pure) | `src/list-filter.ts`        | `inFilter(col, values, notValues, { nullable })`, `emptyFilter(col, flag)`, `searchFilter(cols, q, qNot)` → `SQL \| undefined`            |
| Tests                 | `src/list-filter.test.ts`   | One case per operator, including nulls and the empty-string-is-absent rule                                                                |

Endpoints then spread these into their `t.Object` and `and(...)` instead of
repeating the ternaries each one carries today.

### 1.3 Export follows the list

The toolbar's Export exports **the rows on screen**. Every export endpoint takes
the same query schema as its list, and builds its `where` with the same
function. Reuse the schema object and the where builder, not a copy, so the two
cannot drift.

| Export                      | Today                       | Change                                                                                   |
| --------------------------- | --------------------------- | ---------------------------------------------------------------------------------------- |
| `/v1/employees/export`      | Scope only, ignores filters | Accept the list query. **Behaviour change, agreed (owner, 2026-12-01)**. Done 2026-12-01 |
| `/v1/units/export`          | Everything, ignores filters | Same. **Behaviour change, agreed**. Done 2026-12-01                                      |
| `/v1/monitoring-tap/export` | `date`, `q`                 | Inherits §2.6                                                                            |
| `/v1/reports/:kind/export`  | Same query as the list      | Inherits §2.7                                                                            |
| `/v1/master/:kind/export`   | Everything, ignores filters | The screen's filters (§2.8). Done 2026-12-02                                             |
| `/v1/attendance/export`     | One value per filter (GET)  | `POST`, the toolbar's filters in a JSON body (§2.9). Done 2026-12-02                     |
| `/v1/fit-to-work/export`    | One value per filter (GET)  | Same (§2.9). Done 2026-12-02                                                             |

CSV and PDF exports are a separate piece of work (the toolbar menu offers
Excel, CSV and PDF). They are not specified here.

---

## 2. Per endpoint

Each section lists the toolbar fields the page will show.

- **Required**: fields the page has today. They must work before the page moves.
- **Added**: columns the table already shows that become filterable. The owner
  decided on 2026-12-01 that these are part of this backend phase too.

### 2.1 Employees — `GET /v1/employees`

`src/routes/employees.ts`. Scoped by `scopeWhere` (department or self).

| Today                                            | SQL today                                                            |
| ------------------------------------------------ | -------------------------------------------------------------------- |
| `q`                                              | `ILIKE` over NIK, name, email, company, position and department name |
| `departmentId` (one uuid)                        | `=`                                                                  |
| `status` (one of `aktif`, `standby`, `nonaktif`) | `=`                                                                  |

| Toolbar field | Type / operators           | Parameters                                               | Status   | Notes                                                                              |
| ------------- | -------------------------- | -------------------------------------------------------- | -------- | ---------------------------------------------------------------------------------- |
| Pencarian     | text: berisi, tidak berisi | `q`, **`qNot`**                                          | required |                                                                                    |
| Departemen    | multi: adalah, bukan       | **`departmentId[]`, `departmentIdNot[]`**                | required | `employees.department_id` is `NOT NULL`, so no `kosong`                            |
| Status        | multi: adalah, bukan       | **`status[]`, `statusNot[]`**                            | required | Three values, so the two-value mapping does not apply                              |
| Posisi        | multi                      | `positionId[]`, `positionIdNot[]`                        | added    | Column shown; `position_id` is `NOT NULL` and indexed                              |
| SIMPER        | multi                      | `simperTypeId[]`, `simperTypeIdNot[]`, `simperTypeEmpty` | added    | Column shown; `simper_type_id` is nullable, so it has `kosong`                     |
| Exp. SIMPER   | date: range, open-ended    | `simperExpFrom`, `simperExpTo`                           | added    | 2026-12-02. `employees.simper_exp`; `simperExpTo` alone = expired by then          |
| Kode SIMPER   | multi                      | `simperCodeId[]`, `simperCodeIdNot[]`, `simperCodeEmpty` | added    | 2026-12-02. `EXISTS` over `employee_skills`; "none of" keeps those holding no code |

Export: accept the same query (§1.3).

**Done (2026-12-01).** `EmployeeListQuery` and `employeeListWhere` in
`employees.ts` serve both the list and the export, with the caller's scope as
the first term of both. The list is ordered by `employeeListOrder`: inactive
last, then `updated_at` desc, `created_at` desc, name (2026-12-02); the export
stays in NIK order. The web wraps its one department and one status in
arrays, and changes nothing else yet.

### 2.2 Unit database — `GET /v1/units`

`src/routes/units.ts`. Not scoped by department.

| Today                                            | SQL today                                                                                                            |
| ------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------- |
| `q`                                              | `ILIKE` over code, serial, description, engine brand, and model, brand, class, type, simper code and department name |
| `departmentId` (one uuid, or the literal `none`) | `=`, or `IS NULL` for `none` (`UNASSIGNED`)                                                                          |
| `active` (boolean)                               | `=`                                                                                                                  |
| `ftw` (boolean)                                  | `=`                                                                                                                  |

| Toolbar field                          | Type / operators                         | Parameters                                                                                            | Status   | Notes                                                                                                                                                                                                                                                                   |
| -------------------------------------- | ---------------------------------------- | ----------------------------------------------------------------------------------------------------- | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Pencarian                              | text: berisi, tidak berisi               | `q`, **`qNot`**                                                                                       | required |                                                                                                                                                                                                                                                                         |
| Departemen                             | multi: adalah, bukan, **kosong, terisi** | **`departmentId[]`, `departmentIdNot[]`, `departmentEmpty`**                                          | required | `units.department_id` is nullable. "Aset global perusahaan" becomes `departmentEmpty=true`. Keep `none` working until the web has moved, then drop it                                                                                                                   |
| Status                                 | multi (2 values)                         | `active` (existing)                                                                                   | required | Two-value mapping, so no API change                                                                                                                                                                                                                                     |
| FTW                                    | multi (2 values)                         | `ftw` (existing)                                                                                      | required | Two-value mapping, so no API change                                                                                                                                                                                                                                     |
| Kelas, Jenis, Model, Merk, Kode Simper | multi                                    | `classId[]`, `typeId[]`, `modelId[]`, `brandId[]`, `simperCodeId[]` (each + `Not`; `simperCodeEmpty`) | added    | One toolbar field per column. Class, type, model and brand are `NOT NULL`; `simper_code_id` is nullable. They were removed once in favour of `q` (see the comment on the route); the toolbar brings them back as separate fields, while `q` keeps searching their names |

Export: accept the same query (§1.3).

**Done (2026-12-01).** `UnitListQuery` and `unitListWhere` in `units.ts` serve
both the list and the export. The web moved to the toolbar on 2026-12-01 and
asks for a company-wide asset with `departmentEmpty=true`; the old
`departmentId=none` went with that, and is a 422 now like any other value that
is not a uuid.

### 2.3 Roster data — `GET /v1/roster`

`src/routes/roster.ts`. Scoped by `documentScope`.

| Today                        | SQL today                                                              |
| ---------------------------- | ---------------------------------------------------------------------- |
| `q`                          | `ILIKE` over file name, department name and uploader name              |
| `departmentId` (one uuid)    | `=`                                                                    |
| `month` (`YYYY-MM`)          | `=` first day. A month that does not parse matches nothing, on purpose |
| `status` (`aktif` / `arsip`) | `=`                                                                    |

| Toolbar field | Type / operators           | Parameters                                | Status   | Notes                                                                                                                                                               |
| ------------- | -------------------------- | ----------------------------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Pencarian     | text: berisi, tidak berisi | `q`, **`qNot`**                           | required | The placeholder says "Cari periode / …", but the month is not searched. Either add `to_char(month, 'YYYY-MM')` to the search or drop "periode" from the placeholder |
| Departemen    | multi: adalah, bukan       | **`departmentId[]`, `departmentIdNot[]`** | required | `NOT NULL`                                                                                                                                                          |
| Status        | multi (2 values)           | `status` (existing)                       | required | Two-value mapping                                                                                                                                                   |
| Bulan         | date-range, mode month     | `month` (existing)                        | required | No change                                                                                                                                                           |

**Done (2026-12-01).** `departmentId[]`/`departmentIdNot[]` and `qNot`, after
the scope. The search now reaches the period as `YYYY-MM`, as its placeholder
promised. The web wraps its one department id in an array.

**One document's grid — `GET /v1/roster/:id/days`** (2026-12-02): `qNot`
beside `q` (NIK and name), through the shared `search()` schema, so `q` is
capped at 100 characters like every other list. `from`/`to` are unchanged.

### 2.4 Roster corrections — `GET /v1/roster-corrections`

`src/routes/roster-corrections.ts`. Scoped by `scopeOf`. Paged by the API:
`page`/`pageSize` (default 25, at most 200), answered as
`{ rows, total, page, pageSize }`, newest first.

| Today                         | SQL today                    |
| ----------------------------- | ---------------------------- |
| `q`                           | `ILIKE` over NIK and name    |
| `from`, `to` (optional dates) | `>=` / `<=`, either end open |

| Toolbar field | Type / operators                  | Parameters                            | Status   | Notes                                |
| ------------- | --------------------------------- | ------------------------------------- | -------- | ------------------------------------ |
| Pencarian     | text: berisi, tidak berisi        | `q`, **`qNot`**                       | required |                                      |
| Tanggal       | date-range, open-ended            | `from`, `to` (existing)               | required | No change                            |
| Departemen    | multi                             | `departmentId[]`, `departmentIdNot[]` | added    | Column shown                         |
| Status        | multi (2 values: aktif / dicabut) | `revoked` (boolean)                   | added    | `revoked_at IS NULL` / `IS NOT NULL` |
| Roster        | multi (roster codes)              | `toCode[]`, `toCodeNot[]`             | added    | Column shown                         |

**Fixed (2026-12-01):** the list used to stop at the newest 500 rows without
saying so, and a single month (November 2026: 712) is more than that. It is now
paged by the API as `GET /v1/roster` is (owner's choice over a `truncated`
flag), with `id` as the last sort key so rows created together keep their place
between pages. The web pages through it.

**Filters done (2026-12-01).** `qNot`, `departmentId[]`/`departmentIdNot[]`,
`revoked` and `toCode[]`/`toCodeNot[]`, after the scope; `total` counts what
they match. The web sends none of them yet.

### 2.5 Tickets — `GET /v1/tickets`

`src/routes/tickets.ts`. Paged by the API (`page`, `pageSize`, `total`) since
2026-12-01; it used to cut the day at 500 rows, and 50 of 59 days in the
register held more (up to 1,222). The status counts are of the whole filtered
set. Refetched every 10 s.

| Today                                   | SQL today                                                            |
| --------------------------------------- | -------------------------------------------------------------------- |
| `date` (defaults to the site's day)     | `=`                                                                  |
| `q`                                     | `ILIKE` over NIK and employee name                                   |
| `department` (**a name**)               | `departments.name =`                                                 |
| `role` (`standing` / `spare`)           | `fields->>'role' =`. Tickets from before the field existed have none |
| `shift` (`day` / `night`)               | `=`                                                                  |
| `status` (`printed` / `failed` / `dry`) | `=`                                                                  |

The response also carries `departments: string[]`, the whole day's departments,
as the option list.

| Toolbar field | Type / operators             | Parameters                                                   | Status   | Notes                                                                                                                                                                                   |
| ------------- | ---------------------------- | ------------------------------------------------------------ | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Tanggal       | date-range, mode day         | `date` (existing)                                            | required | Required field. Removing the chip resets it to today (web side)                                                                                                                         |
| Pencarian     | text: berisi, tidak berisi   | `q`, **`qNot`**                                              | required |                                                                                                                                                                                         |
| Departemen    | multi: adalah, bukan, kosong | **`departmentId[]`, `departmentIdNot[]`, `departmentEmpty`** | required | **Switch from name to id** (§1.1 comma rule). `departments` in the response becomes `{ id, name }[]`. `departmentEmpty` covers tickets whose NIK has no employee row (left join → null) |
| Jenis (role)  | multi: adalah, bukan         | **`role[]`, `roleNot[]`**, or `roleEmpty`                    | required | Two values, but nullable: "bukan Tetap" must decide whether pre-field tickets count. Arrays keep that explicit                                                                          |
| Shift         | multi (2 values)             | `shift` (existing)                                           | required | Two-value mapping                                                                                                                                                                       |
| Status        | multi: adalah, bukan         | **`status[]`, `statusNot[]`**                                | required | Three values                                                                                                                                                                            |
| Unit          | text: berisi, adalah, kosong | `unit`, `unitIs`, `unitEmpty`                                | added    | The unit code lives in `fields->'seat'->>'unit'`; a spare's slip has no seat, so `kosong` finds the spares' slips                                                                       |
| Printer       | multi: adalah, bukan, kosong | `printerId[]`, `printerIdNot[]`, `printerEmpty`              | added    | `tickets.printer_id` is nullable                                                                                                                                                        |

**Fixed (2026-12-01):** the default `date` was the UTC date, which on a WITA
server is yesterday from 00:00 to 08:00. It is now `localDate()`, the site's day,
on Tickets and on all three Monitoring tap reads (list, devices, export). A
blank `date` takes the default too.

**Done (2026-12-01).** `TicketListQuery` and `ticketListWhere` in `tickets.ts`.
`role` keeps the pre-field slips under "none of" (`roleEmpty=false` leaves them
out); `unitIs` is a case-insensitive literal match. The `department` name
parameter is gone: the web moved to `departmentId` in the same change, because
`departments` changed shape, and nothing else calls the endpoint.

### 2.6 Monitoring tap — `GET /v1/monitoring-tap` and `/export`

`src/routes/monitoring-tap.ts`, `tapsOn(date, q)`. Paged by the API (`page`,
`pageSize`, `total`) since 2026-12-01; it used to cut the day at 500 rows, and
every day in the register held more (about 3,000 on average). The export
ignores the page and writes every filtered tap.

| Today                               | How it filters today                                          |
| ----------------------------------- | ------------------------------------------------------------- |
| `date` (defaults to the site's day) | SQL: `at` within the day                                      |
| `q`                                 | SQL, before the page is cut: NIK, employee name, machine name |

**Fixed (2026-12-01):** `q` used to filter the newest 500 taps of the day in
JavaScript, so on a muster morning somebody who tapped early was not found. It
is now in the SQL `where` (`searchFilter`), before `.limit()`, and the export
shares `tapsOn`.

| Toolbar field | Type / operators           | Parameters                                               | Status   | Notes                                    |
| ------------- | -------------------------- | -------------------------------------------------------- | -------- | ---------------------------------------- |
| Tanggal       | date-range, mode day       | `date` (existing)                                        | required | Defaults to the site's day               |
| Pencarian     | text: berisi, tidak berisi | `q` (moved to SQL), **`qNot`**                           | required |                                          |
| Departemen    | multi                      | `departmentId[]`, `departmentIdNot[]`, `departmentEmpty` | added    | Column shown; null for an unknown NIK    |
| Arah          | multi (2 values: in / out) | `direction`                                              | added    | Two-value mapping                        |
| Mesin         | multi                      | `ip[]`, `ipNot[]`                                        | added    | Column shown. The machine is keyed by IP |

The summary counts (`taps`, `people`, `machines`) are deliberately for the whole
day and ignore the search. Keep that.

**Done (2026-12-01).** `TapListQuery` serves the list and the export through
`tapsOn`. The machine is asked for by address (`ip[]`, `format: "ipv4"`); the
direction is the two-value `direction`; the headline still counts the whole
day.

### 2.7 Report — `GET /v1/reports/:kind` and `/export`

`src/routes/reports.ts`, data from `src/report-data.ts`. The rows are computed
per date and shift (`vacantSeats`, `boardAudit`, `inductionHolders`), not
selected from one table.

| Today                                                   | How it filters today                                                                           |
| ------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `date` (required, except Induction which is today only) | Input to the computation                                                                       |
| `shift` (required, except Induction)                    | Input to the computation                                                                       |
| `department` (one uuid)                                 | Checked against scope by `reportDepartment` (403 outside), then SQL `=` inside the computation |
| `position` (one name, Final validation only)            | Applied to the computed rows                                                                   |

| Toolbar field | Type / operators     | Parameters                            | Status   | Notes                                                                                                                                                                                   |
| ------------- | -------------------- | ------------------------------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Tanggal       | date-range, mode day | `date` (existing)                     | required | Required. Disabled for Induction                                                                                                                                                        |
| Shift         | single, required     | `shift` (existing)                    | required | No "all", by design: a report is one shift. Removing the chip resets it to the current shift (web side)                                                                                 |
| Departemen    | multi: adalah, bukan | **`department[]`, `departmentNot[]`** | required | Scope rule below. `vacantSeats`, `boardAudit`, `loadInductionReport` take a list (`inArray`) instead of one id                                                                          |
| Posisi        | multi: adalah, bukan | **`position[]`, `positionNot[]`**     | required | Final validation only. Today a **name**. Either switch to position ids, or keep names and test the comma rule (§1.1). Position names do not contain commas today, but nothing stops one |

**Scope with several departments.** Today `reportDepartment` refuses an
out-of-scope department with 403, and narrows a department-scoped caller to
their own department. With a list:

- **Site-wide caller:** any ids.
- **Department-scoped caller:** keep the 403 for any id outside their
  department. The web locks the field to their department anyway, so a 403
  means a hand-written URL.

The report header and workbook print **one** department name today
(`department?.name`). **Decided (owner, 2026-12-01):** with several, print every
name joined with `, ` (comma and space), in the order of the department list,
e.g. `Mining, HSE, Plant`. This applies to both the on-screen header and the
workbook. The file name stays `{kind}-{date}-{shift}.xlsx`, which has no
department part today. With "bukan" (`departmentNot[]`), the header names the
departments the report **does** include, not the ones excluded. With no
department filter it stays as today (all departments).

**Done (2026-12-01).** `reportDepartments` resolves `department[]` and
`departmentNot[]` against scope (the single-id `reportDepartment` that
Peringkat Operator uses now wraps it), and the response carries
`departments: {id, name}[] | null` in place of `department`. "Bukan" alone
names every other department, so the rows are exactly those departments': a
unit or person with no department is not on a sheet headed with names. A
department-scoped caller who refuses their own department gets an empty
report. An id naming no department is a 422 in either list. The position is
asked for **by id** (`position[]`, `positionNot[]`): six position names in
the register hold a comma, and Elysia splits an array value on it even when
encoded (`%2C`). `positions` is now `{id, name, department}[]`, and the web
picker adds the department to a name two departments share.

### 2.8 Master catalogues — `GET /v1/master/:kind/export`

`src/routes/master.ts`. Not a server-filtered page: the list
(`GET /v1/master/:kind`) still returns the whole catalogue, and the screen
filters it in the browser (`components/menus/master-filter.ts`). Only the
export narrows here, so the file is the rows on screen (§1.3).

| Toolbar field | Type / operators           | Parameters                    | Catalogues          | Notes                                                                                                                        |
| ------------- | -------------------------- | ----------------------------- | ------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| Pencarian     | text: berisi, tidak berisi | `q`, `qNot`                   | all                 | Name, description, code, and the owner as the screen labels it: a department's company name, a position's `UDU / DEPARTEMEN` |
| Owner         | multi: adalah, bukan       | `parentId[]`, `parentIdNot[]` | departemen, jabatan | The company of a department, the department of a position. `NOT NULL`, so no `kosong`                                        |
| Jenis Alat    | multi: adalah, bukan       | `unitKind[]`, `unitKindNot[]` | jenis-unit          | Enum literals (`UNIT_KINDS`)                                                                                                 |
| Alokasi Fleet | multi (2 values)           | `fleet`                       | jabatan             | Two-value mapping                                                                                                            |
| Status        | multi (2 values)           | `active`                      | all                 | Two-value mapping                                                                                                            |

One schema (`MasterListQuery`) for every kind: a parameter the kind has no
column for is ignored, as the screen never offers it there. The equipment kind
and the fleet flag are not searched; they have fields of their own.

**Done (2026-12-02).** `MasterListQuery` and `catalogueWhere`. The export used
to write the whole catalogue whatever the screen showed; with no parameter it
still does, so a re-import of an untouched export reads as unchanged.

### 2.9 Attendance and Fit to Work — `POST /v1/attendance/export`, `POST /v1/fit-to-work/export`

`src/routes/ingest-sync.ts`. Not server-filtered pages: the lists take only
`from` and `to`, and the screens filter the rest in the browser
(`components/menus/readiness-filters.ts`). Only the export narrows here, so
the file is the rows on screen (§1.3), through `readiness-export-filter.ts`,
which repeats the web's predicates on the rows the caller's scope already
allows.

**A JSON body, not a query.** Company and department are the names the rows
carry (savera's text on FTW), not ids, and two of the site's fourteen
department names hold a comma that a query array would split (§1.1). The
body uses the same names: `x`, `xNot`, `xEmpty`, `q`, `qNot`.

| Field      | Parameters                                           | Attendance | FTW | Notes                                             |
| ---------- | ---------------------------------------------------- | :--------: | :-: | ------------------------------------------------- |
| Range      | `from`, `to`                                         |    yes     | yes | Required, at most 62 days                         |
| Pencarian  | `q`, `qNot`                                          |    yes     | yes | Name and NIK, each on its own                     |
| Company    | `company[]`, `companyNot[]`, `companyEmpty`          |    yes     | yes | Names, at most 200 characters                     |
| Department | `department[]`, `departmentNot[]`, `departmentEmpty` |    yes     | yes | Names                                             |
| Roster     | `roster[]`, `rosterNot[]`, `rosterEmpty`             |    yes     |  —  | `D`, `N`                                          |
| Status     | `status[]`, `statusNot[]`                            |    yes     |  —  | `no-tap`, `mismatch`, `late`, `on-time` (derived) |
| Shift      | `shift[]`, `shiftNot[]`                              |     —      | yes | `1`, `2`: the upload half (`ftwHalfOf`)           |
| Category   | `category[]`, `categoryNot[]`                        |     —      | yes | `fit`, `istirahat`, `tidak`, `belum`, `late`      |

"None of" keeps a row with no value; a filter cannot reach outside the scope,
since it only narrows the scoped rows (`ingest-scope.test.ts`).

**Done (2026-12-02).**

---

## 3. Order of work

1. ~~Write `list-filter.ts`, the pure where builders, and their tests.~~ Done
   2026-12-01 (`8c7dfa8`).
2. ~~Make the fixes that stand on their own.~~ Done 2026-12-01, one `fix(api):`
   commit each:
   - Monitoring tap search before the limit (§2.6).
   - Local-day default for `date` on Tickets and Monitoring tap (§2.5).
   - Roster corrections paged by the API instead of cut at 500 (§2.4).
3. ~~Move each endpoint to the shared schema and builders.~~ Done 2026-12-01. Add the required and
   the added parameters, and keep every existing parameter working, so the current
   web keeps running unchanged. Order:
   - ~~Units (has the `kosong` case);~~ done 2026-12-01, export included;
   - ~~Employees;~~ done 2026-12-01, export included;
   - ~~Roster;~~ done 2026-12-01;
   - ~~Roster corrections;~~ done 2026-12-01;
   - ~~Tickets (id switch);~~ done 2026-12-01, the name parameter dropped with it;
   - ~~Monitoring tap;~~ done 2026-12-01, export included;
   - ~~Report (scope and the header rule);~~ done 2026-12-01, positions by id.
4. ~~Make the exports accept the list query (§1.3). Record the change for
   Employees and Units in `docs/prd.md`.~~ Done 2026-12-01, with each endpoint
   in step 3.
5. ~~Web: move the seven pages to the toolbar.~~ Done 2026-12-02, one
   commit per page (Unit database, Employees, Roster data, Roster
   corrections, Tickets, Monitoring tap, Report). Then drop the API's `none`
   sentinel once nothing sends it (dropped 2026-12-01, after Unit database
   moved). (Tickets' `department` name parameter went with the Tickets
   change.) The web caps a filter at the API's limits: 100 characters of
   text and 50 choices.
6. ~~Docs: `apps/api/docs/architecture.md` (the filter convention), `docs/prd.md`
   (the export change, and the Report header rule), and `docs/domain-map.md`
   for the Tickets endpoint change.~~ Done 2026-12-01; the convention is also
   rule 8 in `rules.md`.
7. ~~`database-reviewer` on the `IN`/`NOT IN` queries.~~ Done 2026-12-02. The
   SQL held (NULLs kept by "none of", no `IN ()`, wildcards escaped, scope
   ANDed first, count and page on one where). Not every filtered id column was
   indexed: migration `0068` adds `tickets_printer_id_idx`,
   `units_department_id_idx`, `units_model_id_idx`, `units_simper_code_id_idx`
   and `employees_simper_type_id_idx`. The review also found Tiket and
   Monitoring tap unscoped; they now follow the caller's scope (owner,
   2026-12-02, `docs/prd.md`).

## 4. Tests each endpoint needs

- Each operator alone: any of, none of, empty, not empty, contains, does not
  contain.
- `bukan` on a nullable column keeps the null rows.
- `qNot` keeps rows whose searched columns are null.
- An empty-string parameter behaves as absent.
- An array given as repeated keys and as one comma-separated value both parse.
  This pins Elysia's behaviour, which §1.1 relies on.
- Over `maxItems`, a bad uuid, or a bad date → 422 (Elysia validation), not 500.
- A department-scoped caller cannot widen their view with `departmentId[]`.
  Employees, Roster and Roster corrections already have scope tests to extend
  (`employees-scope.test.ts`, …).
- The export returns the same rows as the list for the same query.

## 5. Decisions (owner, 2026-12-01)

1. **Employees and Units exports** follow the filters, like every other export
   (§1.3).
2. **Report with several departments** prints every name joined with `, `
   (§2.7).
3. **Added fields** are part of this backend phase, not a later one (§2).
