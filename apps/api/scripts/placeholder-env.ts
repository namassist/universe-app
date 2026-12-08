/**
 * Placeholder values for every env var `src/env.ts` requires, so a script that
 * only imports the app (the OpenAPI check, the load-order check) runs on a
 * machine with no `.env`, such as CI. Nothing connects to them. A real value
 * already in the environment wins.
 *
 * When `src/env.ts` starts to require another variable, add it here: the CI
 * run of `bun run openapi:check` fails with `Missing required env var: <name>`.
 */

const PLACEHOLDERS: Record<string, string> = {
  DATABASE_URL: "postgresql://placeholder@localhost:5432/placeholder",
  REDIS_URL: "redis://localhost:6379/0",
  SUPERADMIN_PASSWORD: "placeholder-password",
  DEFAULT_USER_PASSWORD: "placeholder-default",
  FTW_SOURCE_URL: "postgresql://placeholder@localhost:5432/ftw",
  ATTENDANCE_SOURCE_URL: "postgresql://placeholder@localhost:5432/attendance",
  ROSTER_SOURCE_URL: "postgresql://placeholder@localhost:5432/roster",
  ROSTER_SOURCE_SC: "placeholder",
};

export function withPlaceholderEnv(
  base: Record<string, string | undefined> = process.env
): Record<string, string | undefined> {
  return { ...PLACEHOLDERS, ...base };
}
