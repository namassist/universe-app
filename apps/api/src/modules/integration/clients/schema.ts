import { t } from "elysia";
import { INTEGRATION_SCOPES } from "@universe/contracts";
import {
  integrationClientDefaultSort,
  integrationClientFilterableFields,
  integrationClientFilterExample,
  integrationClientSortableFields,
} from "@repositories";
import { datatableQueryParams } from "@types";

import { type Assert, type IsExact } from "../../../libs/schemas";

/** The most addresses one client may be limited to. */
export const MAX_ALLOWED_IPS = 50;

/** The client list's query: paging, search, sort and the Status filter. */
export const ClientQuerySchema = datatableQueryParams({
  sortFields: integrationClientSortableFields,
  filterFields: integrationClientFilterableFields,
  defaultSort: integrationClientDefaultSort,
  filterExample: integrationClientFilterExample,
});

/** The id of a client in a path. */
export const ClientParamsSchema = t.Object({
  id: t.String({
    format: "uuid",
    description: "The client's id",
    examples: ["5d0c1b6e-8a47-4f0a-b2b4-3c7f6a1e9d20"],
  }),
});

/** What the list, the detail, and an answer that carries a token all say of a client. */
const clientFields = {
  id: t.String({
    format: "uuid",
    description: "The client's id",
    examples: ["5d0c1b6e-8a47-4f0a-b2b4-3c7f6a1e9d20"],
  }),
  name: t.String({
    description: "The client's name; unique among clients not revoked",
    examples: ["FMS"],
  }),
  tokenPrefix: t.String({
    description:
      "The first characters of the token, enough to tell clients apart; never the token",
    examples: ["uvk_AbCd12"],
  }),
  scopes: t.Array(t.String(), {
    description: "What the token may read",
    examples: [["employees:read"]],
  }),
  allowedIps: t.Array(t.String(), {
    description:
      "The addresses the token may be used from; empty means any address on the site network",
    examples: [["192.168.151.40"]],
  }),
  createdByName: t.String({
    description: "Who registered the client",
    examples: ["Budi Santoso"],
  }),
  createdAt: t.String({
    description: "When the client was registered, an ISO timestamp",
    examples: ["2026-12-18T01:30:00.000Z"],
  }),
  lastUsedAt: t.Nullable(t.String(), {
    description:
      "When the token was last used, an ISO timestamp, kept to the minute; null when never",
    examples: ["2026-12-19T03:15:00.000Z"],
  }),
  validFrom: t.String({
    description: "First day the token works, `YYYY-MM-DD`, site date",
    examples: ["2026-12-01"],
  }),
  validUntil: t.Nullable(t.String(), {
    description:
      "Last day the token works, inclusive, `YYYY-MM-DD`; null means it never expires",
    examples: ["2027-12-31"],
  }),
  revokedAt: t.Nullable(t.String(), {
    description:
      "When the client was revoked, an ISO timestamp; null while live",
    examples: [null],
  }),
  revokedByName: t.Nullable(t.String(), {
    description: "Who revoked the client; null while live",
    examples: [null],
  }),
};

/** One row of the client list. */
export const ClientListSchema = t.Object(clientFields);

/** One client, as its edit page reads it; a revoked client is answered too. */
export const ClientDetailSchema = ClientListSchema;

/** A client with its token: the answer of a create and of a rotate. */
export const ClientTokenSchema = t.Object({
  ...clientFields,
  token: t.String({
    description:
      "The token, shown this once and never stored; lost means rotated",
    examples: ["uvk_AbCd12Ef34Gh56Ij78Kl90Mn12Op34Qr56St78Uv90Wx"],
  }),
});

/**
 * A client's scopes as a request names them. Spelled out rather than
 * `t.UnionEnum(INTEGRATION_SCOPES)`: an absent `t.UnionEnum` field is filled
 * with its first value, so an edit that left the scopes out would hand the
 * client the first scope (`.claude/rules/security.md`). The assertion below
 * stops the build if the list drifts from the contracts.
 */
const ScopeUnion = t.Union([t.Literal("employees:read")], {
  description: "A scope the token may read",
  examples: ["employees:read"],
});

/* eslint-disable-next-line @typescript-eslint/no-unused-vars -- referenced by nothing on purpose: it only stops compiling on a drift */
type _ScopeInSync = Assert<
  IsExact<(typeof ScopeUnion)["static"], (typeof INTEGRATION_SCOPES)[number]>
>;

const clientName = t.String({
  minLength: 1,
  maxLength: 100,
  description:
    "The client's name; unique among clients not revoked, whatever the case",
  examples: ["FMS"],
});

const scopes = t.Array(ScopeUnion, {
  minItems: 1,
  description: "What the token may read",
  examples: [["employees:read"]],
});

const allowedIps = t.Array(t.String({ maxLength: 64 }), {
  maxItems: MAX_ALLOWED_IPS,
  description: `The addresses the token may be used from, at most ${MAX_ALLOWED_IPS}; kept in one spelling, without repeats. Empty: any address on the site network`,
  examples: [["192.168.151.40"]],
});

/** A site calendar date, as a date picker sends it. */
const siteDate = (description: string) =>
  t.String({
    pattern: "^\\d{4}-\\d{2}-\\d{2}$",
    description,
    examples: ["2026-12-31"],
  });

/** A new client. */
export const ClientCreateSchema = t.Object({
  name: clientName,
  scopes,
  allowedIps: t.Optional(allowedIps),
  validFrom: t.Optional(
    siteDate("First day the token works, `YYYY-MM-DD`; absent: today")
  ),
  validUntil: t.Optional(
    t.Nullable(
      siteDate(
        "Last day the token works, inclusive, `YYYY-MM-DD`; absent or null: it never expires"
      )
    )
  ),
});

/** A change to a client: only what is sent changes. */
export const ClientUpdateSchema = t.Object(
  {
    name: t.Optional(clientName),
    scopes: t.Optional(scopes),
    allowedIps: t.Optional(allowedIps),
    validFrom: t.Optional(siteDate("First day the token works, `YYYY-MM-DD`")),
    validUntil: t.Optional(
      t.Nullable(
        siteDate(
          "Last day the token works, inclusive, `YYYY-MM-DD`; null: it never expires"
        )
      )
    ),
  },
  { additionalProperties: false }
);

/** The dates a new token is given when it replaces the old one. */
export const ClientRotateSchema = t.Object({
  validFrom: siteDate("First day the new token works, `YYYY-MM-DD`"),
  validUntil: t.Nullable(
    siteDate(
      "Last day the new token works, inclusive, `YYYY-MM-DD`; null: it never expires"
    )
  ),
});
