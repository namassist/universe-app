/**
 * Every test is named after the file it covers (`apps/api/AGENTS.md`), so a
 * reader finds the tests of a file without opening them, and review no longer
 * has to check it. It proves the name points at a file beside the test's
 * folder; that this is the file the test drives stays the author's call.
 *
 *   bun run check:test-names
 */

import { existsSync, readdirSync } from "node:fs";
import { basename, dirname, join } from "node:path";

/**
 * The test files, as paths relative to `src/`, that break the naming rule.
 * `exists` answers for a source path relative to `src/`.
 */
export function testNameViolations(
  tests: string[],
  exists: (path: string) => boolean
): string[] {
  return tests.filter((test) => {
    const testFolder = dirname(test);
    // ADR-0011: cross-feature tests live in src/test/ and cover no one file.
    if (testFolder === "test") return false;
    if (basename(testFolder) !== "test") return true;
    const folder = dirname(testFolder);
    // `<stem>.test.ts` or `<stem>.<aspect>.test.ts`. A stem may hold dots of
    // its own (`employee.repository`), so every leading part is tried.
    const parts = basename(test, ".test.ts").split(".");
    return !parts.some((_, i) =>
      exists(join(folder, `${parts.slice(0, i + 1).join(".")}.ts`))
    );
  });
}

if (import.meta.main) {
  const src = join(import.meta.dir, "../src");
  const tests = readdirSync(src, { recursive: true, encoding: "utf8" })
    .filter((path) => path.endsWith(".test.ts"))
    .sort();
  const violations = testNameViolations(tests, (path) =>
    existsSync(join(src, path))
  );
  if (violations.length) {
    for (const test of violations) console.error(`FAIL src/${test}`);
    console.error(
      `${violations.length} of ${tests.length} tests are not named after a file they cover.\n` +
        'The rule is under "Where code goes" in apps/api/AGENTS.md.'
    );
    process.exit(1);
  }
  console.log(
    `${tests.length} tests are each named after the file they cover.`
  );
}
