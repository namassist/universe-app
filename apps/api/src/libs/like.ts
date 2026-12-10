/** `%`, `_` and `\` are pattern syntax to `ilike`; a search means them literally. */
const escapeLike = (needle: string) =>
  needle.replace(/[\\%_]/g, (c) => `\\${c}`);

/** A search term as an `ilike` contains-pattern. */
export const literalPattern = (needle: string) => `%${escapeLike(needle)}%`;

/** A term as an `ilike` pattern that matches the whole value, ignoring case. */
export const literalExact = escapeLike;
