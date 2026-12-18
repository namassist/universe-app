import { DrizzleQueryError } from "drizzle-orm";
import pino from "pino";
import postgres from "postgres";

/** What Postgres says about a refusal without quoting the row or the values. */
type PostgresDetails = {
  code: string;
  table?: string;
  column?: string;
  constraint?: string;
};

type ErrorLike = {
  message: string;
  stack?: string;
  cause?: unknown;
  errors?: unknown;
  postgres?: unknown;
};

function isErrorLike(value: unknown): value is ErrorLike {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as { message?: unknown }).message === "string"
  );
}

/**
 * The stack of a failed query with its header replaced. The header holds the
 * text Drizzle built, bound values included, so that exact text is looked for
 * and cut: a bound value may contain anything, a line that looks like a frame
 * included. A stack without it cannot be cut safely, so its frames are dropped.
 */
function framesOf(error: DrizzleQueryError): string {
  const header = `Failed query: ${error.query}\nparams: ${error.params}`;
  const stack = error.stack ?? "";
  const start = stack.indexOf(header);
  const frames = start === -1 ? "" : stack.slice(start + header.length);
  return `DrizzleQueryError${frames}`;
}

/**
 * What is left of an error that came from a query, or null for any other error.
 * Drizzle writes the bound values into the message, so that text is rebuilt
 * from the query. Of a Postgres refusal only named fields survive: `detail` and
 * `where` quote the row and the values.
 */
function queryErrorFields(error: ErrorLike): Record<string, unknown> | null {
  if (error instanceof DrizzleQueryError)
    return {
      message: `Failed query: ${error.query}`,
      stack: framesOf(error),
      cause: error.cause,
    };
  if (error instanceof postgres.PostgresError) {
    const details: PostgresDetails = {
      code: error.code,
      table: error.table_name,
      column: error.column_name,
      constraint: error.constraint_name,
    };
    return { message: error.message, stack: error.stack, postgres: details };
  }
  return null;
}

/**
 * A copy of an error with every failed query in it cleaned. It keeps the
 * prototype, which is where Pino reads the error's type, and which fields are
 * enumerable, which is how Pino decides what else to write. `postgres` is
 * carried up from the cause because Pino writes only a cause's message and
 * stack. A function is left out: Pino would call one it finds as the cause.
 */
function cleanError(error: ErrorLike, copies: Map<object, object>): ErrorLike {
  const copy = Object.create(
    Object.getPrototypeOf(error) as object | null
  ) as ErrorLike;
  copies.set(error, copy);

  // Defined, not assigned: a class may declare one of these as a getter.
  const keep = (key: string, value: unknown, enumerable: boolean): void => {
    if (value === undefined || typeof value === "function") return;
    Object.defineProperty(copy, key, { value, enumerable });
  };

  const queryFields = queryErrorFields(error);
  const fields = queryFields ?? {
    ...error,
    message: error.message,
    stack: error.stack,
    cause: error.cause,
    errors: error.errors,
  };
  for (const [key, value] of Object.entries(fields))
    keep(
      key,
      clean(value, copies),
      queryFields !== null ||
        Object.prototype.propertyIsEnumerable.call(error, key)
    );
  if (copy.postgres === undefined && isErrorLike(copy.cause))
    keep("postgres", copy.cause.postgres, true);
  return copy;
}

/**
 * `value` with every error in it replaced by its clean copy, through arrays and
 * plain objects. The original is left alone, and `copies` ends a chain that
 * points back at itself.
 */
function clean(value: unknown, copies: Map<object, object>): unknown {
  if (typeof value !== "object" || value === null) return value;
  const known: object | undefined = copies.get(value);
  if (known) return known;
  if (value instanceof Error) return cleanError(value, copies);
  if (Array.isArray(value)) {
    const list: unknown[] = [];
    copies.set(value, list);
    for (const item of value) list.push(clean(item, copies));
    return list;
  }
  const prototype: unknown = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return value;
  const fields: Record<string, unknown> = {};
  copies.set(value, fields);
  for (const [key, item] of Object.entries(value))
    fields[key] = clean(item, copies);
  return fields;
}

/**
 * The `err` serializer: Pino's own, given an error whose failed queries keep
 * their SQL, with placeholders, and lose the values bound to them.
 */
export function serializeError(error: unknown): unknown {
  const safe = clean(error, new Map());
  return isErrorLike(safe) ? pino.stdSerializers.err(safe as Error) : safe;
}

/**
 * The message Pino takes from an error when the caller gives none. It is copied
 * into the line past the serializer, so it is cleaned here. Undefined when
 * `fields` holds no error, or has a `msg` of its own.
 */
export function messageOfError(fields: unknown): string | undefined {
  if (typeof fields !== "object" || fields === null) return undefined;
  const { err, msg } = fields as { err?: unknown; msg?: unknown };
  if (!(fields instanceof Error) && msg !== undefined) return undefined;
  const safe = clean(fields instanceof Error ? fields : err, new Map());
  return isErrorLike(safe) ? safe.message : undefined;
}
