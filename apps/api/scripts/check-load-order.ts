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

import { readdirSync } from "node:fs";
import { join } from "node:path";

const src = join(import.meta.dir, "../src");
const SKIP = [
  join(src, "index.ts"), // listens and starts the scheduler and prober
  join(src, "db/seed.ts"),
  join(src, "db/seed-master.ts"),
  join(src, "db/bootstrap.ts"),
];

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

// Import-time placeholders; nothing here connects to them.
const env = {
  ...process.env,
  DATABASE_URL:
    process.env.DATABASE_URL ?? "postgresql://placeholder@localhost:5432/p",
  REDIS_URL: process.env.REDIS_URL ?? "redis://localhost:6379/0",
  SUPERADMIN_PASSWORD: process.env.SUPERADMIN_PASSWORD ?? "placeholder-pass",
  DEFAULT_USER_PASSWORD: process.env.DEFAULT_USER_PASSWORD ?? "placeholder-def",
};

const failures: string[] = [];
const queue = [...entries];
async function worker() {
  for (let entry = queue.shift(); entry; entry = queue.shift()) {
    const run = Bun.spawn(
      ["bun", "-e", `await import(${JSON.stringify(entry)}); process.exit(0)`],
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
