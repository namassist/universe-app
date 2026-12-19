/**
 * One Integration client as the admin screen reads it: the list's row, and the
 * detail's. Never the token or its hash; the prefix is what the screen shows.
 */
export type IntegrationClientList = {
  id: string;
  name: string;
  /** The first characters of the token, enough to tell clients apart. */
  tokenPrefix: string;
  scopes: string[];
  allowedIps: string[];
  createdByName: string;
  /** ISO timestamp. */
  createdAt: string;
  /** ISO timestamp; `null` when the token was never used. */
  lastUsedAt: string | null;
  /** First day the token works, `YYYY-MM-DD`, site date. */
  validFrom: string;
  /** Last day it works, inclusive; `null` means it never expires. */
  validUntil: string | null;
  /** ISO timestamp; `null` while the client is live. */
  revokedAt: string | null;
  revokedByName: string | null;
};

/** One client as its edit page reads it: the list's row, read by id. */
export type IntegrationClientDetail = IntegrationClientList;

/**
 * The stored row of a client, without its token hash: what the repository
 * returns where a service needs the columns themselves (the id lookup, the
 * live-name lookup, a create).
 */
export type IntegrationClientRecord = {
  id: string;
  name: string;
  tokenPrefix: string;
  scopes: string[];
  allowedIps: string[];
  createdBy: string;
  createdAt: Date;
  updatedAt: Date;
  lastUsedAt: Date | null;
  validFrom: string;
  validUntil: string | null;
  revokedBy: string | null;
  revokedAt: Date | null;
};

/**
 * What the token check reads of the live client holding a token's hash: the
 * only row the repository returns for the token's sake, and still no hash.
 */
export type IntegrationClientForToken = {
  id: string;
  name: string;
  scopes: string[];
  allowedIps: string[];
  validFrom: string;
  validUntil: string | null;
};

/** One field of an edit that changed: what it was and what it became. */
export type IntegrationClientChange = {
  field: "name" | "scopes" | "allowedIps" | "validFrom" | "validUntil";
  from: unknown;
  to: unknown;
};
