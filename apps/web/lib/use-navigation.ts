"use client";

import * as React from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";

import {
  BACK,
  isTargetPending,
  pendingTarget,
  requestNavigation,
} from "@/lib/navigation-intent";

export type Navigation = {
  /** Go to `href`; ignored while the same `href` is already on its way. */
  push: (href: string) => void;
  /** As `push`, without adding a history entry. */
  replace: (href: string) => void;
  /** Go back one entry; ignored while a back is already on its way. */
  back: () => void;
  /** Some navigation started here has not arrived yet. */
  pending: boolean;
  /** The control leading to this `href` is the one in flight. */
  isPending: (href: string) => boolean;
  /** The back control is the one in flight. */
  isBackPending: boolean;
};

/**
 * The one way a menu changes page. It runs the router's push, replace and
 * back inside a React transition, so `pending` stays true until the new page
 * has committed, and it refuses a second call for the navigation already in
 * flight (a different target is accepted: the last click wins). Pass the
 * pending state to `Button`'s `pending` prop; the button itself knows nothing
 * about routing.
 */
export function useNavigation(): Navigation {
  const router = useRouter();
  const [transitionPending, startTransition] = React.useTransition();
  // The target is kept in a ref for the guard (a double click lands before
  // any render) and in state for what the screen shows.
  const inFlight = React.useRef<string | null>(null);
  const [target, setTarget] = React.useState<string | null>(null);

  // Where the screen was when a back was asked for. `usePathname` and
  // `useSearchParams` follow what is committed, not the address bar, so they
  // only move once the previous page has replaced this one.
  const query = useSearchParams().toString();
  const here = usePathname() + (query ? `?${query}` : "");
  const [leftFrom, setLeftFrom] = React.useState(here);

  const pending = pendingTarget(transitionPending, target, {
    from: leftFrom,
    now: here,
  });

  // A navigation that settled without ever rendering as pending (the same URL)
  // must not leave its target blocked.
  React.useEffect(() => {
    if (pending === null) inFlight.current = null;
  });

  const go = React.useCallback(
    (to: string, run: () => void) => {
      const next = requestNavigation(inFlight.current, to);
      if (!next.accepted) return;
      inFlight.current = next.inFlight;
      setTarget(next.inFlight);
      setLeftFrom(here);
      startTransition(run);
    },
    [startTransition, here]
  );

  const push = React.useCallback(
    (href: string) => go(href, () => router.push(href)),
    [go, router]
  );
  const replace = React.useCallback(
    (href: string) => go(href, () => router.replace(href)),
    [go, router]
  );
  const back = React.useCallback(
    // With nothing behind this page, going back would leave the button busy
    // for good.
    () => {
      if (window.history.length > 1) go(BACK, () => router.back());
    },
    [go, router]
  );

  return {
    push,
    replace,
    back,
    pending: pending !== null,
    isPending: (href) => isTargetPending(pending, href),
    isBackPending: isTargetPending(pending, BACK),
  };
}
