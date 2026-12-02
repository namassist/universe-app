"use client";

import * as React from "react";
import { usePathname, useSearchParams } from "next/navigation";

import { readTab, withTab } from "./url-tab";

/**
 * A page's tab, kept in the URL so a copied link opens on the same tab.
 *
 * The URL is the only copy, as with `useUrlFilters`: read on every render,
 * written with `history.replaceState`, which this Next.js version syncs into
 * `useSearchParams` without a server round-trip. `replace` rather than
 * `push`: switching tabs is looking at the same page another way, not a
 * place to go Back to. The filters' parameters are left where they are, and
 * the filters leave this one alone (`mergeFilterParams`), so the two share
 * the URL.
 *
 * `tabs` must keep its identity between renders (a module constant).
 *
 * Not yet for a page that gives `useUrlFilters` an `initial`: that hook
 * takes a URL it did not write as a link followed, so switching tabs on a
 * page with every chip removed would bring its defaults back.
 *
 * The caller's component reads `useSearchParams`, so its route must wrap it
 * in `<Suspense>` or the production build fails.
 */
export function useUrlTab<T extends string>(
  key: string,
  tabs: readonly T[],
  fallback: T
): [T, (next: T) => void] {
  const params = useSearchParams();
  const pathname = usePathname();
  const query = params.toString();

  const tab = readTab(params, key, tabs, fallback);

  const setTab = React.useCallback(
    (next: T) => {
      const qs = withTab(
        new URLSearchParams(query),
        key,
        next,
        fallback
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
    [fallback, key, pathname, query]
  );

  return [tab, setTab];
}
