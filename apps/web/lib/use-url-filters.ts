"use client";

import * as React from "react";
import { usePathname, useSearchParams } from "next/navigation";

import { ensureRequired, type Filter, type FilterField } from "./table-filter";
import { mergeFilterParams, parseFilters } from "./table-filter-url";

/**
 * A list page's Table Toolbar filters, kept in the URL so the view can be
 * shared as a link.
 *
 * The URL is the only copy: the filters are read from it on every render and
 * written back with `history.replaceState`, which this Next.js version syncs
 * into `useSearchParams` without a server round-trip (see
 * `node_modules/next/dist/docs/01-app/01-getting-started/04-linking-and-navigating.md`,
 * "Native History API"). `replace` rather than `push`: narrowing a list is not
 * a place to go Back to, and a history full of half-typed filters is noise.
 *
 * `fields` must keep its identity between renders (build it in `useMemo`):
 * it is what the URL is read against, and a fresh array every render would
 * re-read it every render.
 *
 * The caller's component reads `useSearchParams`, so its route must wrap it
 * in `<Suspense>` or the production build fails.
 */
export function useUrlFilters(
  fields: readonly FilterField[]
): [Filter[], (next: readonly Filter[]) => void] {
  const params = useSearchParams();
  const pathname = usePathname();
  const query = params.toString();

  const filters = React.useMemo(
    () =>
      ensureRequired(fields, parseFilters(fields, new URLSearchParams(query))),
    [fields, query]
  );

  const setFilters = React.useCallback(
    (next: readonly Filter[]) => {
      const qs = mergeFilterParams(
        new URLSearchParams(query),
        fields,
        next
      ).toString();
      if (qs === query) return;
      // Built from this page's own pathname: nothing from the URL's contents
      // decides where this navigates.
      window.history.replaceState(
        null,
        "",
        `${pathname}${qs ? `?${qs}` : ""}${window.location.hash}`
      );
    },
    [fields, pathname, query]
  );

  return [filters, setFilters];
}
