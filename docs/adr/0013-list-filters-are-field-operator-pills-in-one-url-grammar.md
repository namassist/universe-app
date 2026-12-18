# List filters are field/operator pills, written in one grammar the URL and the API share

Every list screen filters the same way, so an admin moving between screens meets one pattern. A search box sits first; beside it **+ Tambah filter** opens a menu of fields: the columns that earn a filter (in column order), then a **Lainnya** section for fields the table does not show. Choosing a field opens an editor (operator, value, Terapkan), and an applied filter becomes a pill that reopens the editor or is removed with its ×, with **Hapus semua** at the end of the pill row. Different fields combine with AND; each field is used at most once. The `/employees` register is the pilot (2026-12-10); other lists adopt the pattern when they migrate to server paging (ADR-0012), one list per change.

- **What earns a filter.** A column becomes a filter field only if the filter can do something the search box cannot: pick from a closed list, pick several values, exclude a value, pick a date or range, or find the empty. Identity columns (a person's name and NIK, a unit's code) are free text the search already matches, so they own no filter and are found through the search. This was decided on the register (owner, 2026-12-10): Nama and NIK first shipped as text fields beside a search box that reached the same columns, which showed one question asked in two places. The text type and the `name`/`nik` parameters stay in the grammar and the API: a list with a text column its search does not reach declares it as a text field (in **Lainnya**), and a list whose identity column its search does not reach widens the search first. Each list decides which of its columns qualify; the menu is not a mechanical copy of the columns.
- **Filters run on the server.** A screen adopts this pattern only together with server paging, because a filter has to describe the same set as the page and the total.
- **One grammar.** Each field is one query parameter whose value is `operator.value`, under the same name in the URL and the API (`department=in.<id>,<id>`, `name=contains.budi`, `simperExp=expired`). One parser in `packages/contracts` serves the browser, the server prefetch and the API. A malformed or unknown parameter is ignored, as ADR-0012 already reads every malformed value as its default. The old `departmentId`/`status` parameters are not translated.
- **Operators by field type.** Text: contains, does not contain, equals. Choice: any of, none of (plus empty / not empty where the column is nullable). Set (several values per row, such as SIMPER codes): has any of, has all of, has none of, has none. Date: one day or a range from a calendar, plus relative presets (such as "already expired" or "expires within N days") stored relative, so a link opened tomorrow still means today's answer.
- **Placement.** Actions that create or change data (add, import) live in the page title; actions over the rows on screen (export, bulk actions) sit at the right end of the search row. Export follows the active search and filters.

## Amendment 2026-12-14: past presets, fields with a default, a maximum range

Monitoring FTW (spec #166, ticket #167) needs filters the expiry lists never did. The grammar learns four things; every existing list parses exactly as before.

- **Past date presets.** Value-less presets relative to today: `today`, `yesterday`, `last.7` and `last.30` (the last N days, today included). Like the expiry presets they are stored relative and never resolved to dates by the grammar; the API resolves them against the site's clock.
- **A preset list per field.** A date field declares which presets it offers. A preset it does not declare is malformed and falls back to the field's default (or is dropped). A field that declares none keeps the expiry presets (`expired`, `within.7/30/60`, `empty`), so `simperExp` is unchanged.
- **A field with a default.** A field may declare a default that applies when its parameter is absent, and the default may be relative (`today`, or `in.now` for a choice the API resolves). Such a field is always applied: the pill builder always shows it, never offers it in the menu, and its × resets it to the default instead of removing it. It also accepts the explicit value `all`, meaning "no narrowing", which is how a reader removes a default that would otherwise come back; `all` is malformed on a field without a default. A filter at its default is not written to the URL, `all` is.
- **A maximum range.** A date field may declare a longest `between` in days (both ends counted). A longer range is malformed in the grammar and the date editor refuses it with a message, so a link or a hand-edited URL cannot ask for it. A field with a maximum range does not accept `all`: it would be unbounded.

## Considered Options

- **Faceted buttons** (one checkbox popover per field, always visible): fewer clicks and every criterion in view, but a row holds five or six at most, and there is no negation. Rejected by the owner in favour of the builder, which grows with the table's columns.
- **Native date inputs for ranges**: cheaper, but the owner chose a two-month calendar with presets on its left.

## Amendment 2026-12-16: a required, single-value field

Laporan (spec #214, ticket #215) shows one board: one day and one shift. Its Tanggal and Shift can be neither removed, widened nor multiplied, so the grammar learns two declarations. Each is opt-in per field; every existing field parses exactly as before.

- **Required** (`required`). A field with a default that does not accept `all`: `all` is malformed and falls back to the default. The pill builder treats it as any field with a default (always shown, never in the menu, × resets it), and never reads it as "Semua".
- **Single-valued choice** (`single`). Exactly one value, with `in`. `notin`, several values, `empty` and `notempty` are malformed and fall back to the default, or are dropped without one. The editor is a radio instead of a checklist, with no operator to pick, and the pill names the value without an operator.
- **Single-valued date** (`single`). `on` and the field's declared presets. `between` is malformed, even over one day. The editor is a calendar that picks one day.

## Amendment 2026-12-16: the report refuses an out-of-scope department

On every other list a department-scoped caller's Departemen filter narrows inside their scope: whatever it names, the query keeps their own department's rows, so naming another one leaves an empty list. Laporan (spec #214, ticket #218) does not: a `department` parameter naming any department but the caller's own, under `in` or `notin` (`notin` their own included), is a **403**, on the screen's list and on the workbook as on the phone's `GET /v1/reports/:kind`.

- A report is read as a statement about a whole shift. An empty sheet, on screen or printed under the caller's own heading, reads as "nobody is without a unit" or "nobody missed the finger", which is the wrong answer to a question the caller was not allowed to ask. A refusal cannot be read that way.
- The phone's route has refused since the reports shipped. One rule for the three routes means they cannot name a different outcome for one operator.
- An id that names no department stays a 422 (`department_not_found`) for a site-wide role. A scoped role gets the 403 for it too.

The grammar is unchanged: a malformed value is still no filter, so it cannot widen a scoped caller's rows.

## Amendment 2026-12-17: on the leaderboard, Departemen defines the set

On every other list a Departemen filter narrows a set whose order does not depend on it. On Peringkat Operator (spec #228, ticket #231) it defines the set being ranked: operators are ranked among the chosen departments, over the ledger rows copied to those departments.

- A narrowing filter would give one operator two ranks for one question: one from a site-wide manager who picks department X, another from X's own scoped manager.
- The **403** on an out-of-scope department, recorded above for Laporan, applies to the leaderboard and to Rincian Poin too, under `in` or `notin`. An empty leaderboard under the caller's own heading reads as "nobody earned points".
- One server rule answers for both (`reportDepartments`): a 422 (`department_not_found`) for an unknown id from a site-wide role, a 403 from a scoped one.
- **Placement** (note, 2026-12-17). This ADR puts **+ Tambah filter** and its pills beside the search box. On Peringkat Operator they sit in the page header beside the period, away from the search: Departemen chooses the leaderboard, so it sits above the podium with the other choice of what is read, while the search only narrows rows and stays on the table below. The pill builder and the grammar are the shared ones; no other list moves its pills.

The grammar is unchanged.

## Amendment 2026-12-18: the reference's filter shape wins

Spec #248 adopts the reference's `filter[key]=value` in place of the `operator.value` grammar set here. The text above stays as the record of the pilot; from now on the reference wins, and the code follows in the refactor (#247), with `apps/web`, in one release. The pill UI and the choice of which columns earn a filter are untouched by this note.

## Amendment 2026-12-18: the operators survive inside `filter[key]` (#262)

The amendment above replaced the parameter name, not what a filter can say. The grill of #262 settled that the value keeps this record's grammar: `filter[department]=notin.<id>,<id>`, `filter[simperExp]=within.30`, `filter[simperCategory]=empty`. Every operator, preset, default, `all`, `required` and `single` stands, so no pill loses a choice. The screen's field declaration in `packages/contracts` is the one the API's allow-list is derived from, so the pills, the API and its documentation cannot name different fields.

The one change is the API's answer to a malformed filter: an unknown key or a value its field cannot read is a 400, where this record had it ignored. The browser's reading is unchanged: it still drops what it cannot read before a request is sent.
