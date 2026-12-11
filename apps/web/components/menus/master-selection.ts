/**
 * The bulk-selection state of a catalogue screen, as pure functions.
 *
 * The selection is a map of id to display name rather than a set of ids: it
 * accumulates across pages, and the confirmation has to count and name entries
 * whose rows are no longer on screen.
 */

export type Selection = ReadonlyMap<string, string>;

export const EMPTY_SELECTION: Selection = new Map();

/** A row of the current page, as the header checkbox sees it. */
export type SelectableRow = { id: string; name: string; writable: boolean };

export const selectedIds = (sel: Selection): string[] => [...sel.keys()];
export const selectedNames = (sel: Selection): string[] => [...sel.values()];

/** One entry ticked or unticked. */
export function toggleEntry(
  sel: Selection,
  id: string,
  name: string
): Selection {
  const next = new Map(sel);
  if (!next.delete(id)) next.set(id, name);
  return next;
}

/** An entry dropped, such as one deleted on its own; the same map when absent. */
export function removeEntry(sel: Selection, id: string): Selection {
  if (!sel.has(id)) return sel;
  const next = new Map(sel);
  next.delete(id);
  return next;
}

/** The header checkbox: whether every writable row, and whether any, is ticked. */
export function headerState(
  sel: Selection,
  page: readonly SelectableRow[]
): { all: boolean; some: boolean } {
  const writable = page.filter((r) => r.writable);
  const ticked = writable.filter((r) => sel.has(r.id)).length;
  return {
    all: writable.length > 0 && ticked === writable.length,
    some: ticked > 0,
  };
}

/**
 * The header checkbox, clicked: it governs the writable entries of this page
 * only, so one tick never arms a delete over pages the operator has not seen.
 */
export function togglePage(
  sel: Selection,
  page: readonly SelectableRow[]
): Selection {
  const next = new Map(sel);
  const clear = headerState(sel, page).all;
  for (const r of page) {
    if (!r.writable) continue;
    if (clear) next.delete(r.id);
    else next.set(r.id, r.name);
  }
  return next;
}

/**
 * What stays selected after a bulk delete: nothing after a full success, and
 * only the entries the API refused after a partial one.
 */
export function afterBulkDelete(
  sel: Selection,
  blocked: readonly { id: string }[]
): Selection {
  const next = new Map<string, string>();
  for (const { id } of blocked) {
    const name = sel.get(id);
    if (name !== undefined) next.set(id, name);
  }
  return next;
}
