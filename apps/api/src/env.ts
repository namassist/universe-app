import { storeUrl, type StoreName } from "./libs/test-store";

/**
 * Fail fast on boot rather than at the first request that needs a missing var.
 */
function required(name: string, fallback?: string): string {
  const value = process.env[name] ?? fallback;
  if (value === undefined) throw new Error(`Missing required env var: ${name}`);
  return value;
}

/**
 * The test run's own store (`libs/test-store.ts`).
 *
 * `bun test` sets `NODE_ENV=test`, and `.env` carried `TEST_DATABASE_URL`
 * and `TEST_REDIS_URL` long before anything read them, so every suite ran
 * against the **dev** database and left its fixtures there. Twenty units named
 * `ZZ…` were sitting in the owner's Fleet Setting on 2026-09-04, from runs that
 * failed part-way and could not clean up after themselves.
 *
 * Reading them was not enough: a machine without them still fell through to
 * the dev store, a copy of production. Under `bun test` they are now required,
 * and refused when they name the dev store (#75).
 */
function store(name: StoreName): string {
  return storeUrl(name, process.env);
}

function number(name: string, fallback: string): number {
  const raw = required(name, fallback);
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0)
    throw new Error(`Env var ${name} must be a positive number, got "${raw}"`);
  return value;
}

function boolean(name: string, fallback: string): boolean {
  const raw = required(name, fallback).toLowerCase();
  if (raw !== "true" && raw !== "false")
    throw new Error(`Env var ${name} must be "true" or "false", got "${raw}"`);
  return raw === "true";
}

/** Pino's level names, quietest last. `silent` writes nothing. */
export const LOG_LEVELS = [
  "fatal",
  "error",
  "warn",
  "info",
  "debug",
  "trace",
  "silent",
] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];

function logLevel(name: string, fallback: LogLevel): LogLevel {
  const raw = required(name, fallback);
  const level = LOG_LEVELS.find((candidate) => candidate === raw);
  if (!level)
    throw new Error(
      `Env var ${name} must be one of ${LOG_LEVELS.join(", ")}, got "${raw}"`
    );
  return level;
}

const HOUR = 60 * 60;
const DAY = 24 * HOUR;

export const env = {
  NODE_ENV: required("NODE_ENV", "development"),
  PORT: Number(required("PORT", "3001")),
  /** How much the API logs (`@logger`). Under `bun test` the logger is silent
   *  whatever this says. A typo fails the boot rather than silencing the log. */
  LOG_LEVEL: logLevel("LOG_LEVEL", "info"),
  /** Comma-separated. Mobile clients send no Origin, so they bypass CORS entirely. */
  CORS_ORIGINS: required("CORS_ORIGINS", "http://localhost:3000").split(","),

  /** No fallback on purpose — a default here would silently point at the wrong
   *  database. Postgres and Redis are shared dev containers, so a typo would
   *  land in another project's data rather than failing.
   *
   *  Under `bun test` these are `TEST_DATABASE_URL` / `TEST_REDIS_URL`, which
   *  must be set and name stores other than these; see `store`. */
  DATABASE_URL: store("DATABASE_URL"),
  REDIS_URL: store("REDIS_URL"),

  /** Bootstrap superadmin. Read by the seed only; losing it locks everyone out,
   *  so the seed is idempotent and re-runnable. */
  SUPERADMIN_IDENTIFIER: required("SUPERADMIN_IDENTIFIER", "superadmin"),
  SUPERADMIN_PASSWORD: required("SUPERADMIN_PASSWORD"),

  /** Handed to imported and reset accounts. Never a literal in the repo, and
   *  refused as a *new* password so the forced change cannot be satisfied by
   *  retyping it. */
  DEFAULT_USER_PASSWORD: required("DEFAULT_USER_PASSWORD"),
  /** Configuration rather than a constant so it can be raised without a deploy. */
  PASSWORD_MIN_LENGTH: number("PASSWORD_MIN_LENGTH", "8"),

  /** D2 lifetimes, in seconds. */
  SESSION_IDLE_SECONDS: number("SESSION_IDLE_SECONDS", String(4 * HOUR)),
  /** One shift. A session begun at the start of a shift does not outlive it. */
  SESSION_ABSOLUTE_SECONDS: number(
    "SESSION_ABSOLUTE_SECONDS",
    String(12 * HOUR)
  ),
  /** Bearer clients are off-shift by purpose, so they get idle expiry only. */
  BEARER_IDLE_SECONDS: number("BEARER_IDLE_SECONDS", String(30 * DAY)),
  /** Refreshed on every heartbeat, so a live TV never reaches it. */
  DEVICE_SESSION_SECONDS: number("DEVICE_SESSION_SECONDS", String(365 * DAY)),

  /** Its own flag, deliberately not derived from NODE_ENV: a deployment may
   *  serve plain HTTP, and a browser silently discards a Secure cookie over
   *  HTTP — tying this to the environment would break login in exactly the
   *  setup that needs it most. */
  COOKIE_SECURE: boolean("COOKIE_SECURE", "false"),

  /** Where uploaded sound files are written (design D7).
   *
   *  Explicit configuration for the same reason COOKIE_SECURE is: what the
   *  right directory is depends on how the API is deployed, not on whether it
   *  thinks it is in production. A container needs a mounted volume, a bare
   *  host wants a path under the service account's data directory, and a
   *  developer wants something inside the repo — deriving one of those from
   *  NODE_ENV would silently pick wrong in the other two, and the symptom is
   *  uploaded sounds vanishing on the next redeploy rather than an error. */
  SOUND_DIR: required("SOUND_DIR", "./storage/sounds"),

  /** Where uploaded employee photos are written (design D8).
   *
   *  Explicit for the same reason SOUND_DIR is, and with a sharper consequence:
   *  a photo that vanishes on redeploy leaves its `photo_file_name` behind in
   *  the database, so the record claims a picture that is no longer there. On
   *  an ephemeral container this must point at a mounted volume. /health
   *  reports the directory writable, which catches an unmounted volume at
   *  startup — but writable is not persistent, and no probe can tell the two
   *  apart. */
  PHOTO_DIR: required("PHOTO_DIR", "./storage/photos"),

  /** The two external readiness sources (read-only, snapshot on ingest).
   *
   *  Required with no fallback for the same reason DATABASE_URL is: a default
   *  would silently point at the wrong database, and here "wrong" means
   *  another site's attendance machines. Connections are lazy — the API boots
   *  and serves without reach; only an ingest run needs the network. */
  FTW_SOURCE_URL: required("FTW_SOURCE_URL"),
  ATTENDANCE_SOURCE_URL: required("ATTENDANCE_SOURCE_URL"),

  /** savera hosts several companies in one database; this site is one of
   *  them. Ingesting the others would snapshot people who can never hold a
   *  unit here. */
  FTW_SOURCE_COMPANY_ID: number("FTW_SOURCE_COMPANY_ID", "2"),

  /** The roster source (unggul_att), reached over HTTP rather than SQL.
   *
   *  Two values, because the endpoint asks for two: `SC` is the standing key
   *  every request carries, and it buys a JWT good for an hour. The JWT is
   *  deliberately absent from this list — a credential with an hour's life is
   *  fetched per run and thrown away, and one written into a file outlives its
   *  own validity by design.
   *
   *  `required` with no fallback like the two above: a default here would
   *  point the roster at another site's schedule, and a wrong roster is not a
   *  visible error — it is an operator who is never picked. */
  ROSTER_SOURCE_URL: required("ROSTER_SOURCE_URL"),
  ROSTER_SOURCE_SC: required("ROSTER_SOURCE_SC"),

  /** The window the roster pull covers, counted from today.
   *
   *  Forward-looking, unlike the readiness ingest's "today and yesterday": a
   *  roster is a plan, and what admins revise is the days that have not
   *  happened yet. The few days back are for a correction made after the fact,
   *  and they bound the reconciliation — outside this window the mirror knows
   *  nothing and must therefore delete nothing. */
  ROSTER_SYNC_DAYS_BACK: number("ROSTER_SYNC_DAYS_BACK", "7"),
  ROSTER_SYNC_MONTHS_AHEAD: number("ROSTER_SYNC_MONTHS_AHEAD", "1"),

  /** The first-day-back induction hold (`modules/allocation/induction-hold.ts`). `false` holds
   *  nobody and releases every open hold on the next run — the way to take
   *  the check out of the morning without a deploy. */
  INDUCTION_HOLD_ENABLED: boolean("INDUCTION_HOLD_ENABLED", "true"),

  /** How long an ingest stage keeps re-pulling **when the timeline cannot say
   *  otherwise**. A pull normally runs until its own deadline stage — see
   *  `pullClosesAt` — so this is the floor for a timeline missing that stage,
   *  not the rule. Every pass is an idempotent upsert, so the window is retry
   *  and late-arrival tolerance in one. */
  INGEST_WINDOW_MINUTES: number("INGEST_WINDOW_MINUTES", "5"),

  /* ---- fingerprint machine probing ---- */

  /** How often every active machine is probed. The monitoring TV is a
   *  continuous reading, not a deadline, so this is an interval rather than a
   *  timeline stage.
   *
   *  A full sweep of ~58 machines takes about 3.5 s, so a 30 s cycle leaves
   *  the prober idle roughly nine tenths of the time — the interval is chosen
   *  for how fast an outage should surface, not for cost. */
  PROBE_INTERVAL_SECONDS: number("PROBE_INTERVAL_SECONDS", "30"),

  /** How long one TCP connect may take before it counts as a miss.
   *
   *  Measured on site: the slowest machines answer in ~1.2 s when asked alone,
   *  so this is generous on purpose — a timeout that merely *usually* clears
   *  manufactures offline machines that are not offline. */
  PROBE_TIMEOUT_MS: number("PROBE_TIMEOUT_MS", "5000"),

  /** How many machines are probed at once.
   *
   *  Not all of them: firing 58 simultaneous connects was measured to push the
   *  slower machines past a 3 s timeout and report them offline while `nc`
   *  reached them fine. Batching keeps each probe honest, and a full cycle
   *  still finishes far inside its interval. */
  PROBE_CONCURRENCY: number("PROBE_CONCURRENCY", "10"),

  /** Consecutive misses before a machine is called offline. Site links drop
   *  the occasional packet; one miss must not flash red on a wall-mounted
   *  TV, and two still surfaces a real outage inside a couple of minutes. */
  PROBE_MISSES_BEFORE_OFFLINE: number("PROBE_MISSES_BEFORE_OFFLINE", "2"),

  /** How often a collecting pass asks each machine whether its log has grown.
   *
   *  Thirty. The cheap question runs at this rate; the expensive pull only when
   *  the answer moved, which is what makes a short cadence affordable — a
   *  production machine answers a count in a few hundred bytes and a full log
   *  in 2.7 MB over seven seconds (measured 2026-09-11).
   *
   *  A pass sleeps *after* it finishes rather than on a fixed clock, so a slow
   *  round delays the next one instead of overlapping it. That is what keeps
   *  thirty seconds safe across thirty-odd machines. */
  DEVICE_COLLECT_SECONDS: number("DEVICE_COLLECT_SECONDS", "30"),
  /**
   * How long to wait for a machine's full attendance log.
   *
   * Sixty seconds, which is generous on purpose. A machine returns its *whole*
   * log every time and the busiest ones hold the most: measured 2026-09-11,
   * 11,816 records came back in 4.3 s while 73,417 records — about 9.9 MB —
   * could not finish inside the ten seconds this used to allow. Every pull
   * from the four busiest machines failed, and they are precisely the ones
   * worth having.
   *
   * A slow pull costs a cycle, not data: the pass sleeps after it finishes, so
   * a long one delays the next rather than overlapping it, and the machine
   * keeps everything until we manage to read it.
   */
  DEVICE_PULL_TIMEOUT_MS: number("DEVICE_PULL_TIMEOUT_MS", "60000"),
  /** How long collecting keeps running past `bus-depart`, so somebody who taps
   *  after the bus still reaches the attendance screen. They are past the
   *  deadline and will get no unit either way; this is about the record being
   *  honest, not about the board. */
  DEVICE_COLLECT_GRACE_MINUTES: number("DEVICE_COLLECT_GRACE_MINUTES", "30"),
  /**
   * How often a listen window checks that every booth is still being heard.
   *
   * The window reconciles rather than reacts: a machine that dropped is simply
   * missing at the next check and is opened again. Fifteen seconds is short
   * enough that a reconnect costs less than half a minute of a muster, and long
   * enough that a machine refusing connections is not hammered.
   */
  DEVICE_LISTEN_RETRY_SECONDS: number("DEVICE_LISTEN_RETRY_SECONDS", "15"),
  /**
   * Whether a decided ticket is actually sent to a printer.
   *
   * Off by default, and deliberately: a ticket that reaches paper is the one
   * thing here nobody can take back, and the development network has no printer
   * to take it. With this off every ticket is still decided, rendered and
   * stored — it simply stops one step short, which is what makes a dry run
   * worth reading.
   */
  TICKET_PRINTING: boolean("TICKET_PRINTING", "false"),

  /** Where a roster upload waits between its preview and its commit (D8).
   *
   *  Explicit like the two above, and the least precious of the three: nothing
   *  in the database points here, and every file under it is a copy of one the
   *  operator still has. A roster month is 62,000 cells, far too many to return
   *  in one preview response, so the pages after the first re-read the file —
   *  and a file that expired or was never persisted degrades the preview to
   *  "upload it again", never to a wrong answer, because the commit re-parses
   *  what the client sends rather than trusting anything stored here. */
  IMPORT_DIR: required("IMPORT_DIR", "./storage/imports"),

  /** Where uploaded APKs of the mobile app are written (owner, 2026-12-05).
   *
   *  Explicit for the same reason SOUND_DIR is. A lost directory leaves every
   *  `mobile_releases` row pointing at nothing, and the phones' download of
   *  the offered update fails until the release is uploaded again. */
  APK_DIR: required("APK_DIR", "./storage/apks"),

  /** How long an Operations Center login lasts, in seconds. One shift. */
  OPS_SESSION_SECONDS: number("OPS_SESSION_SECONDS", String(12 * HOUR)),

  /** Requests one integration token may make per minute before a 429. Two a
   *  second is far past what a sync needs and well short of what would crowd
   *  out the booths during a muster. */
  INTEGRATION_RATE_PER_MINUTE: number("INTEGRATION_RATE_PER_MINUTE", "120"),
} as const;

/**
 * The Operations Center's password, as an argon2id hash (`bun run ops:hash`),
 * or null when the page is switched off.
 *
 * Optional, unlike everything above: a deployment that never sets it simply
 * has no `/v1/ops` — every route there answers 404 — which is the safe
 * direction for a password-only page to fail in. A hash rather than the
 * password itself, so the value in a compose file or a shell history is not
 * the thing that opens the page. Read on every use rather than at boot, so it
 * stays a plain environment value with no module-load ordering to get wrong.
 */
export function opsPasswordHash(): string | null {
  return process.env.OPS_PASSWORD_HASH?.trim() || null;
}

/**
 * Whether `X-Forwarded-For` may be believed for the client's address.
 *
 * True only behind the reverse proxy that sets it (Caddy in `deploy/`, which
 * writes the header itself and ignores a client's own). Exposed directly, a
 * client could write any address there and walk around the ops login's
 * per-address lockout, so it is off unless said otherwise.
 */
export function trustProxy(): boolean {
  return process.env.TRUST_PROXY?.trim().toLowerCase() === "true";
}

export const isProd = env.NODE_ENV === "production";
