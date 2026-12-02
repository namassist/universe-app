/**
 * A page's tab to and from the URL, so a copied link opens on the same tab.
 *
 * Pure, so it can be tested without a router; `use-url-tab.ts` is the hook
 * that reads and writes the page's URL with it.
 */

/**
 * The tab the URL names, or `fallback` when it names none or one the page
 * does not have. The URL is a string anybody can type, so an unknown value
 * is not an error, just no choice.
 */
export function readTab<T extends string>(
  params: URLSearchParams,
  key: string,
  tabs: readonly T[],
  fallback: T
): T {
  const value = params.get(key);
  return tabs.find((tab) => tab === value) ?? fallback;
}

/**
 * The page's current parameters with `key` set to `tab`. The default tab is
 * left out rather than written, so the page's plain link stays plain; every
 * other parameter (the filters) keeps its place. The input is not modified.
 */
export function withTab<T extends string>(
  current: URLSearchParams,
  key: string,
  tab: T,
  fallback: T
): URLSearchParams {
  const next = new URLSearchParams();
  let placed = false;
  for (const [name, value] of current) {
    if (name !== key) next.append(name, value);
    else if (!placed && tab !== fallback) {
      next.append(key, tab);
      placed = true;
    }
  }
  if (!placed && tab !== fallback) next.append(key, tab);
  return next;
}
