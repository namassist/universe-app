/*
 * Which menu is highlighted and which group is open, from the nav tree and a
 * path. Pure: no React, no Next, so the rules can be tested on their own and
 * the sidebar only draws what this answers.
 *
 * The functions take a plain `path`, not the router's pathname, so the caller
 * decides what the sidebar should follow: `activePath` answers that, the page
 * asked for while a click is in flight, the page on screen otherwise.
 */

/* The slice of `NAV` these rules read; `NAV` satisfies it structurally, which
   keeps this module free of nav.ts's icon imports. */
export type NavTree = readonly (
  | { kind: "item"; slug: string }
  | { kind: "group"; key: string; children: readonly { slug: string }[] }
)[];

/* Routes carry no role prefix: the slug is the first path segment. */
const hrefOf = (slug: string) => `/${slug}`;

/**
 * The path the sidebar follows: the pending target while a click is in flight,
 * the page on screen otherwise.
 *
 * Clearing the pending target (the page arrived, the navigation failed, or a
 * later click overtook it) is all it takes to put the highlight back on the
 * real page; no caller has to remember what it was before.
 */
export function activePath(path: string, pending: string | null): string {
  return pending ?? path;
}

/* A second click on the target already in flight would only start the same
   navigation over. Any other target is a new intent and is never ignored. */
export function isClickIgnored(pending: string | null, href: string): boolean {
  return pending === href;
}

/* startsWith: sub-pages (detail, edit, import) keep their parent lit. */
export function isHighlighted(slug: string, path: string): boolean {
  return path.startsWith(hrefOf(slug));
}

/**
 * The key of the group that owns `path`, or null when it sits outside every
 * group.
 *
 * The slug is the first segment: reading segment 2 would look at the
 * *sub*-page (`/employees/new`) and never match a group.
 */
export function groupOpenFor(nav: NavTree, path: string): string | null {
  const slug = path.split("/")[1];
  if (!slug) return null;
  for (const e of nav) {
    if (e.kind === "group" && e.children.some((c) => c.slug === slug))
      return e.key;
  }
  return null;
}

/*
 * Next keeps a link's status pending after it falls back to a hard navigation.
 * When that load is aborted (Esc, Stop) or the page is restored from the
 * back-forward cache, nothing ever says so, and the clicked item would keep
 * the highlight and block a second click on itself. `pageshow` and `popstate`
 * cover most of those; this ceiling is the last resort. Falling back to the
 * page on screen is harmless, so it only has to be longer than a slow load
 * that still arrives.
 */
export const PENDING_CEILING_MS = 20_000;

/** Whether a target pending since `startedAt` has been pending too long. */
export function pendingExpired(
  startedAt: number,
  now: number,
  ceiling: number = PENDING_CEILING_MS
): boolean {
  return now - startedAt >= ceiling;
}
