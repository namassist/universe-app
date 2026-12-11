/*
 * Which menu is highlighted and which group is open, from the nav tree and a
 * path. Pure: no React, no Next, so the rules can be tested on their own and
 * the sidebar only draws what this answers.
 *
 * Both functions take a plain `path`, not the router's pathname, so the caller
 * decides what the sidebar should follow (today the page on screen).
 */

/* The slice of `NAV` these rules read; `NAV` satisfies it structurally, which
   keeps this module free of nav.ts's icon imports. */
export type NavTree = readonly (
  | { kind: "item"; slug: string }
  | { kind: "group"; key: string; children: readonly { slug: string }[] }
)[];

/* Routes carry no role prefix: the slug is the first path segment. */
const hrefOf = (slug: string) => `/${slug}`;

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
