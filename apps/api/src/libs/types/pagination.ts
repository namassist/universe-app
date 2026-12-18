/** Where a page sits in the whole list. No `perPage`, no `totalPages`. */
export type PaginationMeta = {
  page: number;
  limit: number;
  totalCount: number;
};

/**
 * One page of a list, as a repository returns it and as the envelope's `data`
 * carries it (`.claude/rules/errors-and-responses.md`).
 */
export type PaginationResponse<T> = { data: T[]; meta: PaginationMeta };
