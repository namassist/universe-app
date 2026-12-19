/**
 * Helpers that modules share and that are neither a query nor a business rule.
 * Import it as `@utils`. Re-export every file of the bucket here, or the alias
 * will not see it.
 *
 * Every importer of `@utils` loads all of it, so a hash computed or a connection
 * opened at load belongs with its caller (`DUMMY_HASH` in `modules/auth`).
 */
export {
  commonPaginatedResponse,
  commonResponse,
  fileResponse,
  type PaginatedResponseStatus,
  type RefusalStatus,
  type ResponseStatus,
} from "./common-response";
export { hashPassword, verifyPassword } from "./password";
export {
  cachedOr,
  deviceCacheKey,
  invalidateDevice,
  invalidatePermissions,
  invalidateUser,
  permissionsCacheKey,
  userCacheKey,
} from "./principal-cache";
export {
  DEFAULT_MESSAGE,
  ResponseToolkit,
  type SuccessBody,
  type SuccessStatus,
} from "./response-toolkit";
export {
  DatatableToolkit,
  type DatatableQuery,
  type DateRange,
} from "./datatable-toolkit";
export { localDate, minutesOfDay, stageMinutes } from "./clock";
export {
  cellText,
  MAX_IMPORT_BYTES,
  missingColumnsFailure,
  unknownColumnsFailure,
  type ParseFailure,
} from "./import-columns";
export {
  boolCell,
  boolText,
  HEADER_ROW,
  nearestName,
  readWorkbook,
  similarity,
  validateWorkbook,
  type Accepted,
  type ImportTarget,
  type PendingRef,
  type Resolution,
} from "./workbook-import";
export {
  hashToken,
  mintToken,
  presentedToken,
  type MintedToken,
} from "./integration-token";
export { ipAllowed, normalizeIp } from "./ip-address";
