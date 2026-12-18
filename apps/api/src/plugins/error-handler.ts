import {
  Elysia,
  status,
  type ErrorHandler,
  type ValidationError,
} from "elysia";
import { API_VERSION } from "@universe/contracts";
import { logger } from "@logger";
import {
  BadRequestError,
  ForbiddenError,
  NotFoundError,
  RateLimitError,
  UnauthorizedError,
  UnprocessableEntityError,
  type FieldError,
} from "@errors";

import { isProd } from "../env";
import { validationIssues } from "../libs/validation-issues";

const REFUSALS = [
  BadRequestError,
  UnauthorizedError,
  ForbiddenError,
  NotFoundError,
  UnprocessableEntityError,
  RateLimitError,
] as const;

type Refusal = InstanceType<(typeof REFUSALS)[number]>;

/**
 * By class and never by `code`: Elysia copies an error's `code` into its own
 * error code, so a word of ours could be read as one of the framework's.
 */
const isRefusal = (error: unknown): error is Refusal =>
  REFUSALS.some((Class) => error instanceof Class);

/** Shipped phone builds read these bodies (errors-and-responses.md). */
const MOBILE_PREFIX = `/${API_VERSION}/mobile/`;

const VALIDATION_FAILED = {
  code: "validation_failed",
  message: "Request failed validation",
};
const ROUTE_NOT_FOUND = { code: "not_found", message: "Route not found" };
const UNREADABLE_BODY = "Request body could not be read";

type ErrorWords = { code: string; message: string };

/**
 * The error envelope. `code` and `message` are taken by name, not spread: a
 * thrown error's `message` is not enumerable, and its other properties are not
 * for the client.
 */
const envelope = <const Status extends number>(
  httpStatus: Status,
  { code, message }: ErrorWords,
  detail: { data: null } | { errors: readonly FieldError[] } = { data: null }
) =>
  status(httpStatus, {
    status: httpStatus,
    success: false,
    code,
    message,
    ...detail,
  });

/**
 * A list can fail in every row, and the message holds no more than the log line
 * needs: the first fields are enough to find the bug.
 */
const FIELDS_NAMED = 10;

/**
 * What may be said about a response that breaks its own schema. Elysia's error
 * holds the rejected value whole, in its message and as a property, and that
 * can be the very field the schema exists to stop, so only names leave here.
 */
function brokenResponse(error: Pick<ValidationError, "all">): Error {
  const fields = new Set(
    validationIssues(error).map((issue) => issue.field || "(the whole body)")
  );
  const named = [...fields].slice(0, FIELDS_NAMED).join(", ");
  return new Error(`Response does not match its schema: ${named}`);
}

type Failure = Parameters<ErrorHandler>[0];

/** Logs a failure nobody planned and returns the words that admit to it. */
function logUnexpected(
  { request, ...context }: Failure,
  error: unknown
): ErrorWords {
  // `principal` is there when the auth macro ran before the handler failed,
  // and absent otherwise.
  const { principal } = context as {
    principal?: { kind: string; id: string };
  };
  logger.error(
    {
      method: request.method,
      // The pathname only: a query string can carry a token.
      path: new URL(request.url).pathname,
      status: 500,
      code: "internal_error",
      ...(principal?.kind === "user" && { userId: principal.id }),
      err: error,
    },
    "unhandled error"
  );
  // Never leak internals to clients; they are in the log.
  return {
    code: "internal_error",
    message: isProd ? "Something went wrong" : String(error),
  };
}

/** Under the phone's prefix: the bodies and statuses of before the envelope. */
function mobileFailure(context: Failure) {
  const { code, error } = context;
  if (isRefusal(error))
    return status(error.status, { code: error.code, message: error.message });
  if (code === "VALIDATION")
    return status(422, {
      ...VALIDATION_FAILED,
      issues: validationIssues(error),
    });
  if (code === "NOT_FOUND") return status(404, ROUTE_NOT_FOUND);
  return status(500, logUnexpected(context, error));
}

/** Every failure to its answer. */
const answer = ((context) => {
  const { code, error, request, set } = context;

  if (error instanceof RateLimitError && error.retryAfterSeconds !== undefined)
    set.headers["retry-after"] = String(error.retryAfterSeconds);

  if (new URL(request.url).pathname.startsWith(MOBILE_PREFIX))
    return mobileFailure(context);

  if (isRefusal(error))
    return envelope(
      error.status,
      error,
      "errors" in error ? { errors: error.errors } : undefined
    );

  if (code === "VALIDATION")
    return error.type === "response"
      ? envelope(500, logUnexpected(context, brokenResponse(error)))
      : envelope(422, VALIDATION_FAILED, { errors: validationIssues(error) });
  if (code === "PARSE")
    return envelope(
      400,
      { code: "invalid_body", message: UNREADABLE_BODY },
      { errors: [{ field: "body", message: UNREADABLE_BODY }] }
    );
  if (code === "NOT_FOUND") return envelope(404, ROUTE_NOT_FOUND);

  return envelope(500, logUnexpected(context, error));
}) satisfies ErrorHandler;

/**
 * Turns every failure into HTTP: a thrown refusal, the framework's own errors,
 * and anything unplanned (`.claude/rules/errors-and-responses.md`). Mounted
 * once, on the root app (`app.ts`); global, so it sees every route.
 */
export const errorHandler = new Elysia({ name: "app/error-handler" }).onError(
  { as: "global" },
  answer
);
