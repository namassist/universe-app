import type { PaginationMeta, PaginationResponse } from "@types";

/** The statuses a success answers with. There is no 204: `data` is `null`. */
export type SuccessStatus = 200 | 201 | 202;

/** The success envelope (`.claude/rules/errors-and-responses.md`). */
export type SuccessBody<T, S extends SuccessStatus = 200> = {
  status: S;
  success: true;
  message: string;
  data: T;
};

/** What a route says when it has nothing to say. */
export const DEFAULT_MESSAGE = "Success";

/**
 * Builds the success bodies, data first. It builds the body only: a route
 * that answers 201 or 202 sets `set.status` too. It has no error method on
 * purpose, since a refusal is thrown (`@errors`), never returned.
 */
export class ResponseToolkit {
  static success<T, S extends SuccessStatus = 200>(
    data: T,
    message: string = DEFAULT_MESSAGE,
    status: S = 200 as S
  ): SuccessBody<T, S> {
    return { status, success: true, message, data };
  }

  static created<T>(data: T, message?: string): SuccessBody<T, 201> {
    return ResponseToolkit.success(data, message, 201);
  }

  /** A page built by hand, the same body as `success(page)`. */
  static paginated<T>(
    data: T[],
    { page, limit, totalCount }: PaginationMeta,
    message?: string
  ): SuccessBody<PaginationResponse<T>> {
    return ResponseToolkit.success(
      { data, meta: { page, limit, totalCount } },
      message
    );
  }
}
