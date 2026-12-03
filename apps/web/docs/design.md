# Design system

Shadcn philosophy, vendored: owned code in `components/ui/`, not an npm
library. Compound components, cva variants, `cn()` merging, design tokens.
**No Radix or any headless UI library** — every primitive is hand-rolled.

## The 28 components (`components/ui/`)

async-select, avatar, badge, button, calendar, checkbox, depth-scene, dialog,
drawer, drop-menu, dropzone, field, filter-editor, input, logo, logo-3d,
pagination, panel, progress, search-input, segmented, skeleton,
stat-card, state-box, table, table-skeleton, table-toolbar, toast.

Compound shapes to imitate:

- `Dialog / DialogIcon / DialogTitle / DialogBody / DialogActions`
- `Panel / Toolbar / ToolbarTitle / ToolbarGroup / PanelFoot / SectionTitle / PageTitle`
- `Table / TableHeader / TableHead / TableBody / TableRow / TableCell / NameCell / IOCell`
- `Drawer / DrawerClose / Timeline / TimelineItem`
- `DropMenuWrap / DropMenu / DropMenuItem / DropMenuRadio / DropMenuHeading`
- `TableToolbar / ToolbarFilters / ToolbarActions / ToolbarExport`
  (`ToolbarFilters` uses `FilterEditor` and `Calendar` for its popovers)

One file per component, sub-components together, a single named-export
statement at the bottom. Variants via cva (see `button.tsx`, `badge.tsx`).

## Picking one value: `AsyncSelect`

Every single-value pick is `AsyncSelect` (`async-select.tsx`); there is no
native `<select>`, and ESLint refuses one. Give it the list one of three ways:

- `options` — a list already on the page, filtered in place.
- `groups` — headed groups in place of `<optgroup>`; loose `options`, if any,
  sit above them (e.g. "(tanpa angkutan)" over the bus groups).
- `load(search)` — options fetched from the server as the user types.

The search box shows only past seven options (`SEARCH_MIN_OPTIONS`) or for
`load`; `searchable` forces it either way. An optional pick keeps its blank as
an option (`EMPTY_OPTION`, "—"); a required one uses `placeholder` instead.
The panel renders into `<body>` at a fixed position, so a Drawer, a table or a
glass panel cannot clip it, and it opens upward when there is no room below.
It is at least as wide as its control and grows with its longest label up to
400px (`POP_MAX_W`), as a native list did; near the right edge it grows
leftward from the control's right side.
Esc closes the panel only, not the Dialog or DropMenu around it. The list logic
is pure and tested in `async-select-options.ts`.

## Tokens (`app/globals.css`, dark + light blocks — always both)

| Group     | Tokens (prefix)                                                            | Use for                        |
| --------- | -------------------------------------------------------------------------- | ------------------------------ |
| Core      | `--color-bg/-primary/-accent/-secondary/-success/-warning/-danger/-link`   | Base palette                   |
| Text      | `--text-*`, `--color-on-cta`, `--color-danger-text`                        | Foreground                     |
| Surfaces  | `--fill-subtle/-input/-hover/-hover-strong`, `--overlay-fill`, `--glass-*` | Backgrounds, inputs, overlays  |
| Lines     | `--divider`, `--border-input`, `--border-btn-secondary`                    | Borders                        |
| Badges    | `--badge-{success,warning,danger,info,neutral}-{fill,text,border}`         | Status badges                  |
| Gradients | `--gradient-{cta,cta-hover,nav-active,thead,auth,admin,kiosk,logo}`        | CTAs, nav, table heads, shells |
| Effects   | `--glow-cta`, `--glow-pill`, `--inset-glow`, `--blob-blue`, `--blob-cyan`  | Accents                        |
| Radius    | `--radius-{card,chip,control,icon}`                                        | The whole radius scale         |
| Motion    | `--animate-{pop-in,rise-in,rot,shimmer,toast-in}`                          | Keyframed animation            |
| Fonts     | `--font-sans`, `--font-mono`                                               | Typography                     |

Consumption in className: `text-(--text-primary)`, `bg-(--fill-subtle)`,
`border-(--divider)`. Arbitrary hex is an ESLint error. The only literal
color allowed anywhere is the cyan brand-glow `rgba(0,212,255,…)` family —
reuse those exact values when matching that accent.

Missing a color? Add a token to **both** dark and light blocks in
`globals.css`, then consume it. Never inline.

## Layout patterns

- Menu pages compose `Panel`/`Toolbar`/`Table` (list pages) or
  `Panel`+`Field` forms; skeletons (`skeleton`, `table-skeleton`) during
  query loading, `state-box` for empty/error states, `toast` for outcomes.
- List filters: `TableToolbar` (see "Table Toolbar" in `DESIGN.md`) with
  the field model in `lib/table-filter.ts` and the URL sync in
  `lib/use-url-filters.ts`. The tables still to move, and the API work some
  of them wait on, are listed in `table-filter-inventory.md`.
- View switches (a `Segmented` that picks which table is shown) sit in the
  `PageTitle`, right of the title, not in the toolbar: Unit No-Operator
  (Plan / Actual) and Monitoring Tap (Tap mentah / Perangkat / Live).
- Icons: lucide-react only.
- Display walls (`app/display/*`) are dark-only (`data-theme="dark"` on the
  shell), so tokens there always resolve to their dark values. A fleet wall's
  unit card has two layouts per screen — Overlay and Identity —
  sharing one details component (`CardDetails` in `app/display/fleet`); see
  "A fleet wall chooses its card layout" in `docs/prd.md`.
- The shell (sidebar/topbar) is themed via the gradient tokens — per-role
  looks come from tokens, not per-role component forks.
