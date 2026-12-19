/**
 * Addresses as the integration clients and the site-network check compare them.
 */

import { isIP } from "node:net";

const MAPPED = "::ffff:";

/**
 * One spelling per address, or null for something that is not one.
 *
 * Compared as strings, `0:0:0:0:0:0:0:1` is not `::1`, and a dual-stack
 * socket reports an IPv4 peer as `::ffff:192.168.1.5` — or `::ffff:c0a8:105`
 * once canonicalised — so both the saved entry and the caller's address go
 * through here before they meet. IPv6 is canonicalised by the URL parser
 * (RFC 5952: lower case, longest zero run compressed); a mapped IPv4 address
 * is unmapped back to dotted form.
 */
export function normalizeIp(raw: string): string | null {
  const ip = raw.trim();
  const family = isIP(ip);
  if (family === 4) return ip;
  if (family !== 6) return null;

  const canonical = new URL(`http://[${ip}]/`).hostname.slice(1, -1);
  if (!canonical.startsWith(MAPPED)) return canonical;
  const tail = canonical.slice(MAPPED.length);
  if (isIP(tail) === 4) return tail;
  const [high = "0", low = "0"] = tail.split(":");
  const word = (parseInt(high, 16) << 16) | parseInt(low, 16);
  return [24, 16, 8, 0].map((shift) => (word >>> shift) & 0xff).join(".");
}

/**
 * Whether a request from `ip` may use a client restricted to `allowed`.
 * No restriction admits anyone; a restriction refuses an address it cannot
 * name, since "we do not know where this came from" is not on the list.
 */
export function ipAllowed(ip: string | null, allowed: string[]): boolean {
  if (allowed.length === 0) return true;
  const from = ip ? normalizeIp(ip) : null;
  if (!from) return false;
  return allowed.some((entry) => normalizeIp(entry) === from);
}
