import type { FieldError } from "./field-error";

/** The request is malformed in a way the route's schema could not reject. */
export class BadRequestError extends Error {
  override readonly name = "BadRequestError";
  readonly status = 400;

  constructor(
    readonly code: string,
    message: string,
    readonly errors: readonly FieldError[]
  ) {
    super(message);
  }
}
