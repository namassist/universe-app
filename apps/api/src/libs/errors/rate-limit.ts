/** The caller asked too often. */
export class RateLimitError extends Error {
  override readonly name = "RateLimitError";
  readonly status = 429;

  constructor(
    readonly code: string,
    message: string,
    /** The wait, when it is known: the error handler sends it as `Retry-After`. */
    readonly retryAfterSeconds?: number
  ) {
    super(message);
  }
}
