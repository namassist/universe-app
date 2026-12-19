/**
 * The integration token: what is handed to a service once, and what is kept.
 * Pure — no database, no Redis.
 */

import { describe, expect, test } from "bun:test";
import { INTEGRATION_TOKEN_PREFIX } from "@universe/contracts";

import { hashToken, mintToken, presentedToken } from "@utils";

describe("mintToken", () => {
  test("hands out a prefixed token and keeps only its hash", () => {
    const minted = mintToken();

    expect(minted.token.startsWith(INTEGRATION_TOKEN_PREFIX)).toBe(true);
    expect(minted.hash).toBe(hashToken(minted.token));
    expect(minted.hash).not.toContain(minted.token);
    // 32 random bytes, base64url: 43 characters after the prefix.
    expect(minted.token.length).toBe(INTEGRATION_TOKEN_PREFIX.length + 43);
  });

  test("the shown prefix identifies the token without revealing it", () => {
    const minted = mintToken();

    expect(minted.token.startsWith(minted.prefix)).toBe(true);
    expect(minted.prefix.length).toBe(INTEGRATION_TOKEN_PREFIX.length + 6);
  });

  test("two tokens are never the same", () => {
    const seen = new Set(Array.from({ length: 50 }, () => mintToken().token));
    expect(seen.size).toBe(50);
  });
});

describe("hashToken", () => {
  test("is a stable sha256 in hex", () => {
    expect(hashToken("uvk_abc")).toBe(hashToken("uvk_abc"));
    expect(hashToken("uvk_abc")).toMatch(/^[0-9a-f]{64}$/);
    expect(hashToken("uvk_abc")).not.toBe(hashToken("uvk_abd"));
  });
});

describe("presentedToken", () => {
  test("reads a bearer token of ours", () => {
    const { token } = mintToken();
    expect(presentedToken(`Bearer ${token}`)).toBe(token);
  });

  test("refuses anything that is not one of our tokens", () => {
    expect(presentedToken(undefined)).toBeNull();
    expect(presentedToken("")).toBeNull();
    expect(presentedToken("Basic dXNlcjpwYXNz")).toBeNull();
    // A user's bearer session id is not an integration token.
    expect(presentedToken(`Bearer ${crypto.randomUUID()}`)).toBeNull();
    expect(presentedToken(`Bearer ${INTEGRATION_TOKEN_PREFIX}`)).toBeNull();
  });
});
