import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * The seam is the script as `verify:stack` runs it: a command line and an
 * environment in, a storageState file out. A stand-in API answers the login
 * the way the real one does, so nothing here needs a database.
 */
const dir = mkdtempSync(join(tmpdir(), "verify-session-"));
const script = join(import.meta.dir, "verify-session.ts");

const logins: string[] = [];
const api = Bun.serve({
  port: 0,
  fetch(request) {
    const url = new URL(request.url);
    if (url.pathname !== "/v1/auth/login")
      return new Response("not found", { status: 404 });
    logins.push(url.origin);
    return Response.json(
      {
        principal: {
          roleId: "r1",
          roles: [{ id: "r1", name: "Superadmin" }],
        },
      },
      { headers: { "set-cookie": "universe_session=abc; Path=/; HttpOnly" } }
    );
  },
});
afterAll(() => {
  api.stop(true);
  rmSync(dir, { recursive: true, force: true });
});

let n = 0;
async function signIn(args: string[], env: Record<string, string> = {}) {
  const state = join(dir, `state-${n++}.json`);
  const proc = Bun.spawn(["bun", script, state, ...args], {
    env: {
      PATH: process.env.PATH ?? "",
      VERIFY_LOGIN: "checker",
      VERIFY_PASSWORD: "not-a-real-one",
      ...env,
    },
    stdout: "pipe",
    stderr: "pipe",
  });
  const code = await proc.exited;
  const stderr = await new Response(proc.stderr).text();
  const written = code === 0 ? JSON.parse(readFileSync(state, "utf8")) : null;
  return { code, stderr, state: written };
}

describe("verify-session", () => {
  test("--web and --api win over the environment: the theme lands on the web origin given", async () => {
    const { code, state } = await signIn(
      ["--web", "http://localhost:4100/some/page", "--api", api.url.origin],
      {
        VERIFY_THEME: "dark",
        VERIFY_WEB_URL: "http://localhost:3000",
        VERIFY_API_URL: "http://localhost:1",
      }
    );
    expect(code).toBe(0);
    expect(logins.at(-1)).toBe(api.url.origin);
    expect(state.origins).toEqual([
      {
        origin: "http://localhost:4100",
        localStorage: [{ name: "universe-theme", value: "dark" }],
      },
    ]);
  });

  test("without them it still reads VERIFY_WEB_URL and VERIFY_API_URL", async () => {
    const { code, state } = await signIn([], {
      VERIFY_THEME: "light",
      VERIFY_WEB_URL: "http://localhost:4200",
      VERIFY_API_URL: api.url.origin,
    });
    expect(code).toBe(0);
    expect(state.origins[0].origin).toBe("http://localhost:4200");
  });

  test.each([
    [["--web"], "--web"],
    [["--web", "not a url"], "--web"],
    [["--api", "localhost:4101"], "--api"],
    [["--port", "4100"], "--port"],
  ])("refuses %j", async (args, message) => {
    const { code, stderr } = await signIn(args);
    expect(code).not.toBe(0);
    expect(stderr).toContain(message);
  });
});
