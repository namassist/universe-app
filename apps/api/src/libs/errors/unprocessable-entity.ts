import type { FieldError } from "./field-error";

/** A well-formed request that a business rule refuses, a conflict included. */
export class UnprocessableEntityError extends Error {
  override readonly name = "UnprocessableEntityError";
  readonly status = 422;

  constructor(
    readonly code: string,
    message: string,
    readonly errors: readonly FieldError[]
  ) {
    super(message);
  }
}
