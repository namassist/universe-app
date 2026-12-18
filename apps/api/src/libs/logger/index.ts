/**
 * The API's structured logger (ADR-0017). Import it as `@logger`.
 * Re-export every file of the bucket here, or the alias will not see it.
 */
export { createLogger, logger } from "./logger";
export type { LoggerOptions } from "./logger";
