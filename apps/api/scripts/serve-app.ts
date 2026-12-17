/**
 * Serve the API for a browser check, without the background work.
 *
 *   NODE_ENV=test bun run serve:app [port]
 *
 * `src/index.ts` also starts the muster scheduler and the fingerprint prober,
 * which a worktree's test database does not want. This opens the port only.
 * It prints the database it is connected to, so a check never runs against
 * the shared dev database by accident: in a worktree, set `NODE_ENV=test`.
 */
import { app } from "../src/app";
import { env } from "../src/env";

const port = Number(process.argv[2] ?? env.PORT);
if (!Number.isInteger(port) || port <= 0) {
  console.error("Usage: NODE_ENV=test bun run serve:app [port]");
  process.exit(1);
}

app.listen(port);
console.log(`[api] listening on http://localhost:${port}`);
console.log(`[api] database ${env.DATABASE_URL.split("/").pop()}`);
