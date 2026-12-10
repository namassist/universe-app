# List filters are field/operator pills, written in one grammar the URL and the API share

Every list screen filters the same way, so an admin moving between screens meets one pattern. A search box sits first; beside it **+ Tambah filter** opens a menu of fields: by default one per table column (in column order), then a **Lainnya** section for fields the table does not show. Choosing a field opens an editor (operator, value, Terapkan), and an applied filter becomes a pill that reopens the editor or is removed with its ×, with **Hapus semua** at the end of the pill row. Different fields combine with AND; each field is used at most once. The `/employees` register is the pilot (2026-12-10); other lists adopt the pattern when they migrate to server paging (ADR-0012), one list per change.

- **Filters run on the server.** A screen adopts this pattern only together with server paging, because a filter has to describe the same set as the page and the total.
- **One grammar.** Each field is one query parameter whose value is `operator.value`, under the same name in the URL and the API (`department=in.<id>,<id>`, `name=contains.budi`, `simperExp=expired`). One parser in `packages/contracts` serves the browser, the server prefetch and the API. A malformed or unknown parameter is ignored, as ADR-0012 already reads every malformed value as its default. The old `departmentId`/`status` parameters are not translated.
- **Operators by field type.** Text: contains, does not contain, equals. Choice: any of, none of (plus empty / not empty where the column is nullable). Set (several values per row, such as SIMPER codes): has any of, has all of, has none of, has none. Date: one day or a range from a calendar, plus relative presets (such as "already expired" or "expires within N days") stored relative, so a link opened tomorrow still means today's answer.
- **Placement.** Actions that create or change data (add, import) live in the page title; actions over the rows on screen (export, bulk actions) sit at the right end of the search row. Export follows the active search and filters.

## Considered Options

- **Faceted buttons** (one checkbox popover per field, always visible): fewer clicks and every criterion in view, but a row holds five or six at most, and there is no negation. Rejected by the owner in favour of the builder, which grows with the table's columns.
- **Native date inputs for ranges**: cheaper, but the owner chose a two-month calendar with presets on its left.
