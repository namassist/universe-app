import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TIMED_OUT, withSupervisor } from "./process-group";

/**
 * The seam is `withSupervisor`: whatever the body starts is gone when it
 * returns, throws or times out. Each dummy server is a shell that leaves a
 * `sleep` grandchild behind, the way `next dev` leaves its workers, and writes
 * both pids to a file so the test can look for them afterwards.
 */
const dir = mkdtempSync(join(tmpdir(), "process-group-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

let n = 0;
function pidFile() {
  return join(dir, `pids-${n++}`);
}

/** A shell that records its own pid and a background `sleep`'s, then waits. */
function server(pids: string) {
  return [
    "sh",
    "-c",
    `sleep 1000 & echo $! >> ${pids}; echo $$ >> ${pids}; wait`,
  ];
}

async function pidsIn(file: string, count: number): Promise<number[]> {
  for (let i = 0; i < 100; i++) {
    const text = (() => {
      try {
        return readFileSync(file, "utf8");
      } catch {
        return "";
      }
    })();
    const pids = text.split("\n").filter(Boolean).map(Number);
    if (pids.length >= count) return pids;
    await Bun.sleep(20);
  }
  throw new Error(`${file} never held ${count} pids`);
}

/** Alive and not a zombie: `kill -0` succeeds on a zombie, `/proc` says Z. */
function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
  } catch {
    return false;
  }
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
    return stat.slice(stat.lastIndexOf(")") + 2)[0] !== "Z";
  } catch {
    return false;
  }
}

async function expectGone(pids: number[]) {
  for (let i = 0; i < 100 && pids.some(alive); i++) await Bun.sleep(20);
  expect(pids.filter(alive)).toEqual([]);
}

describe("withSupervisor", () => {
  test("returns the script's exit code and stops every server it started", async () => {
    const pids = pidFile();
    const code = await withSupervisor(async (s) => {
      s.start("server", server(pids));
      await pidsIn(pids, 2);
      return s.run(["sh", "-c", "exit 3"], { timeoutMs: 5000 });
    });
    expect(code).toBe(3);
    await expectGone(await pidsIn(pids, 2));
  });

  test("a script past its timeout is stopped, children included, and answers 124", async () => {
    const pids = pidFile();
    const started = Date.now();
    const code = await withSupervisor((s) =>
      s.run(server(pids), { timeoutMs: 300 })
    );
    expect(code).toBe(TIMED_OUT);
    expect(TIMED_OUT).toBe(124);
    expect(Date.now() - started).toBeLessThan(4000);
    await expectGone(await pidsIn(pids, 2));
  });

  test("a body that throws still stops its servers, and the error comes through", async () => {
    const pids = pidFile();
    const run = withSupervisor(async (s) => {
      s.start("server", server(pids));
      await pidsIn(pids, 2);
      throw new Error("the check crashed");
    });
    await expect(run).rejects.toThrow("the check crashed");
    await expectGone(await pidsIn(pids, 2));
  });

  test("a command that cannot start settles as exited, with no unhandled rejection", async () => {
    const server = await withSupervisor(async (s) => {
      const missing = s.start("missing", ["/nonexistent/verify-stack-binary"]);
      expect(await missing.exited).toBeNull();
      return missing;
    });
    expect(server.name).toBe("missing");
    const code = await withSupervisor((s) =>
      s.run(["/nonexistent/verify-stack-binary"], { timeoutMs: 5000 })
    );
    expect(code).toBe(1);
  });

  for (const [signal, code] of [
    ["SIGINT", 130],
    ["SIGTERM", 143],
  ] as const) {
    test(`${signal} to the supervisor stops the servers and the script, and exits ${code} whatever the body returns`, async () => {
      const serverPids = pidFile();
      const scriptPids = pidFile();
      const harness = join(dir, `harness-${n++}.ts`);
      await Bun.write(
        harness,
        `import { withSupervisor } from ${JSON.stringify(join(import.meta.dir, "process-group.ts"))};
// As verify-stack does: the body's own result must not win over the signal.
process.exit(await withSupervisor(async (s) => {
  s.start("server", ${JSON.stringify(server(serverPids))});
  return s.run(${JSON.stringify(server(scriptPids))}, { timeoutMs: 60000 });
}));`
      );
      const proc = Bun.spawn(["bun", harness], {
        stdout: "ignore",
        stderr: "pipe",
      });
      const pids = [
        ...(await pidsIn(serverPids, 2)),
        ...(await pidsIn(scriptPids, 2)),
      ];
      // Ctrl-C reaches a process twice under `bun run`: once from the
      // terminal, once forwarded by the wrapper.
      proc.kill(signal);
      proc.kill(signal);
      expect(await proc.exited).toBe(code);
      const stderr = await new Response(proc.stderr).text();
      expect(stderr.match(/stopping everything/g)).toHaveLength(1);
      await expectGone(pids);
    });
  }
});
