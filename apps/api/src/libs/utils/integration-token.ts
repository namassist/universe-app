/**
 * Integration tokens — minted once, stored as a hash, read off a bearer header.
 *
 * A token is 32 random bytes, so sha256 is enough to keep it: there is nothing
 * to brute-force that a slow password hash would protect, and a fast hash is
 * what lets authentication be one index probe on `token_hash` rather than a
 * scan comparing every client's argon2 in turn.
 */

import { createHash, randomBytes } from "node:crypto";
import { INTEGRATION_TOKEN_PREFIX } from "@universe/contracts";

const TOKEN_BYTES = 32;
/** Characters after the prefix kept for the screen — enough to tell apart. */
const SHOWN_CHARS = 6;
/** base64url of 32 bytes, unpadded. */
const TOKEN_BODY = /^[A-Za-z0-9_-]{43}$/;

export type MintedToken = {
  /** Shown to the admin once, never stored. */
  token: string;
  hash: string;
  prefix: string;
};

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function mintToken(): MintedToken {
  const token =
    INTEGRATION_TOKEN_PREFIX + randomBytes(TOKEN_BYTES).toString("base64url");
  return {
    token,
    hash: hashToken(token),
    prefix: token.slice(0, INTEGRATION_TOKEN_PREFIX.length + SHOWN_CHARS),
  };
}

/**
 * The token in an `Authorization: Bearer …` header, or null when the header
 * carries anything else — a user's bearer session id included, which is what
 * keeps the two kinds of caller from ever being mistaken for one another.
 */
export function presentedToken(header: string | undefined): string | null {
  if (!header?.startsWith("Bearer ")) return null;
  const value = header.slice("Bearer ".length).trim();
  if (!value.startsWith(INTEGRATION_TOKEN_PREFIX)) return null;
  const body = value.slice(INTEGRATION_TOKEN_PREFIX.length);
  return TOKEN_BODY.test(body) ? value : null;
}
