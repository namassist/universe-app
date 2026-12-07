/**
 * Print the composed app's OpenAPI document in a stable, key-sorted form.
 *
 * The proof that a refactor did not change the HTTP contract (ADR-0011): run
 * it before and after, diff the two outputs, and expect no difference.
 *
 *   bun run openapi:dump > /tmp/after.json
 *   diff apps/api/docs/openapi-baseline.json /tmp/after.json
 *
 * `bun run openapi:dump --write` rewrites the baseline instead. Do that only in
 * a PR that is meant to change the contract, never in a migration PR.
 *
 * Needs the same env as the API (`apps/api/.env`: DATABASE_URL, REDIS_URL, …)
 * because the composed app imports the database and cache clients, but it
 * opens no request and reads no table: the document is built from the route
 * definitions. Until the app is split from the entry file, importing it also
 * listens, so the scheduler and the prober are replaced with no-ops below and
 * the port is forced to 0 (any free one).
 */

import { join } from "node:path";

const BASELINE = join(import.meta.dir, "../docs/openapi-baseline.json");

process.env.PORT = "0";

// The entry file starts both on import; neither may run here (they read and
// write the database and probe the fingerprint machines).
Bun.plugin({
  name: "no-background-work",
  setup(build) {
    // Keep every other export of the two modules; only the starters become
    // no-ops, by returning at the top of their bodies.
    for (const [file, starter] of [
      ["scheduler.ts", "startScheduler"],
      ["prober.ts", "startProber"],
    ] as const) {
      build.onLoad(
        { filter: new RegExp(`/src/${file.replace(".", "\\.")}$`) },
        async ({ path }) => {
          const head = `export function ${starter}(): void {`;
          const source = await Bun.file(path).text();
          if (!source.includes(head))
            throw new Error(`${file}: cannot find \`${head}\``);
          return {
            contents: source.replace(head, `${head} return;`),
            loader: "ts",
          };
        }
      );
    }
  },
});

/** Recursively sort object keys so the output does not depend on route order. */
function sorted(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sorted);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([key, child]) => [key, sorted(child)])
    );
  }
  return value;
}

// The entry file logs its listen address; stdout is the document.
const log = console.log;
console.log = () => {};
const { app } = await import("../src/index");
console.log = log;
const response = await app.handle(new Request("http://localhost/openapi/json"));
if (!response.ok) {
  console.error(`openapi/json answered ${response.status}`);
  process.exit(1);
}
const text = `${JSON.stringify(sorted(await response.json()), null, 2)}\n`;

if (process.argv.includes("--write")) {
  await Bun.write(BASELINE, text);
  console.error(`wrote ${BASELINE}`);
} else {
  await Bun.write(Bun.stdout, text);
}
process.exit(0);
