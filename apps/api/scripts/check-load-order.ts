/**
 * Import every source file on its own, each in a fresh process, so the file
 * under test is always the first one loaded.
 *
 * A circular import is harmless until the load order puts the wrong file
 * first; then a top-level constant is read before it exists
 * (`Cannot access 'X' before initialization`). Typecheck and the OpenAPI dump
 * load files in one fixed order and miss it, and the test suite finds it only
 * by luck of which file loads first. Entry points alone are not enough: the
 * 2026-12 `BOOTH_HEALTH` failure needed a leaf file to go first.
 *
 *   bun run check:load-order
 */

import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { withPlaceholderEnv } from "./placeholder-env";

const src = join(import.meta.dir, "../src");
// Files that act when imported, so loading them here would start something.
const SKIP = [
  join(src, "index.ts"), // listens and starts the scheduler and prober
  join(src, "db/seed.ts"),
  join(src, "db/seed-master.ts"),
  join(src, "db/bootstrap.ts"),
];

// A skipped file that was moved or deleted would leave its new path unchecked
// without a word; refuse to run until the list is fixed.
const stale = SKIP.filter((path) => !existsSync(path));
if (stale.length) {
  const names = stale.map((path) => `  ${path.replace(`${src}/`, "")}`);
  console.error(
    "SKIP names files that no longer exist; fix the list in scripts/check-load-order.ts:"
  );
  console.error(names.join("\n"));
  process.exit(1);
}

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === "test" ? [] : sources(path);
    const isSource = path.endsWith(".ts") && !path.endsWith(".d.ts");
    const isTest = path.endsWith(".test.ts");
    return isSource && !isTest && !SKIP.includes(path) ? [path] : [];
  });
}
const entries = sources(src).sort();

// Nothing connects to the placeholders; a real `.env` value wins.
const env = withPlaceholderEnv();

const failures: string[] = [];
const queue = [...entries];
async function worker() {
  for (let entry = queue.shift(); entry; entry = queue.shift()) {
    const run = Bun.spawn(
      [
        "bun",
        "--no-env-file",
        "-e",
        `await import(${JSON.stringify(entry)}); process.exit(0)`,
      ],
      { env, stdout: "ignore", stderr: "pipe" }
    );
    const [stderr, code] = await Promise.all([
      new Response(run.stderr).text(),
      run.exited,
    ]);
    if (code !== 0)
      failures.push(
        `FAIL ${entry.replace(`${src}/`, "")}\n${stderr.split("\n").slice(0, 5).join("\n")}`
      );
  }
}
await Promise.all(Array.from({ length: 8 }, worker));

if (failures.length) {
  console.error(failures.join("\n\n"));
  console.error(
    `${failures.length} of ${entries.length} files fail to load alone.`
  );
  process.exit(1);
}
console.log(`${entries.length} source files each load on their own.`);
process.exit(0);
