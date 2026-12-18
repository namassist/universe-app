/**
 * A route's `response`, one schema per status it names: the success envelope
 * around the route's data, or the error body the error handler sends for that
 * status (`src/plugins/error-handler.ts`, `.claude/rules/errors-and-responses.md`).
 *
 * Each schema keeps its own type, keyed by the statuses named, so Elysia
 * infers every answer of the route and the web's Eden client reads `data` and
 * the error bodies without a cast. A status the API never answers with (409,
 * 503, 204) is not in `ResponseStatus`, so naming one fails the typecheck.
 */
import { t, type TSchema } from "elysia";

import { DEFAULT_MESSAGE, type SuccessStatus } from "./response-toolkit";

/** The refusals that name the fields at fault. */
type FieldErrorStatus = 400 | 422;
/** The refusals with nothing more to say: `data` is `null`. */
type PlainErrorStatus = 401 | 403 | 404 | 429 | 500;
type ErrorStatus = FieldErrorStatus | PlainErrorStatus;

/** Every status a route outside `/v1/mobile/*` may name. */
export type ResponseStatus = SuccessStatus | ErrorStatus;
/** The refusals a route may name beside a file it answers. */
export type RefusalStatus = ErrorStatus;
/** A page is read, so its only success is a 200. */
export type PaginatedResponseStatus = 200 | ErrorStatus;

/** What each refusal's example says: the error handler's own words. */
const EXAMPLES: Record<ErrorStatus, { code: string; message: string }> = {
  400: { code: "invalid_body", message: "Request body could not be read" },
  401: { code: "unauthenticated", message: "Sesi tidak valid" },
  403: { code: "forbidden", message: "Akses ditolak" },
  404: { code: "not_found", message: "Route not found" },
  422: { code: "validation_failed", message: "Request failed validation" },
  429: {
    code: "rate_limited",
    message: "Terlalu banyak permintaan — coba lagi sebentar",
  },
  500: { code: "internal_error", message: "Something went wrong" },
};

const statusField = <const S extends ResponseStatus>(status: S) =>
  t.Literal(status, {
    description: "The HTTP status of the answer, repeated in the body.",
    examples: [status],
  });

const successSchema = <const S extends SuccessStatus, D extends TSchema>(
  status: S,
  data: D
) =>
  t.Object({
    status: statusField(status),
    success: t.Literal(true, {
      description: "Always `true` on a success.",
      examples: [true],
    }),
    message: t.String({
      description: "What was done, in words a person can be shown.",
      examples: [DEFAULT_MESSAGE],
    }),
    data,
  });

/** `status`, `success`, `code` and `message`: what every refusal carries. */
const refusalFields = <const S extends ErrorStatus>(status: S) => ({
  status: statusField(status),
  success: t.Literal(false, {
    description: "Always `false` on a refusal.",
    examples: [false],
  }),
  code: t.String({
    description:
      "A word naming the refusal, to branch on. Not a closed list: a client keeps reading an answer whose code it does not know.",
    examples: [EXAMPLES[status].code],
  }),
  message: t.String({
    description: "Why, in words a person can be shown.",
    examples: [EXAMPLES[status].message],
  }),
});

const FIELD_AT_FAULT = { field: "name", message: "Expected string" };

const fieldErrorSchema = <const S extends FieldErrorStatus>(status: S) =>
  t.Object({
    ...refusalFields(status),
    errors: t.Array(
      t.Object({
        field: t.String({
          description: "The field at fault, as a form names it.",
          examples: [FIELD_AT_FAULT.field],
        }),
        message: t.String({
          description: "What is wrong with it.",
          examples: [FIELD_AT_FAULT.message],
        }),
      }),
      {
        description: "Each field at fault.",
        examples: [[FIELD_AT_FAULT]],
      }
    ),
  });

const plainErrorSchema = <const S extends PlainErrorStatus>(status: S) =>
  t.Object({
    ...refusalFields(status),
    data: t.Null({
      description: "Always `null` on a refusal.",
      examples: [null],
    }),
  });

type SuccessSchema<S extends SuccessStatus, D extends TSchema> = ReturnType<
  typeof successSchema<S, D>
>;
type FieldErrorSchema<S extends FieldErrorStatus> = ReturnType<
  typeof fieldErrorSchema<S>
>;
type PlainErrorSchema<S extends PlainErrorStatus> = ReturnType<
  typeof plainErrorSchema<S>
>;

type SchemaFor<
  S extends ResponseStatus,
  D extends TSchema,
> = S extends SuccessStatus
  ? SuccessSchema<S, D>
  : S extends FieldErrorStatus
    ? FieldErrorSchema<S>
    : S extends PlainErrorStatus
      ? PlainErrorSchema<S>
      : never;

const isSuccess = (status: ResponseStatus): status is SuccessStatus =>
  status < 300;
const namesFields = (status: ErrorStatus): status is FieldErrorStatus =>
  status === 400 || status === 422;

function schemaFor(status: ResponseStatus, data: TSchema): TSchema {
  if (isSuccess(status)) return successSchema(status, data);
  return namesFields(status)
    ? fieldErrorSchema(status)
    : plainErrorSchema(status);
}

/**
 * The answers of a route, one per status in `include`: every status the
 * route can answer with, and no other (`.claude/rules/openapi.md`).
 */
export function commonResponse<
  D extends TSchema,
  const S extends ResponseStatus,
>(
  data: D,
  { include }: { include: readonly S[] }
): { [K in S]: SchemaFor<K, D> } {
  return Object.fromEntries(
    include.map((status) => [status, schemaFor(status, data)])
  ) as { [K in S]: SchemaFor<K, D> };
}

const EMPTY_PAGE = { page: 1, limit: 10, totalCount: 0 };

/**
 * A count. Not Elysia's `t.Integer`, which also takes a string: a `count(*)`
 * that Postgres answered as text would reach the client as `"42"`. This
 * makes it the route's own 500 instead (`src/plugins/error-handler.ts`).
 */
const wholeNumber = (options: { description: string; examples: number[] }) =>
  t.Number({ ...options, multipleOf: 1 });

const pageSchema = <I extends TSchema>(item: I) =>
  t.Object(
    {
      data: t.Array(item, {
        description: "The rows of this page.",
        examples: [[]],
      }),
      meta: t.Object(
        {
          page: wholeNumber({
            description: "This page's number, from 1.",
            examples: [1],
          }),
          limit: wholeNumber({
            description: "The most rows a page holds.",
            examples: [10],
          }),
          totalCount: wholeNumber({
            description: "The rows of the whole list, across every page.",
            examples: [42],
          }),
        },
        {
          description: "Where this page sits in the whole list.",
          examples: [{ page: 1, limit: 10, totalCount: 42 }],
        }
      ),
    },
    {
      description: "One page of the list.",
      examples: [{ data: [], meta: EMPTY_PAGE }],
    }
  );

type PageSchema<I extends TSchema> = ReturnType<typeof pageSchema<I>>;

/** `commonResponse` for a list: its data is a page of `item`. */
export function commonPaginatedResponse<
  I extends TSchema,
  const S extends PaginatedResponseStatus,
>(
  item: I,
  options: { include: readonly S[] }
): { [K in S]: SchemaFor<K, PageSchema<I>> } {
  return commonResponse(pageSchema(item), options);
}

/** An answer as the OpenAPI document states it, under `detail.responses`. */
type DocumentedResponse = {
  description: string;
  content: Record<string, { schema: TSchema | Record<string, string> }>;
};

/**
 * The answers of a route whose success is a file (an xlsx export): a 200 of
 * `contentType`, which no envelope wraps, and the refusals in `include`,
 * documented as `commonResponse` documents them.
 *
 * Goes under `detail.responses`, and the route declares no `response`: a
 * TypeBox schema would validate the file as an object, and the OpenAPI plugin
 * replaces `detail.responses` with whatever `response` declares.
 */
export function fileResponse(
  contentType: string,
  description: string,
  { include }: { include: readonly RefusalStatus[] }
): Record<number, DocumentedResponse> {
  return {
    200: {
      description,
      content: {
        [contentType]: { schema: { type: "string", format: "binary" } },
      },
    },
    ...Object.fromEntries(
      include.map((status) => [
        status,
        {
          description: `Response for status ${status}`,
          content: {
            "application/json": { schema: schemaFor(status, t.Null()) },
          },
        },
      ])
    ),
  };
}
