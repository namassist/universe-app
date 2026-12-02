/**
 * The two conditional-request questions a route answers for itself: has the
 * client already got this, and may it be sent compressed. Shared by the
 * integration photo and the offline ID card list, so the two read the same
 * headers the same way.
 */

/** A tag without its weak marker: `W/"x"` and `"x"` name the same thing. */
const opaque = (tag: string) => tag.trim().replace(/^W\//, "");

/**
 * Whether `If-None-Match` already names this ETag — as itself, weak
 * (`W/"…"`, which some proxies rewrite a strong tag into), one of a list, or
 * `*`. RFC 9110 compares weakly for this header, so all four are a match.
 */
export function stillFresh(header: string | undefined, etag: string): boolean {
  if (!header) return false;
  const wanted = opaque(etag);
  return header
    .split(",")
    .map(opaque)
    .some((tag) => tag === "*" || tag === wanted);
}

/**
 * Whether `Accept-Encoding` allows gzip: named, or covered by `*`, with a
 * weight above zero. A coding named with `q=0` is refused even where a
 * wildcard would allow it (RFC 9110 §12.5.3).
 */
export function acceptsGzip(header: string | undefined): boolean {
  if (!header) return false;
  const weights = new Map(
    header.split(",").map((part) => {
      const [coding = "", ...params] = part.split(";");
      const q = params
        .map((p) => p.trim().toLowerCase())
        .find((p) => p.startsWith("q="));
      return [coding.trim().toLowerCase(), q ? Number(q.slice(2)) : 1] as const;
    })
  );
  const gzip = weights.get("gzip") ?? weights.get("*");
  return gzip !== undefined && gzip > 0;
}
