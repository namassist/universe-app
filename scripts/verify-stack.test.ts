import { describe, expect, test } from "bun:test";
import { parseStackArgs, stackPlan } from "./verify-stack";

/**
 * The pure half of `verify:stack`: what the command line means, and which
 * command and environment each process of the stack gets. Starting them is
 * `process-group.ts`'s job and is tested there.
 */

describe("parseStackArgs", () => {
  test("reads the ports, the mode, the theme, the timeout and the command", () => {
    expect(
      parseStackArgs([
        "--web",
        "4100",
        "--api",
        "4101",
        "--prod",
        "--theme",
        "dark",
        "--timeout",
        "90",
        "--",
        "bun",
        "check.mjs",
        "--flag",
      ])
    ).toEqual({
      webPort: 4100,
      apiPort: 4101,
      prod: true,
      theme: "dark",
      timeoutSeconds: 90,
      command: ["bun", "check.mjs", "--flag"],
    });
  });

  test("defaults to dev mode, no theme and a ten-minute timeout", () => {
    expect(
      parseStackArgs(["--web", "4100", "--api", "4101", "--", "node", "c.mjs"])
    ).toEqual({
      webPort: 4100,
      apiPort: 4101,
      prod: false,
      theme: undefined,
      timeoutSeconds: 600,
      command: ["node", "c.mjs"],
    });
  });

  test.each([
    [["--api", "4101", "--", "x"], "--web"],
    [["--web", "4100", "--", "x"], "--api"],
    [["--web", "4100", "--api", "4100", "--", "x"], "differ"],
    [["--web", "80", "--api", "4101", "--", "x"], "1024"],
    [["--web", "41o0", "--api", "4101", "--", "x"], "--web"],
    [["--web", "4100", "--api", "4101"], "command"],
    [["--web", "4100", "--api", "4101", "--"], "command"],
    [["--web", "4100", "--api", "4101", "--theme", "blue", "--", "x"], "theme"],
    [
      ["--web", "4100", "--api", "4101", "--timeout", "0", "--", "x"],
      "timeout",
    ],
    // Past a day `setTimeout` would overflow and fire at once.
    [
      ["--web", "4100", "--api", "4101", "--timeout", "3000000", "--", "x"],
      "timeout",
    ],
    [["--web", "4100", "--api", "4101", "--port", "1", "--", "x"], "--port"],
  ])("refuses %j", (argv, message) => {
    expect(() => parseStackArgs(argv)).toThrow(message);
  });
});

describe("stackPlan", () => {
  const paths = { repoRoot: "/repo", state: "/tmp/stack/state.json" };
  const args = {
    webPort: 4100,
    apiPort: 4101,
    prod: false,
    theme: undefined,
    timeoutSeconds: 600,
    command: ["node", "check.mjs"],
  };
  // A shell that has NODE_ENV=test set must not leak it into the web app.
  const shell = { PATH: "/bin", NODE_ENV: "test", NEXT_DIST_DIR: ".next" };

  test("the API serves the test database and lets the web origin in", () => {
    const { api, apiUrl } = stackPlan(args, paths, shell);
    expect(apiUrl).toBe("http://localhost:4101");
    expect(api.cwd).toBe("/repo/apps/api");
    expect(api.command).toEqual(["bun", "run", "serve:app", "4101"]);
    expect(api.env).toMatchObject({
      PATH: "/bin",
      NODE_ENV: "test",
      CORS_ORIGINS: "http://localhost:4100",
    });
  });

  test("the web app calls that API, builds into its own folder, and keeps no NODE_ENV", () => {
    const { web, webUrl, build } = stackPlan(args, paths, shell);
    expect(webUrl).toBe("http://localhost:4100");
    expect(build).toBeUndefined();
    expect(web.cwd).toBe("/repo/apps/web");
    expect(web.command).toEqual(["bun", "run", "dev", "--port", "4100"]);
    expect(web.env).toMatchObject({
      PATH: "/bin",
      NEXT_PUBLIC_API_URL: "http://localhost:4101",
      NEXT_DIST_DIR: ".next-verify",
    });
    expect(web.env.NODE_ENV).toBeUndefined();
  });

  test("production mode builds first, with the same API URL, then serves the build", () => {
    const { web, build } = stackPlan({ ...args, prod: true }, paths, shell);
    expect(build?.cwd).toBe("/repo/apps/web");
    expect(build?.command).toEqual(["bun", "run", "build"]);
    expect(build?.env).toMatchObject({
      NEXT_PUBLIC_API_URL: "http://localhost:4101",
      NEXT_DIST_DIR: ".next-verify",
    });
    expect(build?.env.NODE_ENV).toBeUndefined();
    expect(web.command).toEqual(["bun", "run", "start", "--port", "4100"]);
  });

  test("the session signs in against this stack's URLs, with the theme when one is asked", () => {
    const plain = stackPlan(args, paths, shell).session;
    expect(plain.cwd).toBe("/repo/apps/api");
    expect(plain.command).toEqual([
      "bun",
      "run",
      "verify:session",
      "/tmp/stack/state.json",
      "--web",
      "http://localhost:4100",
      "--api",
      "http://localhost:4101",
    ]);
    expect(plain.env.NODE_ENV).toBe("test");
    expect(plain.env.VERIFY_THEME).toBeUndefined();

    const dark = stackPlan({ ...args, theme: "dark" }, paths, {
      ...shell,
      VERIFY_THEME: "light",
    }).session;
    expect(dark.env.VERIFY_THEME).toBe("dark");
  });

  test("the script is told the URLs and where the signed-in state is", () => {
    const { script } = stackPlan(args, paths, shell);
    expect(script.command).toEqual(["node", "check.mjs"]);
    expect(script.env).toMatchObject({
      PATH: "/bin",
      VERIFY_WEB_URL: "http://localhost:4100",
      VERIFY_API_URL: "http://localhost:4101",
      VERIFY_STATE: "/tmp/stack/state.json",
    });
  });
});
