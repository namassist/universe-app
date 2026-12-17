/**
 * Start a disposable web + API stack for a browser check, run the check, and
 * stop everything it started.
 *
 *   bun run verify:stack --web <port> --api <port> [--prod]
 *       [--theme light|dark] [--timeout <seconds>] -- <command…>
 *
 * - The API (`serve:app`, without the schedulers) runs on `--api` with
 *   `NODE_ENV=test`, so it serves this checkout's test database, never the
 *   shared dev database (a copy of production): a check may save, import and
 *   delete. In a worktree that is the database `worktree:setup` made for it.
 *   Its `CORS_ORIGINS` is the web origin.
 * - The web app runs on `--web` with `NEXT_PUBLIC_API_URL` set to the API.
 *   Dev mode runs `next dev`; `--prod` builds and runs `next start`, the only
 *   mode where route loading skeletons show, since `next dev` does not
 *   prefetch. Both use their own folder, `apps/web/.next-verify`, so a
 *   `next dev` on `.next` keeps serving beside them. One stack per checkout.
 * - When both answer, it prints the URLs, signs in with `verify:session`
 *   (`--theme` stores the theme on the web origin), and runs the command in
 *   the foreground with `VERIFY_WEB_URL`, `VERIFY_API_URL` and `VERIFY_STATE`
 *   (the Playwright storageState file) in its environment.
 * - When the command exits, fails, runs past `--timeout` (default 600 s; exit
 *   124), or this gets Ctrl-C or SIGTERM (130, 143), every process the stack
 *   started is stopped, with its children (`process-group.ts`). The exit code
 *   is the command's, or 125 when the stack itself failed: a busy port, a
 *   server that never answered, a failed build or sign-in. The state file is deleted; the server logs are kept, and their
 *   folder is printed.
 *
 * A busy port is refused before anything starts: pick free ones, and never
 * the owner's 3000/3001.
 */

import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { type Server, withSupervisor } from "./process-group";

type Env = Record<string, string | undefined>;

export type StackArgs = {
  webPort: number;
  apiPort: number;
  prod: boolean;
  theme: "light" | "dark" | undefined;
  timeoutSeconds: number;
  command: string[];
};

type Step = { command: string[]; cwd: string; env: Env };

export type StackPlan = {
  webUrl: string;
  apiUrl: string;
  api: Step;
  /** Production mode only: the build `web` then serves. */
  build: Step | undefined;
  web: Step;
  session: Step;
  script: { command: string[]; env: Env };
};

const USAGE =
  "Usage: bun run verify:stack --web <port> --api <port> [--prod] " +
  "[--theme light|dark] [--timeout <seconds>] -- <command…>";

/** The web app's build folder for a stack, beside `.next` and `.next-check`. */
const DIST_DIR = ".next-verify";

/** The longest `--timeout`, in seconds; `setTimeout` overflows near 25 days. */
const DAY = 24 * 60 * 60;

function port(flag: string, raw: string | undefined): number {
  const value = Number(raw);
  if (!raw || !/^\d+$/.test(raw))
    throw new Error(`${flag} takes a port number.`);
  if (value < 1024 || value > 65535)
    throw new Error(`${flag} ${raw}: pick a port from 1024 to 65535.`);
  return value;
}

export function parseStackArgs(argv: string[]): StackArgs {
  const dash = argv.indexOf("--");
  const flags = dash === -1 ? argv : argv.slice(0, dash);
  const command = dash === -1 ? [] : argv.slice(dash + 1);

  let web: string | undefined;
  let api: string | undefined;
  let prod = false;
  let theme: string | undefined;
  let timeout = "600";
  for (let i = 0; i < flags.length; i++) {
    const flag = flags[i];
    if (flag === "--web") web = flags[++i];
    else if (flag === "--api") api = flags[++i];
    else if (flag === "--prod") prod = true;
    else if (flag === "--theme") theme = flags[++i];
    else if (flag === "--timeout") timeout = flags[++i] ?? "";
    else throw new Error(`Unknown option ${flag}.`);
  }

  const webPort = port("--web", web);
  const apiPort = port("--api", api);
  if (webPort === apiPort)
    throw new Error("--web and --api must differ: they are two servers.");
  if (theme !== undefined && theme !== "light" && theme !== "dark")
    throw new Error(`--theme is "light" or "dark", not "${theme}".`);
  const timeoutSeconds = Number(timeout);
  if (!/^\d+$/.test(timeout) || timeoutSeconds <= 0 || timeoutSeconds > DAY)
    throw new Error(
      `--timeout takes a whole number of seconds, from 1 to ${DAY}.`
    );
  if (command.length === 0)
    throw new Error("Give the command to run after `--`.");

  return { webPort, apiPort, prod, theme, timeoutSeconds, command };
}

export function stackPlan(
  args: StackArgs,
  paths: { repoRoot: string; state: string },
  shell: Env
): StackPlan {
  const webUrl = `http://localhost:${args.webPort}`;
  const apiUrl = `http://localhost:${args.apiPort}`;
  const apiDir = join(paths.repoRoot, "apps/api");
  const webDir = join(paths.repoRoot, "apps/web");

  // `next` sets NODE_ENV itself and refuses an unexpected one.
  const { NODE_ENV: _, ...withoutNodeEnv } = shell;
  const webEnv: Env = {
    ...withoutNodeEnv,
    NEXT_PUBLIC_API_URL: apiUrl,
    NEXT_DIST_DIR: DIST_DIR,
  };
  const { VERIFY_THEME: __, ...withoutTheme } = shell;

  return {
    webUrl,
    apiUrl,
    api: {
      command: ["bun", "run", "serve:app", String(args.apiPort)],
      cwd: apiDir,
      env: { ...shell, NODE_ENV: "test", CORS_ORIGINS: webUrl },
    },
    build: args.prod
      ? { command: ["bun", "run", "build"], cwd: webDir, env: webEnv }
      : undefined,
    web: {
      // `bun run dev` is `next dev --port 3000`; the `--port` appended here
      // comes last and wins. (`bunx next dev` broke a worktree's `.next`.)
      command: [
        "bun",
        "run",
        args.prod ? "start" : "dev",
        "--port",
        String(args.webPort),
      ],
      cwd: webDir,
      env: webEnv,
    },
    session: {
      command: [
        "bun",
        "run",
        "verify:session",
        paths.state,
        "--web",
        webUrl,
        "--api",
        apiUrl,
      ],
      cwd: apiDir,
      env: {
        ...withoutTheme,
        NODE_ENV: "test",
        ...(args.theme ? { VERIFY_THEME: args.theme } : {}),
      },
    },
    script: {
      command: args.command,
      env: {
        ...shell,
        VERIFY_WEB_URL: webUrl,
        VERIFY_API_URL: apiUrl,
        VERIFY_STATE: paths.state,
      },
    },
  };
}

/* ---------------------------------------------------------------------------
 * The impure half: the lock, the ports, the servers.
 */

/** Free when this process can listen on it (any address, IPv4 and IPv6). */
function portFree(port: number): Promise<boolean> {
  return new Promise((done) => {
    const server = createServer();
    server.once("error", () => done(false));
    server.listen(port, () => server.close(() => done(true)));
  });
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/**
 * One stack per checkout: they would share `.next-verify`. The lock is a
 * folder in this worktree's own git dir, so it is never in the tree, and a
 * lock whose owner is gone is taken over.
 */
function takeLock(repoRoot: string): () => void {
  const gitDir = execFileSync("git", ["rev-parse", "--absolute-git-dir"], {
    cwd: repoRoot,
    encoding: "utf8",
  }).trim();
  const lock = join(gitDir, "verify-stack.lock");
  // Made whole, pid inside, then renamed into place: a rival never sees a
  // lock without its owner.
  const mine = `${lock}.${process.pid}`;
  mkdirSync(mine, { recursive: true });
  writeFileSync(join(mine, "pid"), String(process.pid));
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      renameSync(mine, lock);
      return () => rmSync(lock, { recursive: true, force: true });
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== "EEXIST" && code !== "ENOTEMPTY") {
        rmSync(mine, { recursive: true, force: true });
        throw error;
      }
      let pid = 0;
      try {
        pid = Number(readFileSync(join(lock, "pid"), "utf8"));
      } catch {
        // Released between the rename and this read: try again.
      }
      if (pid > 0 && alive(pid)) {
        rmSync(mine, { recursive: true, force: true });
        throw new Error(
          `Another verify:stack (pid ${pid}) runs in this checkout. ` +
            "Wait for it, or run this one from another worktree."
        );
      }
      if (pid > 0) rmSync(lock, { recursive: true, force: true });
    }
  }
  rmSync(mine, { recursive: true, force: true });
  throw new Error("Could not take the verify:stack lock.");
}

function tail(file: string, lines = 40): string {
  try {
    return readFileSync(file, "utf8")
      .trimEnd()
      .split("\n")
      .slice(-lines)
      .join("\n");
  } catch {
    return "(no output)";
  }
}

/** Wait until `url` answers as `ready` says, failing early if `server` exits. */
async function waitFor(
  url: string,
  ready: (status: number) => boolean,
  server: Server,
  log: string,
  timeoutMs: number
) {
  let exited = false;
  void server.exited.then(() => (exited = true));
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (exited)
      throw new Error(
        `[${server.name}] exited before it answered:\n${tail(log)}`
      );
    try {
      const response = await fetch(url, {
        redirect: "manual",
        signal: AbortSignal.timeout(5000),
      });
      if (ready(response.status)) return;
    } catch {
      // Not listening yet.
    }
    await Bun.sleep(500);
  }
  throw new Error(
    `[${server.name}] did not answer ${url} within ${timeoutMs / 1000}s:\n${tail(log)}`
  );
}

/** The exit code when the stack itself fails (a busy port, a server that does
 *  not answer, a failed build or sign-in), so it never reads as the check's. */
export const STACK_FAILED = 125;

const READY_MS = 180_000;
const BUILD_MS = 15 * 60_000;

async function main(): Promise<number> {
  let args: StackArgs;
  try {
    args = parseStackArgs(process.argv.slice(2));
  } catch (error) {
    console.error(`${(error as Error).message}\n${USAGE}`);
    return 2;
  }

  const repoRoot = resolve(import.meta.dir, "..");
  let release: () => void;
  try {
    release = takeLock(repoRoot);
  } catch (error) {
    console.error((error as Error).message);
    return STACK_FAILED;
  }
  for (const p of [args.webPort, args.apiPort])
    if (!(await portFree(p))) {
      release();
      console.error(`Port ${p} is in use. Pick another; nothing was started.`);
      return STACK_FAILED;
    }

  const dir = mkdtempSync(join(tmpdir(), `verify-stack-${args.webPort}-`));
  const state = join(dir, "state.json");
  const logs = {
    api: join(dir, "api.log"),
    web: join(dir, "web.log"),
    build: join(dir, "build.log"),
  };
  const plan = stackPlan(args, { repoRoot, state }, process.env);
  console.error(`[stack] logs in ${dir}`);

  /* Also on the `exit` event: after Ctrl-C or SIGTERM the supervisor ends the
     process itself, and the state file holds a live session. */
  let cleaned = false;
  const cleanUp = () => {
    if (cleaned) return;
    cleaned = true;
    rmSync(state, { force: true });
    release();
    console.error(`[stack] stopped; logs kept in ${dir}`);
  };
  process.once("exit", cleanUp);

  try {
    return await withSupervisor(async (s) => {
      // The API first: `serve:app` refuses a missing or unseeded test
      // database, which then stops the stack before a build is spent.
      const api = s.start("api", plan.api.command, {
        ...plan.api,
        log: logs.api,
      });
      await waitFor(
        `${plan.apiUrl}/health`,
        (status) => status === 200,
        api,
        logs.api,
        READY_MS
      );

      if (plan.build) {
        console.error("[stack] building the web app (--prod)…");
        const built = await s.run(plan.build.command, {
          ...plan.build,
          log: logs.build,
          timeoutMs: BUILD_MS,
        });
        if (built !== 0)
          throw new Error(`[build] failed (${built}):\n${tail(logs.build)}`);
      }

      const web = s.start("web", plan.web.command, {
        ...plan.web,
        log: logs.web,
      });

      await waitFor(
        `${plan.webUrl}/login`,
        (status) => status < 500,
        web,
        logs.web,
        READY_MS
      );
      console.error(
        `[stack] web ${plan.webUrl} · api ${plan.apiUrl} (${args.prod ? "production build" : "dev"})`
      );

      const signedIn = await s.run(plan.session.command, {
        ...plan.session,
        timeoutMs: 60_000,
      });
      if (signedIn !== 0)
        throw new Error(
          "[stack] could not sign in. Is this checkout's test database " +
            "seeded? (`NODE_ENV=test bun run db:seed` in apps/api)"
        );

      return s.run(plan.script.command, {
        env: plan.script.env,
        timeoutMs: args.timeoutSeconds * 1000,
      });
    });
  } catch (error) {
    console.error((error as Error).message);
    return STACK_FAILED;
  } finally {
    cleanUp();
  }
}

if (import.meta.main) process.exit(await main());
