/**
 * What the logger writes to its destination: credentials censored, one JSON
 * object per line, and nothing at level `silent`. Output is captured through
 * the injected destination, so no test reaches into Pino.
 */

import { describe, expect, spyOn, test } from "bun:test";

import { createLogger } from "../logger";

function capture() {
  const written: string[] = [];
  return {
    written,
    destination: { write: (line: string) => void written.push(line) },
  };
}

describe("a credential-bearing field", () => {
  test("is censored and its value never reaches the destination", () => {
    const { written, destination } = capture();
    const log = createLogger({ level: "info", pretty: false }, destination);

    log.info(
      {
        password: "hunter2-top",
        passwordHash: "argon2id$hash-top",
        token: "token-top",
        authorization: "Bearer bearer-top",
        cookie: "sid=cookie-top",
        sessionId: "session-top",
        user: {
          password: "hunter2-nested",
          passwordHash: "argon2id$hash-nested",
          token: "token-nested",
          authorization: "Bearer bearer-nested",
          cookie: "sid=cookie-nested",
          sessionId: "session-nested",
        },
      },
      "sign in"
    );

    const output = written.join("");
    for (const secret of [
      "hunter2-top",
      "argon2id$hash-top",
      "token-top",
      "bearer-top",
      "cookie-top",
      "session-top",
      "hunter2-nested",
      "argon2id$hash-nested",
      "token-nested",
      "bearer-nested",
      "cookie-nested",
      "session-nested",
    ]) {
      expect(output).not.toContain(secret);
    }
    expect(output).toContain("sign in");
  });
});

describe("a production logger", () => {
  test("writes exactly one JSON object per line", () => {
    const { written, destination } = capture();
    const log = createLogger({ level: "info", pretty: false }, destination);

    log.info({ method: "GET" }, "first");
    log.error({ status: 500, message: "line one\nline two" }, "second");

    const lines = written.join("").split("\n");
    expect(lines.pop()).toBe("");
    expect(lines).toHaveLength(2);
    const [first, second] = lines.map((line) => JSON.parse(line));
    expect(first).toMatchObject({ msg: "first", method: "GET" });
    expect(second).toMatchObject({ msg: "second", status: 500 });
  });
});

describe("a silent logger", () => {
  test("writes nothing, whatever the level of the call", () => {
    const { written, destination } = capture();
    const log = createLogger({ level: "silent", pretty: false }, destination);

    log.fatal("fatal");
    log.error("error");
    log.info("info");

    expect(written).toEqual([]);
  });
});

describe("a logger with no destination given", () => {
  test("writes to standard output at the time of the call", () => {
    const log = createLogger({ level: "info", pretty: false });
    // Spied on after the logger exists: the lookup happens on every write.
    const stdout = spyOn(process.stdout, "write").mockImplementation(
      () => true
    );
    try {
      log.info("to the terminal");
      expect(stdout).toHaveBeenCalledTimes(1);
      expect(String(stdout.mock.calls[0]?.[0])).toContain("to the terminal");
    } finally {
      stdout.mockRestore();
    }
  });
});
