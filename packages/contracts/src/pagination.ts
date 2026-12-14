/**
 * The page sizes every server-paged list screen offers, and the one it opens
 * on (ADR-0012). One definition: a list that wants other sizes keeps its own
 * and says why next to it.
 */
export const PAGE_SIZES = [5, 10, 25] as const;
export type PageSize = (typeof PAGE_SIZES)[number];

export const DEFAULT_PAGE_SIZE: PageSize = 10;

/**
 * The furthest page a list will compute an OFFSET for. A request for a page
 * beyond it is read as this one: far past the end of any list, so it answers
 * an empty page with the true total, instead of an OFFSET the database cannot
 * take (`?page=1e17` was a 500). 1,000,000 pages of the largest page size is
 * 100 million rows.
 */
export const MAX_PAGE = 1_000_000;
