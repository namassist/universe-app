/**
 * Start processes and be sure they are gone afterwards.
 *
 * Each process starts as the leader of its own process group, so stopping it
 * signals the whole group: the workers `next dev` forks and the browser a check
 * script launches go with it, which killing the one pid would leave running.
 * `withSupervisor` stops every group it started when its body returns, throws,
 * or the process gets SIGINT or SIGTERM. Nothing has to be found again by name
 * (`pgrep -f` matches the shell that runs it, and other agents' processes).
 *
 * A SIGKILL of the supervisor itself cannot be caught: that leaves the groups
 * running, as it would any process tree.
 */

import { type ChildProcess, spawn } from "node:child_process";
import { closeSync, openSync } from "node:fs";

export type StartOptions = {
  cwd?: string;
  env?: Record<string, string | undefined>;
  /** Append the process's stdout and stderr to this file. Default: discard. */
  log?: string;
};

export type RunOptions = {
  cwd?: string;
  env?: Record<string, string | undefined>;
  /** Stop the script's group and answer `TIMED_OUT` after this long. */
  timeoutMs: number;
  /** Append its output to this file instead of this terminal. */
  log?: string;
};

/** The exit code of a script stopped by its timeout, as `timeout(1)` uses. */
export const TIMED_OUT = 124;

/** How long a group has between SIGTERM and SIGKILL. */
const GRACE_MS = 5000;

export type Server = {
  name: string;
  pid: number;
  /** Settles with the exit code, or null for a signal or a failed start. */
  exited: Promise<number | null>;
};

export type Supervisor = {
  /** Start a long-running process in the background. */
  start(name: string, command: string[], options?: StartOptions): Server;
  /** Run a command in the foreground, with its output on this terminal. */
  run(command: string[], options: RunOptions): Promise<number>;
};

function launch(
  command: string[],
  options: { cwd?: string; env?: Record<string, string | undefined> },
  output: { log?: string; fallback: "inherit" | "ignore" }
): { child: ChildProcess; exited: Promise<number | null> } {
  const [file, ...args] = command;
  if (!file) throw new Error("An empty command.");
  const fd = output.log ? openSync(output.log, "a") : undefined;
  const out = fd ?? output.fallback;
  let child: ChildProcess;
  try {
    child = spawn(file, args, {
      cwd: options.cwd,
      env: options.env ?? process.env,
      detached: true,
      stdio: ["ignore", out, out],
    });
  } finally {
    // The child holds its own copy.
    if (fd !== undefined) closeSync(fd);
  }
  // Never rejects: a command that cannot start (ENOENT) settles as exited
  // with null, like one ended by a signal, so no caller leaves it unhandled.
  const exited = new Promise<number | null>((resolve) => {
    child.once("error", (error) => {
      console.error(`[supervisor] ${file}: ${error.message}`);
      resolve(null);
    });
    child.once("exit", (code, signal) => resolve(signal ? null : code));
  });
  return { child, exited };
}

function groupExists(pid: number): boolean {
  try {
    process.kill(-pid, 0);
    return true;
  } catch {
    return false;
  }
}

function signalGroup(pid: number, signal: NodeJS.Signals) {
  try {
    process.kill(-pid, signal);
  } catch {
    // Already gone.
  }
}

/** SIGTERM the group, then SIGKILL whatever is left after the grace period. */
async function stopGroup(pid: number, exited: Promise<unknown>) {
  if (!groupExists(pid)) return;
  signalGroup(pid, "SIGTERM");
  const deadline = Date.now() + GRACE_MS;
  await Promise.race([exited, Bun.sleep(GRACE_MS)]).catch(() => {});
  while (groupExists(pid) && Date.now() < deadline) await Bun.sleep(50);
  if (groupExists(pid)) signalGroup(pid, "SIGKILL");
}

export async function withSupervisor<T>(
  body: (supervisor: Supervisor) => Promise<T>
): Promise<T> {
  const groups: { pid: number; exited: Promise<unknown> }[] = [];
  const track = (pid: number | undefined, exited: Promise<unknown>) => {
    if (pid !== undefined) groups.push({ pid, exited });
  };

  const supervisor: Supervisor = {
    start(name, command, options = {}) {
      const { child, exited } = launch(command, options, {
        log: options.log,
        fallback: "ignore",
      });
      track(child.pid, exited);
      return { name, pid: child.pid ?? -1, exited };
    },
    async run(command, options) {
      const { child, exited } = launch(command, options, {
        log: options.log,
        fallback: "inherit",
      });
      track(child.pid, exited);
      let timer: Timer | undefined;
      const timedOut = new Promise<"timeout">((resolve) => {
        timer = setTimeout(() => resolve("timeout"), options.timeoutMs);
      });
      const outcome = await Promise.race([exited, timedOut]);
      clearTimeout(timer);
      if (outcome === "timeout") {
        console.error(
          `[supervisor] stopped after ${Math.round(options.timeoutMs / 1000)}s: ${command.join(" ")}`
        );
        if (child.pid !== undefined) await stopGroup(child.pid, exited);
        return TIMED_OUT;
      }
      return outcome ?? 1;
    },
  };

  const stopAll = () =>
    Promise.all(groups.map((g) => stopGroup(g.pid, g.exited)));

  /* Once a signal arrives the process ends with the shell's 128 + its number,
     whatever the body goes on to return: a body whose script was just stopped
     would otherwise race the handler with its own exit code. A second signal
     (`bun run` forwards Ctrl-C to a child the terminal already reached) joins
     the stop under way. Cleanup that must outlive this belongs in a
     `process.on("exit")` handler. */
  let stopping: Promise<never> | undefined;
  const onSignal = (signal: "SIGINT" | "SIGTERM") => {
    if (stopping) return;
    console.error(`[supervisor] ${signal}: stopping everything it started`);
    stopping = stopAll().then(() =>
      process.exit(signal === "SIGINT" ? 130 : 143)
    );
  };
  const onInt = () => onSignal("SIGINT");
  const onTerm = () => onSignal("SIGTERM");
  process.on("SIGINT", onInt);
  process.on("SIGTERM", onTerm);

  try {
    return await body(supervisor);
  } finally {
    await stopAll();
    if (stopping) await stopping;
    process.off("SIGINT", onInt);
    process.off("SIGTERM", onTerm);
  }
}
