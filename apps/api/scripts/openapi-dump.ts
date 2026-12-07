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
 * opens no port, starts no scheduler or prober and reads no table: the
 * document is built from the route definitions in `src/app.ts`.
 */

import { join } from "node:path";

const BASELINE = join(import.meta.dir, "../docs/openapi-baseline.json");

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

const { app } = await import("../src/app");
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
