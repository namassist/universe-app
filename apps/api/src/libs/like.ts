/**
 * A search term as an `ilike` contains-pattern. `%`, `_` and `\` are pattern
 * syntax to `ilike`; a search means them literally, so each is escaped.
 */
export const literalPattern = (needle: string) =>
  `%${needle.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
