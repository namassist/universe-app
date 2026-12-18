/** The caller is not signed in, or what they signed in with is refused. */
export class UnauthorizedError extends Error {
  override readonly name = "UnauthorizedError";
  readonly status = 401;

  constructor(
    readonly code: string,
    message: string
  ) {
    super(message);
  }
}
