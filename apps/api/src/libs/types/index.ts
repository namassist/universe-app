/**
 * Types and schema builders that modules share: the list query and page shapes
 * and the row types of the repositories. Import it as `@types`.
 * Re-export every file of the bucket here, or the alias will not see it.
 *
 * The page shape is here; #262 adds the list query and the row types.
 */
export type { PaginationMeta, PaginationResponse } from "./pagination";
