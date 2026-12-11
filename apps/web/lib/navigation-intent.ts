/**
 * What the navigation hook decides, with no React or router in it: whether a
 * click is a repeat of the navigation already in flight, and which target is
 * busy. A target is the destination href, or `BACK` for history.
 */

/** The target of a "go back": history has no href to compare. */
export const BACK = "history:back";

/**
 * A click on the target already in flight is ignored; a click on another one
 * is accepted and replaces it, so the last click wins.
 */
export function requestNavigation(
  inFlight: string | null,
  target: string
): { accepted: boolean; inFlight: string } {
  if (inFlight === target) return { accepted: false, inFlight };
  return { accepted: true, inFlight: target };
}

/**
 * The target still on its way, or `null` once it has arrived. A push or
 * replace is held by its transition. A back is not: the address changes at
 * once and the old page stays up while the previous one loads, so it is
 * pending for as long as the address is still the one it left.
 */
export function pendingTarget(
  transitionPending: boolean,
  inFlight: string | null,
  address?: { from: string; now: string }
): string | null {
  if (transitionPending) return inFlight;
  if (inFlight === BACK && address && address.from === address.now) return BACK;
  return null;
}

/** Whether the control leading to `target` is the one that should show busy. */
export function isTargetPending(
  pending: string | null,
  target: string
): boolean {
  return pending !== null && pending === target;
}

/**
 * The address the router reports for a path and a search string, spelled one
 * way. `useSearchParams().toString()` re-encodes the query while
 * `location.search` keeps the raw text, so both go through URLSearchParams
 * before they are compared.
 */
export function addressOf(pathname: string, search: string): string {
  const query = new URLSearchParams(search).toString();
  return query ? `${pathname}?${query}` : pathname;
}

/**
 * A back whose previous history entry holds the same path and query as the
 * one it left. The address never changes, so "pending until the address
 * changes" would hold the button busy for good (and every further back with
 * it); the traversal itself (`popstate`) is the only sign it happened.
 */
export function backEndedInPlace(from: string, landed: string): boolean {
  return from === landed;
}
