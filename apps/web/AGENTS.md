<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` before writing any code. Heed deprecation notices.

<!-- END:nextjs-agent-rules -->

# Frontend architecture — shadcn-style compound components

This app follows the **shadcn philosophy**: the design system is **vendored
into the repo** (owned code, not an npm library), composed of **compound
components**, styled through **design tokens**, with variants via **cva** and
class merging via **`cn()`** (`lib/utils.ts` = clsx + tailwind-merge). The one
deliberate difference from stock shadcn: there are **no Radix primitives** —
every component is hand-rolled. Do not add Radix (or any headless UI library);
extend the existing components instead.

## Layers (dependency flows downward only)

| Layer         | Path                        | Role                                                                                                                                                                                                                                                       |
| ------------- | --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Routes        | `app/(app)/{menu}/page.tsx` | Thin wrappers — set `metadata`, render a menu component, and may prefetch its first data (ADR-0012). New prefetches go through a `lib/` helper that reuses the menu's query options, like `lib/employees-prefetch.ts`; older routes still prefetch inline. |
| Pages         | `components/menus/*`        | One component per menu/sub-page. Owns local state, fetches through `lib/queries`. Registered in `menus/registry.tsx`.                                                                                                                                      |
| Shell         | `components/layout/*`       | Sidebar, topbar, role shell. Filtered by `lib/access.ts` — never hardcode per-role UI here.                                                                                                                                                                |
| Design system | `components/ui/*`           | Vendored compound components. **Backend/data-agnostic — never import from `menus/`, `lib/access`, or data modules.** ESLint enforces it.                                                                                                                   |
| Contexts      | `components/providers/*`    | Theme, i18n, toast, role. No data stores.                                                                                                                                                                                                                  |
| Data & rules  | `lib/*`                     | `api.ts`, `queries/*`, `access.ts` (re-export from contracts), `nav.ts`, `i18n/`. Full map: `docs/architecture.md`.                                                                                                                                        |

Compound examples already in the system — follow this shape:
`Dialog/DialogIcon/DialogTitle/DialogBody/DialogActions`,
`Panel/Toolbar/ToolbarTitle/ToolbarGroup/PanelFoot/SectionTitle/PageTitle`,
`Table/TableHeader/TableHead/TableBody/TableRow/TableCell/NameCell/IOCell`,
`Drawer/DrawerClose/Timeline/TimelineItem`,
`DropMenuWrap/DropMenu/DropMenuItem/DropMenuRadio/DropMenuHeading`.

## Component rules (mandatory)

1. **Check before you create.** Before writing ANY new component, read
   `components/ui/` first. If a component with a similar role exists, you MUST
   NOT create a duplicate — extend the existing one with a **variant** (a cva
   variant like `button.tsx`/`badge.tsx`, or a prop) instead. A new component
   is only justified when nothing in the existing ones covers the role even
   with a new variant.
2. **New components must match the existing architecture.** Compound
   sub-components in one file with a single named-export statement at the
   bottom, `cn()` for every className merge, cva when the component has visual
   variants, props typed inline, `"use client"` only when state/effects are
   needed. Place it in the correct layer (see table) — page-specific pieces
   live next to their menu component, not in `ui/`.
3. **No hardcoded colors — tokens only.** Every color comes from a CSS
   variable defined in `app/globals.css`, consumed as `text-(--text-primary)`,
   `bg-(--fill-subtle)`, `border-(--divider)`, badge tokens, etc. If a color
   you need does not exist, **add a token to `globals.css` (both dark and light
   blocks)** — never inline it. The rule allows the cyan brand-glow
   `rgba(0,212,255,…)` literals; every other literal (`bg-[#fff]`,
   `shadow-[…rgba(…)]`) is an ESLint error (`eslint/no-colour-literal.mjs`)
   unless it is on the `COLOUR_EXCEPTIONS` list in `eslint.config.mjs`, which
   only shrinks. Details: `docs/rules.md` #5.
4. **Every page change gives feedback.** A route whose shape differs from a
   table adds its own `loading.tsx` beside its `page.tsx`; a button that
   changes page navigates through `useNavigation()` and passes its state to
   `Button`'s `pending`. Lint enforces the hook. Details: `docs/rules.md` #16.
