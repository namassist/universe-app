import { readdirSync } from "node:fs";
import path from "node:path";
import { defineConfig, globalIgnores } from "eslint/config";
import tseslint from "typescript-eslint";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";
import prettier from "eslint-config-prettier/flat";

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

// Files that are controllers rather than domain code: the one a module is
// mounted by, and any further ones it holds.
const CONTROLLERS = [
  "**/index.ts",
  "**/clients.ts",
  "**/dashboard.ts",
  "**/photo-submissions.ts",
  "**/me.ts",
  "**/roles.ts",
  "**/users.ts",
];

const NO_ROUTES = {
  group: ["**/routes/*"],
  message:
    "Domain code does not import from routes/; move what it needs into the module's service.ts (ADR-0011).",
};

/**
 * Domain files of migrated modules that still import a route because the
 * code they need has not moved yet. Remove each entry when its module does.
 */
const LEGACY_DOMAIN_ROUTE_IMPORTS = [
  // personByNik, unitByCode, pairingRefusal live in routes/fleet-allocation
  // until the allocation module takes them (#73).
  "apps/api/src/modules/mobile/service.ts",
  // peopleByIds lives in routes/fleet-allocation too (#73).
  "apps/api/src/modules/notice/plan-reminder.ts",
  // personByNik again (#73).
  "apps/api/src/modules/ticket/issue.ts",
];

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
    {
      files: ["apps/api/src/modules/**/*.ts"],
      ignores: [...CONTROLLERS, "**/test/**", ...LEGACY_DOMAIN_ROUTE_IMPORTS],
      ...restrict([...MODULE_INTERNALS, NO_ROUTES]),
    },
  ];
}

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
  //  2. Domain code (a module file that is neither a controller nor a test)
  //     does not import from `routes/`, which the modules are replacing.
  //
  // Until every module has moved, old code reaches into modules and modules
  // into old code. `LEGACY_DOMAIN_ROUTE_IMPORTS` lists the files still allowed
  // rule 2's exception; it shrinks as modules move and must be empty before
  // `routes/` is deleted.
  ...apiModuleBoundaries(),

  // Next.js web app.
  {
    files: ["apps/web/**/*.{js,jsx,ts,tsx}"],
    extends: [nextVitals, nextTs],
    // Monorepo: tell the Next plugin where the app actually lives so rules like
    // no-html-link-for-pages resolve against the right project.
    settings: { next: { rootDir: WEB_ROOT } },
    rules: {
      // Ban arbitrary hex colors in className (e.g. bg-[#fff], text-[#0054C7]).
      // Use a design token from globals.css instead.
      "no-restricted-syntax": [
        "error",
        {
          selector:
            "JSXAttribute[name.name='className'] Literal[value=/\\[#[0-9a-fA-F]/]",
          message:
            "Do not use arbitrary hex colors (e.g. bg-[#fff]). Use a design token from globals.css.",
        },
      ],
    },
  },

  // Must be last: turn off stylistic rules that would fight Prettier.
  prettier,
]);
