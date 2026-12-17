/**
 * Serve the API for a browser check, without the background work.
 *
 *   NODE_ENV=test bun run serve:app [port]
 *
 * `src/index.ts` also starts the muster scheduler and the fingerprint prober,
 * which a worktree's test database does not want. This opens the port only.
 * It prints the database it is connected to, so a check never runs against
 * the shared dev database by accident: in a worktree, set `NODE_ENV=test`.
 * `bun run verify:stack` (repo root) runs it that way.
 *
 * With `NODE_ENV=test` it first looks for the seeded superadmin, the account
 * a check signs in as, and refuses to listen when the test database is
 * missing or was never seeded.
 */
import { eq } from "drizzle-orm";
import { app } from "../src/app";
import { db, schema } from "../src/db";
import { env } from "../src/env";

const port = Number(process.argv[2] ?? env.PORT);
if (!Number.isInteger(port) || port <= 0) {
  console.error("Usage: NODE_ENV=test bun run serve:app [port]");
  process.exit(1);
}

const database = env.DATABASE_URL.split("/").pop();

if (env.NODE_ENV === "test") {
  const identifier = env.SUPERADMIN_IDENTIFIER.trim();
  const column = identifier.includes("@")
    ? schema.users.email
    : schema.users.nik;
  try {
    const [superadmin] = await db
      .select({ id: schema.users.id })
      .from(schema.users)
      .where(eq(column, identifier))
      .limit(1);
    if (!superadmin) {
      console.error(
        `[api] database ${database} has no superadmin: seed it first ` +
          "(`NODE_ENV=test bun run db:migrate && NODE_ENV=test bun run db:seed`)."
      );
      process.exit(1);
    }
  } catch (error) {
    // Drizzle wraps the driver's error, which says why, on `.cause`.
    const { message, cause } = error as Error & { cause?: Error };
    console.error(
      `[api] database ${database} cannot be read (${cause?.message ?? message}). ` +
        "In a worktree, `bun run worktree:setup` makes it."
    );
    process.exit(1);
  }
}

app.listen(port);
console.log(`[api] listening on http://localhost:${port}`);
console.log(`[api] database ${database}`);
