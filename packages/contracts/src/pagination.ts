/**
 * The page sizes every server-paged list screen offers, and the one it opens
 * on (ADR-0012). One definition: a list that wants other sizes keeps its own
 * and says why next to it.
 */
export const PAGE_SIZES = [5, 10, 25] as const;
export type PageSize = (typeof PAGE_SIZES)[number];

export const DEFAULT_PAGE_SIZE: PageSize = 10;
