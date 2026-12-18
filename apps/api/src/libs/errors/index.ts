/**
 * The error classes a refusal is thrown with
 * (`.claude/rules/errors-and-responses.md`). Import it as `@errors`.
 * Re-export every class from here, or the alias will not see it.
 */
export { BadRequestError } from "./bad-request";
export type { FieldError } from "./field-error";
export { ForbiddenError } from "./forbidden";
export { NotFoundError } from "./not-found";
export { RateLimitError } from "./rate-limit";
export { UnauthorizedError } from "./unauthorized";
export { UnprocessableEntityError } from "./unprocessable-entity";
