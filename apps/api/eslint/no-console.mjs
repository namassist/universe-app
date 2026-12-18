/**
 * The API logs through `@logger` (ADR-0017), so a file under `apps/api/src` does
 * not touch `console`. The rule is core ESLint's `no-restricted-globals` on
 * `console` and not `no-console`, because only the former carries a message that
 * names the rule file and the alternative. The files that still call `console`
 * sit on `LEGACY_CONSOLE_CALLERS` in `legacy.mjs`, which only shrinks.
 */

/** The files the rule applies to. */
export const NO_CONSOLE_FILES = ["apps/api/src/**/*.ts"];

/**
 * Terminal tools print on purpose, so the seeds and the bootstrap are outside the
 * rule, not listed as legacy. `apps/api/scripts/` is outside `src` already.
 */
export const NO_CONSOLE_IGNORES = [
  "apps/api/src/db/seed.ts",
  "apps/api/src/db/seed-master.ts",
  "apps/api/src/db/bootstrap.ts",
];

export const NO_CONSOLE_MESSAGE =
  "The API does not use console: log through the logger from @logger, a fixed message with the identifiers as fields and never a credential. Rule: .claude/rules/clean-code.md (ADR-0017).";
