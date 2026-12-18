/**
 * What the logger writes for an error, above all one from a failed query
 * (#272): the query is identifiable and Postgres's reason readable, while the
 * values bound to it never reach the destination. Output is captured through
 * the injected destination, so no test reaches into Pino.
 */

import { describe, expect, test } from "bun:test";
import { DrizzleQueryError } from "drizzle-orm";
import type { Logger } from "pino";
import postgres from "postgres";

import { createLogger } from "../logger";

const SQL = 'update "users" set "password_hash" = $1 where "nik" = $2';
/** The second value imitates a stack frame, so no line-based cut is enough. */
const BOUND = ["argon2id$bound-hash", "bound-first-line\n    at bound-frame"];
const BOUND_TEXT = ["bound-hash", "bound-first-line", "bound-frame"];

/** The error postgres.js raises for a refusal, with the fields Postgres sent. */
function refusal(): Error {
  const PostgresError = postgres.PostgresError as unknown as new (
    fields: Record<string, string>
  ) => Error;
  return new PostgresError({
    message:
      'duplicate key value violates unique constraint "users_nik_unique"',
    severity: "ERROR",
    code: "23505",
    detail: "Key (nik)=(detail-nik) already exists.",
    where: "unnamed portal parameter $2 = 'where-nik'",
    table_name: "users",
    constraint_name: "users_nik_unique",
  });
}

const failedQuery = () => new DrizzleQueryError(SQL, BOUND, refusal());

type Line = { msg?: string; err: Record<string, unknown> };

/** The raw text of one log call, and the one JSON object it must be. */
function logged(call: (log: Logger) => void): {
  output: string;
  line: Line;
} {
  const written: string[] = [];
  const log = createLogger(
    { level: "info", pretty: false },
    { write: (line: string) => void written.push(line) }
  );
  call(log);
  const output = written.join("");
  expect(output.trimEnd().split("\n")).toHaveLength(1);
  return { output, line: JSON.parse(output) as Line };
}

function expectNoBoundValue(output: string): void {
  for (const value of BOUND_TEXT) expect(output).not.toContain(value);
}

describe("a failed query", () => {
  test("is written without its bound values, its SQL once", () => {
    const { output, line } = logged((log) =>
      log.error({ err: failedQuery() }, "request failed")
    );

    expectNoBoundValue(output);
    expect(output.split('update \\"users\\"')).toHaveLength(2);
    expect(line.err).not.toHaveProperty("params");
    expect(line.err.type).toBe("DrizzleQueryError");
    expect(line.err.message).toContain(SQL);
    expect(line.err.stack).toContain("\n    at ");
    expect(line.err.stack).toContain("logger.errors.test.ts");
  });

  test("keeps Postgres's message, code and names, not the row it quotes", () => {
    const { output, line } = logged((log) =>
      log.error({ err: failedQuery() }, "request failed")
    );

    expect(line.err.message).toContain(
      'duplicate key value violates unique constraint "users_nik_unique"'
    );
    expect(line.err.postgres).toEqual({
      code: "23505",
      table: "users",
      constraint: "users_nik_unique",
    });
    expect(output).not.toContain("detail-nik");
    expect(output).not.toContain("where-nik");
  });

  test("is cleaned when another error wraps it", () => {
    const wrapped = new Error("sync failed", { cause: failedQuery() });
    const { output, line } = logged((log) =>
      log.error({ err: wrapped }, "request failed")
    );

    expectNoBoundValue(output);
    expect(output).not.toContain("detail-nik");
    expect(line.err.type).toBe("Error");
    expect(line.err.message).toStartWith(`sync failed: Failed query: ${SQL}`);
    expect(line.err.postgres).toMatchObject({ code: "23505" });
  });

  test("is cleaned wherever the logged error holds it", () => {
    const holding = (fields: object) =>
      Object.assign(new Error("carrier"), fields);
    const holders: Record<string, unknown> = {
      "an aggregate": new AggregateError([failedQuery()], "two failed"),
      "a field": holding({ reason: failedQuery() }),
      "an object in a field": holding({ context: { error: failedQuery() } }),
      "a nested array": holding({ tries: [[failedQuery()]] }),
      "a settled result": holding({
        results: [{ status: "rejected", reason: failedQuery() }],
      }),
      "an object as the cause": holding({ cause: { error: failedQuery() } }),
      "a list instead of an error": [failedQuery()],
    };
    for (const [name, err] of Object.entries(holders)) {
      const { output } = logged((log) => log.error({ err }, "request failed"));
      expectNoBoundValue(output);
      expect(output, name).not.toContain("detail-nik");
      expect(output.split("Failed query: update"), name).toHaveLength(2);
    }
  });

  test("is not read out of a cause that is a function", () => {
    const err = Object.assign(new Error("carrier"), {
      cause: () => failedQuery(),
    });
    const { output } = logged((log) => log.error({ err }, "request failed"));
    expectNoBoundValue(output);
    expect(output).toContain("carrier");
  });

  test("is cleaned in the stack when its message was changed later", () => {
    const err = failedQuery();
    // Bun writes the stack when it is first read, with the message of then.
    expect(err.stack).toContain("bound-hash");
    err.message = "Failed query";
    const { output } = logged((log) => log.error({ err }, "request failed"));
    expectNoBoundValue(output);
  });

  test("is cleaned in the line's message when the caller gives none", () => {
    for (const call of [
      (log: Logger) => log.error(failedQuery()),
      (log: Logger) => log.error({ err: failedQuery() }),
      // Pino ignores an error's own `msg` and takes its message all the same.
      (log: Logger) =>
        log.error(Object.assign(failedQuery(), { msg: "own field" })),
    ]) {
      const { output, line } = logged(call);
      expectNoBoundValue(output);
      expect(line.msg).toBe(`Failed query: ${SQL}`);
    }
  });

  test("is cleaned in the fields bound to a child logger", () => {
    const { output } = logged((log) =>
      log.child({ err: failedQuery() }).error("request failed")
    );
    expectNoBoundValue(output);
  });
});

describe("an error the driver raised without Drizzle", () => {
  test("is written without the row Postgres quotes", () => {
    const { output, line } = logged((log) =>
      log.error({ err: refusal() }, "request failed")
    );

    expect(output).not.toContain("detail-nik");
    expect(output).not.toContain("where-nik");
    expect(line.err.type).toBe("PostgresError");
    expect(line.err.postgres).toMatchObject({ code: "23505" });
  });
});

describe("an error that is not a failed query", () => {
  test("keeps its type, message, stack and own fields", () => {
    const err = Object.assign(new TypeError("not a function"), { port: 4370 });
    const { line } = logged((log) => log.error({ err }, "request failed"));

    expect(line.msg).toBe("request failed");
    expect(line.err).toMatchObject({
      type: "TypeError",
      message: "not a function",
      port: 4370,
    });
    expect(line.err.stack).toContain("logger.errors.test.ts");
    expect(line.err).not.toHaveProperty("postgres");
  });

  test("is written as Pino writes it, with nothing added", () => {
    const { line: withCause } = logged((log) =>
      log.error({ err: new Error("top", { cause: "a reason" }) }, "failed")
    );
    expect(Object.keys(withCause.err).sort()).toEqual([
      "message",
      "stack",
      "type",
    ]);

    const { line: aggregate } = logged((log) =>
      log.error(
        { err: new AggregateError([new Error("one")], "all") },
        "failed"
      )
    );
    expect(aggregate.err).not.toHaveProperty("errors");
    expect(aggregate.err.aggregateErrors).toHaveLength(1);
  });

  test("is not mistaken for a plain field called message", () => {
    const { line } = logged((log) => log.error({ message: "a field" }));
    expect(line).toMatchObject({ message: "a field" });
    expect(line).not.toHaveProperty("msg");
  });

  test("survives a cause that points back at itself", () => {
    const err = new Error("loop");
    err.cause = err;
    const { line } = logged((log) => log.error({ err }, "request failed"));
    expect(line.err.message).toContain("loop");
  });
});
