/**
 * Integrasi API — the admin's side of the integration tokens.
 *
 * A service is registered here, given its scopes and (optionally) the
 * addresses it may call from, and handed a token **once**: the create
 * response is the only place the token ever appears, since only its hash is
 * kept. Lost means revoked and re-issued, which is the whole recovery story —
 * there is nothing to look up.
 *
 * Revoking stamps rather than deletes, so the list still says who had access
 * and until when, and frees the name for the replacement.
 */

import {
  and,
  asc,
  count,
  desc,
  eq,
  gt,
  gte,
  ilike,
  isNotNull,
  isNull,
  lt,
  lte,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { Elysia, t } from "elysia";
import {
  INTEGRATION_DEFAULT_PAGE_SIZE,
  INTEGRATION_ENDING_WINDOW_DAYS,
  INTEGRATION_FILTER_SPEC,
  INTEGRATION_SCOPES,
  INTEGRATION_STATUSES,
  isIntegrationStatus,
  parseFilters,
  type Filter,
  type IntegrationScope,
  type IntegrationStatus,
} from "@universe/contracts";

import { requireAuth } from "../../plugins/auth";
import { db, isUniqueViolation, schema } from "../../db/index";
import { mintToken, normalizeIp } from "./service";
import { localDate } from "../muster/service";
import { literalPattern } from "../../libs/like";
import { ErrorSchema } from "../../libs/schemas";

const ic = schema.integrationClients;
const creator = alias(schema.users, "integration_creator");
const revoker = alias(schema.users, "integration_revoker");

const LIVE_NAME_INDEX = "integration_clients_live_name_idx";

const forbidden = { code: "forbidden", message: "Akses ditolak" };
/** The most addresses one client may be limited to. */
const MAX_IPS = 50;

const notFound = { code: "not_found", message: "Klien tidak ditemukan" };
const nameTaken = {
  code: "name_taken",
  message: "Nama ini sudah dipakai klien yang masih aktif",
};
const alreadyRevoked = {
  code: "already_revoked",
  message: "Token ini sudah dicabut",
};

const ClientSchema = t.Object({
  id: t.String(),
  name: t.String(),
  tokenPrefix: t.String(),
  scopes: t.Array(t.String()),
  allowedIps: t.Array(t.String()),
  createdByName: t.String(),
  createdAt: t.String(),
  lastUsedAt: t.Nullable(t.String()),
  /** First day the token works, `YYYY-MM-DD`, site date. */
  validFrom: t.String(),
  /** Last day it works, inclusive; null = never expires. */
  validUntil: t.Nullable(t.String()),
  revokedAt: t.Nullable(t.String()),
  revokedByName: t.Nullable(t.String()),
});

/** A 422 of the date checks: `field` names the date an `invalid_date` is about. */
const DateRefusalSchema = t.Object({
  code: t.String(),
  message: t.String(),
  // A plain string: `UnionEnum` would fill in its first value when absent.
  field: t.Optional(t.String()),
});

/** A site calendar date, as a date picker sends it. */
const SiteDate = t.String({ pattern: "^\\d{4}-\\d{2}-\\d{2}$" });
const ValidityBody = t.Object({
  validFrom: SiteDate,
  /** Null: the token never expires. */
  validUntil: t.Nullable(SiteDate),
});

/** `2026-02-31` matches the pattern; only a round trip says it is no day. */
const isRealDate = (value: string) =>
  !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) &&
  new Date(`${value}T00:00:00Z`).toISOString().startsWith(value);

/**
 * Why a range cannot be saved, or null when it can. An end already behind
 * today would issue a token that is dead on arrival, which is a mistake, not
 * a choice — a token meant to stop now is revoked. An edit judges the end
 * against today only when it sends one (`endSent`), so an expired client can
 * be renamed without its past end being held against it.
 */
function rangeRefusal(
  validFrom: string,
  validUntil: string | null,
  endSent = true
) {
  if (!isRealDate(validFrom) || (validUntil && !isRealDate(validUntil)))
    return {
      code: "invalid_date",
      message: "Tanggal tidak valid",
      // Which date is no day, so the form can mark the right one.
      field: isRealDate(validFrom) ? "validUntil" : "validFrom",
    };
  if (validUntil && validUntil < validFrom)
    return {
      code: "invalid_range",
      message: "Tanggal akhir tidak boleh sebelum tanggal mulai",
    };
  if (endSent && validUntil && validUntil < localDate(new Date()))
    return {
      code: "already_ended",
      message: "Tanggal akhir sudah lewat — cabut token kalau ingin dihentikan",
    };
  return null;
}

const CreatedSchema = t.Composite([
  ClientSchema,
  t.Object({
    /** The only time it is ever shown. */
    token: t.String(),
  }),
]);

/** A page of clients, in the register's dialect (ADR-0012). */
const ClientPageSchema = t.Object({
  rows: t.Array(ClientSchema),
  /** Everything matching the search and filters, not this page. */
  total: t.Integer(),
  page: t.Integer(),
  pageSize: t.Integer(),
});

/** `today` plus `days`, both `YYYY-MM-DD` on the site calendar. */
function addDays(date: string, days: number): string {
  const at = new Date(`${date}T00:00:00Z`);
  at.setUTCDate(at.getUTCDate() + days);
  return at.toISOString().slice(0, 10);
}

/**
 * What each Status means as a where clause, judged against the site date.
 * They partition the table: revoked when revoked; otherwise scheduled before
 * the start, expired after the end, ending within the warning window of the
 * end (the last day included), active otherwise.
 */
function statusClauses(today: string): Record<IntegrationStatus, SQL> {
  const live = isNull(ic.revokedAt);
  const started = lte(ic.validFrom, today);
  const endingBy = addDays(today, INTEGRATION_ENDING_WINDOW_DAYS);
  const notEnded = or(isNull(ic.validUntil), gte(ic.validUntil, today))!;
  return {
    revoked: isNotNull(ic.revokedAt),
    scheduled: and(live, gt(ic.validFrom, today))!,
    expired: and(live, started, lt(ic.validUntil, today))!,
    ending: and(
      live,
      started,
      gte(ic.validUntil, today),
      lte(ic.validUntil, endingBy)
    )!,
    active: and(
      live,
      started,
      notEnded,
      or(isNull(ic.validUntil), gt(ic.validUntil, endingBy))!
    )!,
  };
}

/** The Status filter as a where clause; a malformed one is dropped. */
function statusWhere(
  filter: Filter | undefined,
  today: string
): SQL | undefined {
  if (filter?.type !== "choice") return undefined;
  const listed = filter.values.filter(isIntegrationStatus);
  if (!listed.length) return undefined;
  const keep = INTEGRATION_STATUSES.filter((status) =>
    filter.operator === "in"
      ? listed.includes(status)
      : !listed.includes(status)
  );
  if (keep.length === INTEGRATION_STATUSES.length) return undefined;
  if (!keep.length) return sql`false`;
  const clauses = statusClauses(today);
  return or(...keep.map((status) => clauses[status]));
}

/** What the list's search and filters mean: one where clause for page and count. */
function clientWhere(query: { q?: string; status?: string }, today: string) {
  const needle = query.q?.trim();
  const filters = parseFilters(INTEGRATION_FILTER_SPEC, (name) =>
    name === "status" ? query.status : undefined
  );
  return and(
    statusWhere(filters.status, today),
    needle ? ilike(ic.name, literalPattern(needle)) : undefined
  );
}

function listed() {
  return db
    .select({
      id: ic.id,
      name: ic.name,
      tokenPrefix: ic.tokenPrefix,
      scopes: ic.scopes,
      allowedIps: ic.allowedIps,
      createdByName: creator.name,
      createdAt: ic.createdAt,
      lastUsedAt: ic.lastUsedAt,
      validFrom: ic.validFrom,
      validUntil: ic.validUntil,
      revokedAt: ic.revokedAt,
      revokedByName: revoker.name,
    })
    .from(ic)
    .innerJoin(creator, eq(creator.id, ic.createdBy))
    .leftJoin(revoker, eq(revoker.id, ic.revokedBy));
}

type ListedRow = Awaited<ReturnType<typeof listed>>[number];

const toClient = (row: ListedRow) => ({
  ...row,
  createdAt: row.createdAt.toISOString(),
  lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
  revokedAt: row.revokedAt?.toISOString() ?? null,
});

async function clientById(id: string) {
  const [row] = await listed().where(eq(ic.id, id)).limit(1);
  return row ? toClient(row) : null;
}

/** A write that matched no live client: revoked (409) or never there (404). */
async function whyNotLive(id: string) {
  return (await clientById(id))
    ? ({ code: 409, body: alreadyRevoked } as const)
    : ({ code: 404, body: notFound } as const);
}

/**
 * Every entry an address, kept in the one spelling the macro compares
 * against (`normalizeIp`), without repeats — or the first that is not one.
 */
function cleanIps(raw: string[]): { ips: string[] } | { bad: string } {
  const ips: string[] = [];
  for (const entry of raw.map((ip) => ip.trim()).filter(Boolean)) {
    const ip = normalizeIp(entry);
    if (!ip) return { bad: entry };
    if (!ips.includes(ip)) ips.push(ip);
  }
  return { ips };
}

/** One field of an edit that changed: what it was and what it became. */
type Change = { field: string; from: unknown; to: unknown };

const sameSet = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((value) => b.includes(value));

/**
 * `JSON.stringify` for a log line: it escapes `\n` and `\r`, but leaves
 * U+2028, U+2029 and U+0085 raw, and log viewers treat those as line breaks.
 */
const jsonForLog = (value: unknown) =>
  JSON.stringify(value).replace(
    /[\u0085\u2028\u2029]/g,
    (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`
  );

/**
 * The one line an edit leaves in the server log. Values go through
 * `jsonForLog`, so a name holding a line break of any kind cannot forge a
 * second line. The token and its prefix are not in anything this function is
 * given.
 */
function changeLogLine(
  client: { id: string; name: string },
  actor: { id: string; name: string },
  changes: Change[]
) {
  const what = changes
    .map(
      ({ field, from, to }) =>
        `${field}: ${jsonForLog(from)} → ${jsonForLog(to)}`
    )
    .join("; ");
  return `[integration] edited ${jsonForLog(client.name)} (${client.id}) by ${jsonForLog(actor.name)} (${actor.id}): ${what}`;
}

type EditBody = {
  name?: string;
  scopes?: IntegrationScope[];
  allowedIps?: string[];
  validFrom?: string;
  validUntil?: string | null;
};

type Edit =
  | {
      refused: {
        code: 404 | 409 | 422;
        body: { code: string; message: string };
      };
    }
  | { changes: Change[]; name: string };

/**
 * Applies an edit to a live client in one transaction, the row locked, so the
 * old values that are logged are the ones that were really replaced. Only what
 * differs is written; an edit that changes nothing writes and stamps nothing.
 */
async function applyEdit(id: string, body: EditBody): Promise<Edit> {
  return db.transaction(async (tx) => {
    const [current] = await tx
      .select({
        name: ic.name,
        scopes: ic.scopes,
        allowedIps: ic.allowedIps,
        validFrom: ic.validFrom,
        validUntil: ic.validUntil,
        revokedAt: ic.revokedAt,
      })
      .from(ic)
      .where(eq(ic.id, id))
      .for("update")
      .limit(1);
    if (!current) return { refused: { code: 404, body: notFound } };
    if (current.revokedAt)
      return { refused: { code: 409, body: alreadyRevoked } };

    const set: Partial<typeof ic.$inferInsert> = {};
    const changes: Change[] = [];

    if (body.name !== undefined) {
      const name = body.name.trim();
      if (!name)
        return {
          refused: {
            code: 422,
            body: { code: "invalid_name", message: "Nama klien wajib diisi" },
          },
        };
      if (name !== current.name) {
        set.name = name;
        changes.push({ field: "name", from: current.name, to: name });
      }
    }

    if (body.scopes !== undefined) {
      const scopes = [...new Set(body.scopes)];
      if (!sameSet(scopes, current.scopes)) {
        set.scopes = scopes;
        changes.push({ field: "scopes", from: current.scopes, to: scopes });
      }
    }

    if (body.allowedIps !== undefined) {
      const cleaned = cleanIps(body.allowedIps);
      if ("bad" in cleaned)
        return {
          refused: {
            code: 422,
            body: {
              code: "invalid_ip",
              message: `"${cleaned.bad}" bukan alamat IP`,
            },
          },
        };
      if (!sameSet(cleaned.ips, current.allowedIps)) {
        set.allowedIps = cleaned.ips;
        changes.push({
          field: "allowedIps",
          from: current.allowedIps,
          to: cleaned.ips,
        });
      }
    }

    // The dates are judged only when one is sent, and the range as it will
    // stand: a start sent alone still has to fall before the end kept.
    if (body.validFrom !== undefined || body.validUntil !== undefined) {
      const validFrom = body.validFrom ?? current.validFrom;
      const validUntil =
        body.validUntil !== undefined ? body.validUntil : current.validUntil;
      const refusal = rangeRefusal(
        validFrom,
        validUntil,
        body.validUntil !== undefined
      );
      if (refusal) return { refused: { code: 422, body: refusal } };
      if (validFrom !== current.validFrom) {
        set.validFrom = validFrom;
        changes.push({
          field: "validFrom",
          from: current.validFrom,
          to: validFrom,
        });
      }
      if (validUntil !== current.validUntil) {
        set.validUntil = validUntil;
        changes.push({
          field: "validUntil",
          from: current.validUntil,
          to: validUntil,
        });
      }
    }

    if (!changes.length) return { changes, name: current.name };
    await tx
      .update(ic)
      .set({ ...set, updatedAt: sql`now()` })
      .where(eq(ic.id, id));
    return { changes, name: set.name ?? current.name };
  });
}

export const integrationClientRoutes = new Elysia({
  prefix: "/integration-clients",
  detail: { tags: ["integrations"] },
})
  .use(requireAuth)

  .get(
    "/",
    async ({ query }) => {
      const page = query.page ?? 1;
      const pageSize = query.pageSize ?? INTEGRATION_DEFAULT_PAGE_SIZE;
      const where = clientWhere(query, localDate(new Date()));
      const [rows, [totals]] = await Promise.all([
        listed()
          .where(where)
          // Revoked last, then the latest change, the latest creation, name
          // and id, so ties never reorder and pages never overlap.
          .orderBy(
            sql`${ic.revokedAt} is not null`,
            desc(ic.updatedAt),
            desc(ic.createdAt),
            asc(ic.name),
            asc(ic.id)
          )
          .limit(pageSize)
          .offset((page - 1) * pageSize),
        db.select({ total: count() }).from(ic).where(where),
      ]);
      return {
        rows: rows.map(toClient),
        total: totals?.total ?? 0,
        page,
        pageSize,
      };
    },
    {
      auth: { menu: "integrations", mode: "view" },
      query: t.Object({
        q: t.Optional(t.String()),
        status: t.Optional(t.String()),
        page: t.Optional(t.Integer({ minimum: 1 })),
        pageSize: t.Optional(t.Integer({ minimum: 1, maximum: 100 })),
      }),
      response: {
        200: ClientPageSchema,
        401: ErrorSchema,
        403: ErrorSchema,
      },
      detail: {
        summary: "A page of integration clients (never their tokens)",
        description:
          "Paged (ADR-0012): no unbounded mode. A page past the end answers no rows and the true total. `q` searches the name; `status` is `operator.value` over active, ending, scheduled, expired, revoked (ADR-0013), judged against the site date. Order: revoked last, then most recently updated, created, name, id.",
      },
    }
  )

  .post(
    "/",
    async ({ body, principal, set, status }) => {
      if (principal.kind !== "user") return status(403, forbidden);

      const name = body.name.trim();
      if (!name)
        return status(422, {
          code: "invalid_name",
          message: "Nama klien wajib diisi",
        });
      const cleaned = cleanIps(body.allowedIps ?? []);
      if ("bad" in cleaned)
        return status(422, {
          code: "invalid_ip",
          message: `"${cleaned.bad}" bukan alamat IP`,
        });
      const validFrom = body.validFrom ?? localDate(new Date());
      const validUntil = body.validUntil ?? null;
      const refusal = rangeRefusal(validFrom, validUntil);
      if (refusal) return status(422, refusal);

      const minted = mintToken();
      try {
        const [row] = await db
          .insert(ic)
          .values({
            name,
            tokenHash: minted.hash,
            tokenPrefix: minted.prefix,
            scopes: [...new Set(body.scopes)],
            allowedIps: cleaned.ips,
            validFrom,
            validUntil,
            createdBy: principal.id,
            updatedAt: sql`now()`,
          })
          .returning({ id: ic.id });
        const client = await clientById(row!.id);
        // The one response that carries a token: no proxy or browser keeps it.
        set.headers["cache-control"] = "no-store";
        return status(201, { ...client!, token: minted.token });
      } catch (error) {
        if (isUniqueViolation(error, LIVE_NAME_INDEX))
          return status(409, nameTaken);
        throw error;
      }
    },
    {
      auth: { menu: "integrations", mode: "manage" },
      body: t.Object({
        name: t.String({ minLength: 1, maxLength: 100 }),
        scopes: t.Array(t.UnionEnum(INTEGRATION_SCOPES), { minItems: 1 }),
        allowedIps: t.Optional(
          t.Array(t.String({ maxLength: 64 }), { maxItems: MAX_IPS })
        ),
        /** Absent: today. */
        validFrom: t.Optional(SiteDate),
        /** Absent or null: the token never expires. */
        validUntil: t.Optional(t.Nullable(SiteDate)),
      }),
      response: {
        201: CreatedSchema,
        401: ErrorSchema,
        403: ErrorSchema,
        409: ErrorSchema,
        422: DateRefusalSchema,
      },
      detail: { summary: "Register a service and issue its token (once)" },
    }
  )

  /* The edit page's prefetch. A revoked client is served too, as revoked: the
     page decides what to show, and the PATCH refuses it. Never the token. */
  .get(
    "/:id",
    async ({ params, status }) => {
      const client = await clientById(params.id);
      return client ? client : status(404, notFound);
    },
    {
      auth: { menu: "integrations", mode: "view" },
      params: t.Object({ id: t.String({ format: "uuid" }) }),
      response: {
        200: ClientSchema,
        401: ErrorSchema,
        403: ErrorSchema,
        404: ErrorSchema,
      },
      detail: { summary: "One integration client (never its token)" },
    }
  )

  /* Edits a live client and keeps its token. Access and address changes are
     read from the row on the service's next request, so they apply at once.
     The handler reads these five body fields by name and nothing else (the
     schema also strips any other), so no privilege or credential column can
     ride along in a body. */
  .patch(
    "/:id",
    async ({ params, body, principal, status }) => {
      if (principal.kind !== "user") return status(403, forbidden);
      let edit: Edit;
      try {
        edit = await applyEdit(params.id, body);
      } catch (error) {
        if (isUniqueViolation(error, LIVE_NAME_INDEX))
          return status(409, nameTaken);
        throw error;
      }
      if ("refused" in edit)
        return status(edit.refused.code, edit.refused.body);
      if (edit.changes.length)
        console.log(
          changeLogLine(
            { id: params.id, name: edit.name },
            { id: principal.id, name: principal.name },
            edit.changes
          )
        );
      return (await clientById(params.id))!;
    },
    {
      auth: { menu: "integrations", mode: "manage" },
      params: t.Object({ id: t.String({ format: "uuid" }) }),
      body: t.Object(
        {
          name: t.Optional(t.String({ minLength: 1, maxLength: 100 })),
          scopes: t.Optional(
            t.Array(t.UnionEnum(INTEGRATION_SCOPES), { minItems: 1 })
          ),
          allowedIps: t.Optional(
            t.Array(t.String({ maxLength: 64 }), { maxItems: MAX_IPS })
          ),
          validFrom: t.Optional(SiteDate),
          /** Null: the token never expires. */
          validUntil: t.Optional(t.Nullable(SiteDate)),
        },
        { additionalProperties: false }
      ),
      response: {
        200: ClientSchema,
        401: ErrorSchema,
        403: ErrorSchema,
        404: ErrorSchema,
        409: ErrorSchema,
        422: DateRefusalSchema,
      },
      detail: {
        summary: "Edit a client: name, access, addresses, dates (token kept)",
        description:
          "Every field is optional; send only what changes. A revoked client is 409 `already_revoked`; a name a live client holds is 409 `name_taken`; 422 `invalid_name`, `invalid_ip`, and the date refusals, which are judged only when a date is sent. A change to access or addresses applies on the service's next request. Every edit that changes something is one `[integration]` server log line (never the token).",
      },
    }
  )

  /* A new token for the same client — lost, leaked, or due for a change. The
     old one is dead from the next request; name, scopes and addresses stay,
     and the new token is shown once, as at creation. */
  .post(
    "/:id/rotate",
    async ({ params, body, principal, set, status }) => {
      if (principal.kind !== "user") return status(403, forbidden);
      const refusal = rangeRefusal(body.validFrom, body.validUntil);
      if (refusal) return status(422, refusal);

      const minted = mintToken();
      const [rotated] = await db
        .update(ic)
        .set({
          tokenHash: minted.hash,
          tokenPrefix: minted.prefix,
          validFrom: body.validFrom,
          validUntil: body.validUntil,
          lastUsedAt: null,
          updatedAt: sql`now()`,
        })
        .where(and(eq(ic.id, params.id), isNull(ic.revokedAt)))
        .returning({ id: ic.id });
      if (!rotated) {
        const why = await whyNotLive(params.id);
        return status(why.code, why.body);
      }
      set.headers["cache-control"] = "no-store";
      const client = await clientById(params.id);
      return { ...client!, token: minted.token };
    },
    {
      auth: { menu: "integrations", mode: "manage" },
      params: t.Object({ id: t.String({ format: "uuid" }) }),
      body: ValidityBody,
      response: {
        200: CreatedSchema,
        401: ErrorSchema,
        403: ErrorSchema,
        404: ErrorSchema,
        409: ErrorSchema,
        422: DateRefusalSchema,
      },
      detail: { summary: "Replace a client's token (shown once)" },
    }
  )

  .post(
    "/:id/revoke",
    async ({ params, principal, status }) => {
      if (principal.kind !== "user") return status(403, forbidden);

      // Conditional, so two admins revoking at once cannot both "succeed".
      const [revoked] = await db
        .update(ic)
        .set({
          revokedAt: new Date(),
          revokedBy: principal.id,
          updatedAt: sql`now()`,
        })
        .where(and(eq(ic.id, params.id), isNull(ic.revokedAt)))
        .returning({ id: ic.id });
      if (!revoked) {
        const why = await whyNotLive(params.id);
        return status(why.code, why.body);
      }
      return (await clientById(params.id))!;
    },
    {
      auth: { menu: "integrations", mode: "manage" },
      params: t.Object({ id: t.String({ format: "uuid" }) }),
      response: {
        200: ClientSchema,
        401: ErrorSchema,
        403: ErrorSchema,
        404: ErrorSchema,
        409: ErrorSchema,
      },
      detail: { summary: "Revoke a service's token" },
    }
  );
