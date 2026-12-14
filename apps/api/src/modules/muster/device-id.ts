/**
 * The ID the add form suggests for a new wall (pure). A wall's ID is the tag
 * written on the TV, numbered under its kind's prefix (`DSP-F03`), so the
 * suggestion is the prefix plus the highest number in use plus one, two digits
 * at least. It is a suggestion, not a reservation: the admin may change it, and
 * the create refuses one already taken.
 */
export function nextDeviceId(prefix: string, ids: readonly string[]): string {
  let highest = 0;
  for (const id of ids) {
    if (!id.startsWith(prefix)) continue;
    const digits = id.slice(prefix.length);
    if (!/^\d+$/.test(digits)) continue;
    const n = Number(digits);
    // A number past what a double counts exactly is not a numbering anybody typed.
    if (Number.isSafeInteger(n) && n > highest) highest = n;
  }
  return `${prefix}${String(highest + 1).padStart(2, "0")}`;
}
