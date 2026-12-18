/** The caller is known and may not do this. */
export class ForbiddenError extends Error {
  override readonly name = "ForbiddenError";
  readonly status = 403;

  constructor(
    readonly code: string,
    message: string
  ) {
    super(message);
  }
}
