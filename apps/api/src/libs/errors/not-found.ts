/** The thing asked for does not exist. Not Elysia's class of the same name. */
export class NotFoundError extends Error {
  override readonly name = "NotFoundError";
  readonly status = 404;

  constructor(
    readonly code: string,
    message: string
  ) {
    super(message);
  }
}
