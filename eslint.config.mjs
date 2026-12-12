import { readdirSync } from "node:fs";
import path from "node:path";
import { defineConfig, globalIgnores } from "eslint/config";
import tseslint from "typescript-eslint";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";
import prettier from "eslint-config-prettier/flat";

import noColourLiteral from "./apps/web/eslint/no-colour-literal.mjs";

// Absolute path to the web app. The Next plugin resolves `rootDir` against the
// current working directory, but this config runs from two of them — the repo
// root (pre-commit hook) and apps/web (turbo per-package lint). A relative
// "apps/web" would become apps/web/apps/web in the second case and the plugin
// would fail to find the App Router directory. An absolute path is stable.
const WEB_ROOT = path.join(import.meta.dirname, "apps/web");

// Every folder under src/modules, so a relative import between sibling modules
// (`../master/index`) is caught without also catching `../db/index`.
const MODULES = readdirSync(
  path.join(import.meta.dirname, "apps/api/src/modules")
).filter((name) => !name.includes("."));

const MODULE_INTERNALS = [
  {
    group: ["**/modules/*/*", "!**/modules/*/service", "!**/modules/*/model"],
    message:
      "Import another module through its service.ts or model.ts, never its controller or internals (ADR-0011).",
  },
  {
    regex: `^(\\.\\./)+(${MODULES.join("|")})/(?!service$|model$)`,
    message:
      "Import another module through its service.ts or model.ts, never its controller or internals (ADR-0011).",
  },
];

// The controllers of each module (Elysia instances mounted by `app.ts`). Every
// other file in a module is domain code, which must not import them.
const MODULE_CONTROLLERS = {
  allocation: ["index", "generate", "import", "priority", "actual"],
  auth: ["index", "users", "roles", "me"],
  "external-sources": [],
  fingerprint: ["index", "monitoring-tap"],
  fleet: ["index", "units", "unit-status"],
  // `openapi` builds the document from the controllers, so it may import them.
  integration: ["index", "clients", "openapi"],
  master: ["index"],
  mobile: ["index"],
  muster: ["index", "devices", "display-content"],
  notice: ["index", "photo-submissions"],
  "operations-center": ["index"],
  points: ["index"],
  readiness: ["ingest-sync", "display", "scans"],
  report: ["index", "dashboard"],
  roster: ["index", "corrections", "employees"],
  ticket: ["index", "printers", "id-card"],
};

function apiModuleBoundaries() {
  const restrict = (patterns) => ({
    rules: { "no-restricted-imports": ["error", { patterns }] },
  });
  return [
    {
      files: ["apps/api/src/**/*.ts"],
      ignores: [
        "apps/api/src/app.ts",
        "apps/api/src/test/**",
        "apps/api/src/**/*.test.ts",
      ],
      ...restrict(MODULE_INTERNALS),
    },
    // `plugins/` is covered by the block above: a module's service.ts or
    // model.ts, never a controller or internal file. `libs/` is stricter:
    // every file loads `libs/schemas.ts`, so a service.ts barrel (the module's
    // whole logic) can close a load-order cycle through it. model.ts only.
    {
      files: ["apps/api/src/libs/**/*.ts"],
      ignores: ["apps/api/src/libs/**/*.test.ts"],
      ...restrict([
        ...MODULE_INTERNALS,
        {
          group: ["**/modules/*/service"],
          message:
            "libs/ imports a module's model.ts only: a service.ts barrel can close a load-order cycle (ADR-0011).",
        },
      ]),
    },
    // Domain code of a module does not import the module's controllers.
    ...Object.entries(MODULE_CONTROLLERS)
      .filter(([, names]) => names.length)
      .map(([module, names]) => ({
        files: [`apps/api/src/modules/${module}/*.ts`],
        ignores: names.map(
          (name) => `apps/api/src/modules/${module}/${name}.ts`
        ),
        ...restrict([
          ...MODULE_INTERNALS,
          {
            regex: `^\\./(${names.join("|")})$`,
            message:
              "Domain code does not import a controller of its own module; move what it needs into the module's service.ts or model.ts (ADR-0011).",
          },
        ]),
      })),
  ];
}

// Menus and the shell change page through `useNavigation()`, which runs the
// router inside a transition and exposes the pending state the sidebar and the
// busy Buttons show. Importing `useRouter` skips all of that (spec #124), so
// the import itself is what is forbidden: it covers `router.push`, `replace`
// and `back` however the router is named.
const NO_DIRECT_ROUTER = {
  name: "next/navigation",
  importNames: ["useRouter"],
  message:
    "Navigate through useNavigation() from @/lib/use-navigation (push/replace/back plus pending state), not the router directly (apps/web/AGENTS.md).",
};

// Files that still carry a colour literal the rule would refuse
// (apps/web/eslint/no-colour-literal.mjs; apps/web/docs/rules.md #5). This list
// is the one place a literal other than the cyan glow is allowed, and it only
// shrinks. Each file is allowed exactly the literals it uses today, spelled out
// whole (`rgba(252,60,59,.18)`, spaces removed): the same hue at a new alpha,
// or any new colour, fails there. Replace an entry's literals with a token,
// then delete the entry. A literal that fits no token needs a new one in
// `globals.css`, in both the dark and light blocks, before it can leave here.
// The rule matches a literal, not a count, so a second use of a listed literal
// still passes; code review catches that one.
const COLOUR_EXCEPTIONS = [
  // The walls (`/display/*`) are fixed-theme screens on a TV, so their white
  // and black washes, red alert glow and blue header gradient never switch
  // with the light theme. The theme tokens do, which is why none is a swap.
  {
    files: ["apps/web/app/display/_components/display-table.tsx"],
    allow: ["rgba(37,99,235,.4)", "rgba(0,84,199,.3)", "rgba(255,255,255,.08)"],
    reason: "wall table header gradient and row divider, fixed dark",
  },
  {
    files: ["apps/web/app/display/attendance/page-client.tsx"],
    allow: ["rgba(0,0,0,.55)"],
    reason: "wall scrim, fixed dark",
  },
  {
    files: ["apps/web/app/display/fingerprint/page-client.tsx"],
    allow: [
      "rgba(252,60,59,.55)",
      "rgba(252,60,59,.25)",
      "rgba(0,0,0,.5)",
      "rgba(255,255,255,.14)",
    ],
    reason: "wall alert glow and progress track, fixed dark",
  },
  {
    files: ["apps/web/app/display/fleet/page-client.tsx"],
    allow: [
      "rgba(252,60,59,.55)",
      "rgba(252,60,59,.25)",
      "rgba(252,60,59,.45)",
      "rgba(255,255,255,.015)",
      "rgba(255,255,255,.02)",
      "rgba(255,255,255,.14)",
    ],
    reason: "wall idle-fleet red border and empty-slot wash, fixed dark",
  },
  {
    files: ["apps/web/app/layout.tsx"],
    allow: ["#eaf3ff", "#010416"],
    reason:
      "viewport themeColor becomes a <meta> tag, so it is a literal copy of --color-bg (light, dark)",
  },
  {
    files: ["apps/web/components/auth/login-form.tsx"],
    allow: [
      "rgba(1,19,46,.62)",
      "rgba(1,19,46,.93)",
      "rgba(255,255,255,.08)",
      "rgba(1,4,22,.3)",
    ],
    reason: "login photo scrim and glass, on a fixed dark backdrop",
  },
  {
    files: ["apps/web/components/menus/attendance.tsx"],
    allow: ["rgba(255,159,10,.07)"],
    reason: "mismatch row tint, no amber wash token",
  },
  {
    files: ["apps/web/components/menus/dashboard-charts.tsx"],
    allow: ["#ffffff"],
    reason:
      "SVG label drawn on the coloured treemap tile, white in both themes",
  },
  {
    files: ["apps/web/components/menus/fit-to-work.tsx"],
    allow: ["rgba(23,206,100,.75)", "rgba(233,155,42,.85)"],
    reason: "heat-bar steps, an alpha of success and warning with no token",
  },
  {
    files: [
      "apps/web/components/menus/fleet-allocation/board.tsx",
      "apps/web/components/menus/fleet-allocation/detail.tsx",
    ],
    allow: ["rgba(252,60,59,.45)", "rgba(252,60,59,.18)", "rgba(0,0,0,.5)"],
    reason: "idle-fleet red border and glow, same literals in both files",
  },
  {
    files: ["apps/web/components/menus/monitoring-tap.tsx"],
    allow: [
      "rgba(32,200,120,.12)",
      "rgba(240,160,32,.12)",
      "rgba(252,60,59,.12)",
    ],
    reason: "status chip tints at .12, below the .16 badge tokens",
  },
  {
    files: ["apps/web/components/menus/scan-id.tsx"],
    allow: ["rgba(0,0,0,.35)"],
    reason: "camera viewfinder cut-out, a 9999px black shadow",
  },
  {
    files: ["apps/web/components/menus/tickets.tsx"],
    allow: ["rgba(32,200,120,.12)", "rgba(252,60,59,.12)"],
    reason: "status chip tints at .12, below the .16 badge tokens",
  },
  {
    files: ["apps/web/components/menus/timeline.tsx"],
    allow: ["rgba(240,160,32,.35)", "rgba(240,160,32,.10)"],
    reason: "warning note border and wash, no token at .35 and .10",
  },
  {
    files: ["apps/web/components/ui/button.tsx"],
    allow: [
      "rgba(252,60,59,.6)",
      "rgba(252,60,59,.28)",
      "rgba(252,60,59,.15)",
      "rgba(252,60,59,.06)",
      "rgba(255,122,121,.4)",
    ],
    reason: "danger variant hover, focus and disabled tints, no token",
  },
  {
    // The red ring `shadow-[0_0_0_3px_rgba(252,60,59,.18)]` that spec #139 put
    // in the account form came from here. Kept, not fixed: the ring needs a
    // `--ring-danger` token in both theme blocks and the three input slots
    // repeat it, a change to the form look and not a swap.
    files: ["apps/web/components/ui/field.tsx"],
    allow: ["rgba(252,60,59,.18)"],
    reason: "error ring on input, select and textarea, needs a ring token",
  },
  {
    files: ["apps/web/components/ui/pagination.tsx"],
    allow: ["rgba(255,255,255,.02)"],
    reason: "inactive page wash at .02, below any fill token",
  },
  {
    files: ["apps/web/components/ui/panel.tsx"],
    allow: ["rgba(23,206,100,.8)"],
    reason: "live-dot glow, an alpha of success with no token",
  },
];

/**
 * One flat config for the whole monorepo. ESLint 9 walks up from each file to
 * find this, and every block is scoped with `files`, so `eslint --fix <path>`
 * from the repo root (which is how the pre-commit hook runs it) applies the
 * right rules per package. Per-package configs would be invisible to a
 * root-run lint-staged, so everything lives here.
 */
export default defineConfig([
  globalIgnores([
    "**/node_modules/**",
    "**/dist/**",
    "**/.next/**",
    "**/.next-check/**",
    "**/.turbo/**",
    "**/next-env.d.ts",
    // Drizzle-generated SQL + snapshot metadata — never hand-edited.
    "apps/api/drizzle/**",
    // Agent config and skills vendored from upstream (elysiajs) —
    // markdown and upstream examples, not linted as project code.
    ".claude/**",
    ".agents/**",
  ]),

  // Backend (Elysia on Bun) and shared packages: plain TypeScript, no JSX.
  {
    files: ["apps/api/**/*.ts", "packages/**/*.ts"],
    extends: [tseslint.configs.recommended],
  },

  // Feature-module boundaries in the API (ADR-0011). `no-restricted-imports`
  // keeps only the *last* matching block's options, so each block below lists
  // every pattern that applies to its files.
  //
  //  1. A module is imported through its `service.ts` or `model.ts`, never its
  //     controller (`index.ts`, or a second controller such as
  //     `integration/clients.ts`) and never a file deeper in it. `app.ts`
  //     composes the controllers, and cross-feature tests under `src/test`
  //     build the whole app and any test may mount a controller to drive it,
  //     so those are exempt.
  //  2. Domain code (a module file that is not a controller) does not import
  //     a controller of its own module, so dependencies run from the
  //     controller to the logic and never back. `MODULE_CONTROLLERS` lists the
  //     controllers; add a new one there when a module gets another.
  ...apiModuleBoundaries(),

  // Next.js web app.
  {
    files: ["apps/web/**/*.{js,jsx,ts,tsx}"],
    extends: [nextVitals, nextTs],
    // Monorepo: tell the Next plugin where the app actually lives so rules like
    // no-html-link-for-pages resolve against the right project.
    settings: { next: { rootDir: WEB_ROOT } },
    plugins: { universe: { rules: { "no-colour-literal": noColourLiteral } } },
    rules: {
      // No colour literal but the cyan glow (apps/web/docs/rules.md #5). The
      // rule reads string and template literals, so it also sees arbitrary
      // Tailwind values such as bg-[#fff] and shadow-[0_0_0_3px_rgba(...)].
      "universe/no-colour-literal": "error",
    },
  },

  // Per-file allowances for the colour rule above (see COLOUR_EXCEPTIONS).
  ...COLOUR_EXCEPTIONS.map(({ files, allow }) => ({
    files,
    rules: { "universe/no-colour-literal": ["error", { allow }] },
  })),

  // Menus, the shell and the (app) routes never use the router directly. Out
  // of scope and not listed here: `components/auth` (login and change-password
  // run before there is a shell), the walls under `app/display`, and the hook
  // itself in `lib/`. URL-state writes use `history.replaceState` (ADR-0012),
  // which this does not touch. Blocks below that set `no-restricted-imports`
  // for a subset of these files must repeat `NO_DIRECT_ROUTER`.
  {
    files: [
      "apps/web/components/**/*.{ts,tsx}",
      "apps/web/app/(app)/**/*.{ts,tsx}",
    ],
    ignores: ["apps/web/components/auth/**"],
    rules: {
      "no-restricted-imports": ["error", { paths: [NO_DIRECT_ROUTER] }],
    },
  },

  // The web design system (`components/ui`) stays backend- and data-agnostic
  // (apps/web/AGENTS.md, layer table): it takes data through props and never
  // reaches into pages, the shell, access rules or the API.
  {
    files: ["apps/web/components/ui/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [NO_DIRECT_ROUTER],
          patterns: [
            {
              group: [
                "@/components/menus",
                "@/components/menus/*",
                "@/components/layout",
                "@/components/layout/*",
                "../menus",
                "../menus/*",
                "../layout",
                "../layout/*",
                "@/lib/access",
                "@/lib/api",
                "@/lib/queries",
                "@/lib/queries/*",
              ],
              message:
                "components/ui is data-agnostic: take this through props from the menu instead (apps/web/AGENTS.md, layer table).",
            },
          ],
        },
      ],
    },
  },

  // Must be last: turn off stylistic rules that would fight Prettier.
  prettier,
]);
