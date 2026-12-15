/**
 * `%`, `_` and `\` are pattern syntax to `ilike`; a search means them literally.
 * A NUL byte is dropped: Postgres refuses it in any text value, so sending one
 * on would fail the query.
 */
const escapeLike = (needle: string) =>
  needle.replaceAll("\0", "").replace(/[\\%_]/g, (c) => `\\${c}`);

/** A search term as an `ilike` contains-pattern. */
export const literalPattern = (needle: string) => `%${escapeLike(needle)}%`;

/** A term as an `ilike` pattern that matches the whole value, ignoring case. */
export const literalExact = escapeLike;
