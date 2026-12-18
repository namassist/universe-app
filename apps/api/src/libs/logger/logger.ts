import { createRequire } from "node:module";
import { Writable } from "node:stream";

import pino, { type DestinationStream, type Logger } from "pino";

import { env, type LogLevel } from "../../env";
import { messageOfError, serializeError } from "./logged-error";

export type LoggerOptions = {
  level: LogLevel;
  /** Human-readable, coloured output for a developer's terminal. */
  pretty: boolean;
};

/** Field names that carry a credential, censored wherever the caller logs them. */
const SECRET_FIELDS = [
  "password",
  "passwordHash",
  "token",
  "authorization",
  "cookie",
  "sessionId",
];

/**
 * Where lines go by default: standard output, looked up on every write so a
 * test can observe it by spying on `process.stdout.write`.
 */
const stdout: DestinationStream = {
  write: (line) => {
    process.stdout.write(line);
  },
};

/**
 * A logger writing to `destination`. In production (`pretty: false`) every
 * call is one JSON object on one line. The redaction is a safety net behind the
 * rule never to log a secret, not a replacement for it: it covers the listed
 * names at the top level and one level down.
 *
 * An error is logged under `err` (or as the only argument), where the values
 * bound to a failed query are dropped from it, except one that Postgres quotes
 * in its own message (ADR-0017). `redact` cannot do that: it censors a field by
 * name, and those values are part of the message's text.
 */
export function createLogger(
  { level, pretty }: LoggerOptions,
  destination: DestinationStream = stdout
): Logger {
  return pino(
    {
      level,
      redact: SECRET_FIELDS.flatMap((name) => [name, `*.${name}`]),
      serializers: { err: serializeError },
      hooks: {
        logMethod(args, method) {
          const [fields, message] = args as unknown[];
          const own =
            message === undefined ? messageOfError(fields) : undefined;
          if (own === undefined) method.apply(this, args);
          else method.apply(this, [fields, own]);
        },
      },
    },
    pretty ? prettyStream(destination) : destination
  );
}

const nodeRequire = createRequire(import.meta.url);

/**
 * pino-pretty is a development dependency, so it is loaded only when asked for
 * and never in production. It runs in this process as a stream: Pino's worker
 * thread transport is a risk under Bun.
 */
function prettyStream(destination: DestinationStream): DestinationStream {
  const pinoPretty = nodeRequire("pino-pretty") as typeof import("pino-pretty");
  // pino-pretty pipes into a real stream, so wrap the plain destination in one.
  const sink = new Writable({
    write(chunk: Buffer, _encoding, done) {
      destination.write(chunk.toString());
      done();
    },
  });
  return pinoPretty({ colorize: true, destination: sink });
}

/** The API's logger, configured from `env`. Silent under `bun test`. */
export const logger = createLogger({
  level: env.NODE_ENV === "test" ? "silent" : env.LOG_LEVEL,
  pretty: env.NODE_ENV === "development",
});
