# Web rules (mandatory)

The full list. The sharpest ones are repeated in `AGENTS.md`.

## Components

1. **Check before you create.** Read `components/ui/` first. If a component
   with a similar role exists, extend it with a **variant** (cva variant or
   prop) — a new component is only justified when nothing in the existing 24
   covers the role even with a new variant.
2. **Match the existing architecture.** Compound sub-components in one file,
   single named-export statement at the bottom, `cn()` for every className
   merge, cva for visual variants, props typed inline, `"use client"` only
   when state/effects are needed. Page-specific pieces live next to their
   menu component, not in `ui/`.
3. **`components/ui/` stays backend-agnostic.** Never import from `menus/`,
   `lib/queries`, `lib/access`, or data modules there.
4. **No Radix, no headless UI libraries.** Every primitive is hand-rolled;
   extend what exists.

## Styling

5. **No hardcoded colors — tokens only.** Every color is a CSS variable from
   `app/globals.css`, consumed as `text-(--text-primary)`,
   `bg-(--fill-subtle)`, `border-(--divider)`, badge tokens, etc. Arbitrary
   hex or `rgba()` in any string, a Tailwind arbitrary value included, is an
   ESLint error (`eslint/no-colour-literal.mjs`); the few files that still
   carry one are listed with their reason in `COLOUR_EXCEPTIONS` in the root
   `eslint.config.mjs`, and a new colour there still fails. A missing color means **adding a token
   to `globals.css` (both dark and light blocks)** — never inlining it. Sole
   exception: the cyan brand-glow `rgba(0,212,255,…)` literals; reuse those
   exact values, introduce no other literal color.
6. **Radius/spacing come from the token scale** (`--radius-card`,
   `--radius-chip`, `--radius-control`, `--radius-icon`) — tailwind-merge is
   taught this scale, so use the token classes, not arbitrary values.

## Data

7. **All JSON traffic goes through the Eden clients in `lib/api.ts`** —
   `api` in the browser, `serverApi()` in Server Components. Never raw
   `fetch` for JSON.
8. **`parseDate: false` stays on every Eden client.** Otherwise runtime
   `Date` objects hide behind `string` types and React throws on render.
9. **Binary responses go through `fetchBlob`, never Eden.** Treaty
   text-decodes unknown bodies and corrupts spreadsheets/images irreversibly.
10. **Queries/mutations live in `lib/queries/{domain}.ts`** with `unwrap`, so
    thrown Eden errors keep their status (`isStatus`, `errorCode`,
    `errorMessage`). Reuse the module's query keys for invalidation.
    - A record keyed by an editable natural key (a unit's code, a machine's
      name) can be renamed by its own edit. After that save, mark the old
      key's query stale with `refetchType: "none"`: the form still observes
      it, so a refetch asks for a key that no longer exists and 404s, with
      retries. Invalidate the new key and the list as usual.
11. **No new `lib/*-data.ts` sample modules.** New features fetch from the
    API.

## Access & auth

12. **Never hardcode per-role UI.** Visibility comes from `RoleProvider`'s
    effective permissions; the sidebar/topbar filter through it.
13. **No authorization logic in `proxy.ts`** — cookie presence only. The API
    macro is the boundary. It admits `/display/*` on either the device cookie
    or a session; everything else needs a session.
14. **Never redirect to a `?next=` without proving it is ours** (`safeNext` in
    `login-form.tsx`). A leading slash is not proof: `//evil.com` has one and
    browsers treat it as protocol-relative, so it leaves the site — right after
    the person typed their password.

## Text

15. **No hardcoded user-facing strings.** `const { t } = useI18n()` and read
    from the typed dict. Every new string goes into **both** `lib/i18n/id.ts`
    and `en.ts`; `Dict` derives from `id.ts`, so a missing English entry
    fails typecheck.
    - A sentence with values in it is **one** entry with `{name}` slots, filled
      by `fmt(t.key, { name })` — not fragments glued round the numbers, since
      the two languages put the values in different places. Plurals that differ
      in English are two entries (`…1` / `…N`).
    - No em dash (—) in dictionary copy. Between two values use `·`
      (`Fleet {code} · {area}`); after a label that is then explained use `:`
      (`Slideshow: satu fleet bergantian`); in a sentence use a period, a
      comma or parentheses. The one kept is the slip's own printed text,
      quoted as “TES PRINTER — BUKAN TIKET”.
    - A module-level table (status badges, filters, label maps) holds
      `keyof Dict` and the component reads `t[entry.label]`; a pure `lib/`
      function takes `t: Dict` (or returns a key) so its test can pass `id`
      and assert the Indonesian words.
    - Menu names come from `menuLabel(t, slug)`, and the contracts'
      vocabularies from `shiftKindLabel`, `reportLabel`, `reportDescription`,
      `timelineActionText`, `runTextKindLabel` and `soundOffsetText` — never
      from `MENU_LABELS` / `*_LABELS` directly. Those stay the one-language
      reference for the API and the printed ticket.
    - `/display/*` is wrapped in `<FixedLanguage lang="id">`: the walls read
      in Indonesian on every TV and preview (owner, 2026-09-19).
    - Not translated: page `metadata.title` (server-rendered, so it cannot
      read the reader's choice), the brand (UNIVERSE, Site Indexim, WITA),
      key names (`Escape`, `Enter`), device names stored as data
      (`Fleet Support`, an auto-named `Fleet EX-22`), the slip's own words
      (`SPARE` / `TETAP`), the report column headers (the site's Excel
      template), env and header names in prose, and `lib/api.ts`'s transport
      fallback. `/ops` is internal and stays Indonesian.

## Navigation

16. **Every admin page change gives feedback** (spec #124).
    - Every admin route sits under a loading boundary. `app/(app)/loading.tsx`
      covers a new page with a table skeleton; a route whose shape differs
      (dashboard, board, timeline, a form) adds its own `loading.tsx` beside
      its `page.tsx`, reusing that menu's skeleton.
    - Navigation goes through `useNavigation()` from `lib/use-navigation.ts`
      (`push`, `replace`, `back`, plus `pending` and `isPending(href)`). It
      runs the router in a transition and ignores a second call for the
      navigation already in flight; ESLint rejects a direct `useRouter`
      import in `components/**` and `app/(app)/**`, naming the hook.
    - A button that changes page passes the hook's state to `Button`'s
      `pending` prop (spinner, `aria-busy`, same width, repeat clicks
      ignored). A sidebar or topbar entry is a `next/link`.
    - Exempt: `components/auth` (login and change password, no shell yet),
      the walls under `app/display`, and URL-state writes with
      `history.replaceState` (ADR-0012), which are not navigations.

## Verification

17. Pure logic gets a `bun test` beside it; UI is checked by
    `bun run typecheck`, `bun run lint`, `bun run build:check`, then the
    running app (`docs/workflow.md`, step 4). Never a plain `next build`
    while the dev server runs (corrupts `.next`).
    - A create/edit form's browser check includes an edit that changes the
      record's key, when the key is editable (#10).
