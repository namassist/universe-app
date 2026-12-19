/**
 * Integration clients: the services that read our API with a token of their
 * own. The admin's list, lookups and writes read here, and so does the token
 * check of the public integration API.
 *
 * No row leaves with the token hash except the one the token check reads, and
 * even that is the client's identity and limits, not the hash.
 */

import {
  and,
  asc,
  eq,
  gt,
  gte,
  ilike,
  isNotNull,
  isNull,
  lt,
  lte,
  ne,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import {
  INTEGRATION_ENDING_WINDOW_DAYS,
  INTEGRATION_FILTER_SPEC,
  INTEGRATION_STATUSES,
  isIntegrationStatus,
  type Filter,
  type IntegrationStatus,
} from "@universe/contracts";
import type {
  DatatableType,
  DefaultSort,
  IntegrationClientChange,
  IntegrationClientDetail,
  IntegrationClientForToken,
  IntegrationClientList,
  IntegrationClientRecord,
  PaginationResponse,
} from "@types";
import { DatatableToolkit } from "@utils";

import { db, schema, type Transaction } from "../../db/index";
import { literalPattern } from "../like";

const ic = schema.integrationClients;
const creator = alias(schema.users, "integration_creator");
const revoker = alias(schema.users, "integration_revoker");

/**
 * The list's sort keys. `recent` is its own order: live clients first, then
 * the latest change, then the latest creation. Compound, so it reads in one
 * direction: `desc` puts a live client (`true`) before a revoked one.
 */
const integrationClientOrderableColumns = {
  recent: [sql`(${ic.revokedAt} is null)`, ic.updatedAt, ic.createdAt],
  name: ic.name,
};

export const integrationClientSortableFields = Object.keys(
  integrationClientOrderableColumns
);

export const integrationClientDefaultSort: DefaultSort = {
  sort: "recent",
  direction: "desc",
};

/** Equal rows never swap places between pages. */
const integrationClientTieBreakers = [asc(ic.name), asc(ic.id)];

/**
 * The list's filters, as the screen declares them in `@universe/contracts`:
 * one closed choice, the Status.
 */
export const integrationClientFilterableFields = DatatableToolkit.fieldsOf(
  INTEGRATION_FILTER_SPEC,
  { status: { enum: INTEGRATION_STATUSES } }
);

export const integrationClientFilterExample: Record<
  keyof typeof INTEGRATION_FILTER_SPEC,
  string
> = {
  status: "in.active,ending",
};

/** `date` plus `days`, both `YYYY-MM-DD` on the site calendar. */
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
      or(isNull(ic.validUntil), gt(ic.validUntil, endingBy))!
    )!,
  };
}

/**
 * The Status filter as a where clause. `readFilters` has already refused a
 * value outside the five, so what reaches here is a choice of known statuses.
 */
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

const listColumns = {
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
};

/** The stored row, column by column: every one but the token hash. */
const recordColumns = {
  id: ic.id,
  name: ic.name,
  tokenPrefix: ic.tokenPrefix,
  scopes: ic.scopes,
  allowedIps: ic.allowedIps,
  createdBy: ic.createdBy,
  createdAt: ic.createdAt,
  updatedAt: ic.updatedAt,
  lastUsedAt: ic.lastUsedAt,
  validFrom: ic.validFrom,
  validUntil: ic.validUntil,
  revokedBy: ic.revokedBy,
  revokedAt: ic.revokedAt,
};

/** What the token check reads: who it is and the limits of its token. */
const tokenColumns = {
  id: ic.id,
  name: ic.name,
  scopes: ic.scopes,
  allowedIps: ic.allowedIps,
  validFrom: ic.validFrom,
  validUntil: ic.validUntil,
};

/** The most often `last_used_at` is stamped: it is for the screen, not an audit. */
const TOUCH_EVERY_MS = 60_000;

const sameSet = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((value) => b.includes(value));

/** What a new client is made of; the token arrives already hashed. */
export type IntegrationClientCreate = {
  name: string;
  tokenHash: string;
  tokenPrefix: string;
  scopes: string[];
  allowedIps: string[];
  validFrom: string;
  validUntil: string | null;
  createdBy: string;
};

/** The fields an edit may change; an absent one is left as it is. */
export type IntegrationClientUpdate = {
  name?: string;
  scopes?: string[];
  allowedIps?: string[];
  validFrom?: string;
  validUntil?: string | null;
};

/** What a rotation puts in place of the old token and its dates. */
export type IntegrationClientRotation = {
  tokenHash: string;
  tokenPrefix: string;
  validFrom: string;
  validUntil: string | null;
};

const toList = (
  row: Awaited<ReturnType<ReturnType<typeof listed>["limit"]>>[number]
): IntegrationClientList => ({
  ...row,
  createdAt: row.createdAt.toISOString(),
  lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
  revokedAt: row.revokedAt?.toISOString() ?? null,
});

/** The list's columns over their joins, for the page and the detail alike. */
function listed(database: typeof db | Transaction) {
  return database
    .select(listColumns)
    .from(ic)
    .innerJoin(creator, eq(creator.id, ic.createdBy))
    .leftJoin(revoker, eq(revoker.id, ic.revokedBy))
    .$dynamic();
}

export const IntegrationClientRepository = () => {
  const dbInstance = db;

  /**
   * A page of the client list: the search over the name, the Status filter
   * judged against `today` (the site's date, `localDate(new Date())`), and the
   * sort, on the page and on its count alike. An unknown filter key, an
   * unreadable or unknown value, or an unknown sort is a `BadRequestError`.
   */
  async function findAll(
    queryParam: DatatableType,
    today: string
  ): Promise<PaginationResponse<IntegrationClientList>> {
    const filters = DatatableToolkit.readFilters(
      queryParam.filter,
      integrationClientFilterableFields
    );
    const orderBy = DatatableToolkit.parseSort(
      integrationClientOrderableColumns,
      queryParam,
      integrationClientDefaultSort,
      integrationClientTieBreakers
    );
    const { page, limit, offset } = DatatableToolkit.paging(queryParam);
    const where = and(
      statusWhere(filters.status, today),
      queryParam.search
        ? ilike(ic.name, literalPattern(queryParam.search))
        : undefined
    );

    const [rows, totalCount] = await Promise.all([
      listed(dbInstance)
        .where(where)
        .orderBy(...orderBy)
        .limit(limit)
        .offset(offset),
      dbInstance.$count(ic, where),
    ]);
    return {
      data: rows.map(toList),
      meta: { page, limit, totalCount },
    };
  }

  /**
   * One client as the edit page reads it, revoked or not, with the creator's
   * and the revoker's names; `null` when there is none.
   */
  async function getDetail(
    id: string,
    tx?: Transaction
  ): Promise<IntegrationClientDetail | null> {
    const [row] = await listed(tx || dbInstance)
      .where(eq(ic.id, id))
      .limit(1);
    return row ? toList(row) : null;
  }

  /** The client as stored, token hash left out; `null` when there is none. */
  async function findById(
    id: string,
    tx?: Transaction
  ): Promise<IntegrationClientRecord | null> {
    const database = tx || dbInstance;
    const [row] = await database
      .select(recordColumns)
      .from(ic)
      .where(eq(ic.id, id))
      .limit(1);
    return row ?? null;
  }

  /**
   * The live client holding a name, whatever its case, leaving out `excludeId`
   * (the client being saved); `null` when none does. A revoked client's name
   * is free, as the live-name index has it.
   */
  async function findLiveByName(
    name: string,
    excludeId?: string,
    tx?: Transaction
  ): Promise<IntegrationClientRecord | null> {
    const database = tx || dbInstance;
    const [row] = await database
      .select(recordColumns)
      .from(ic)
      .where(
        and(
          sql`lower(${ic.name}) = lower(${name})`,
          isNull(ic.revokedAt),
          excludeId ? ne(ic.id, excludeId) : undefined
        )
      )
      .limit(1);
    return row ?? null;
  }

  /**
   * The live client a token's sha256 belongs to, with what the token check
   * judges (scopes, allowed addresses, dates); `null` for no such token or a
   * revoked one. The hash is the lookup key and never comes back.
   */
  async function findLiveByTokenHash(
    tokenHash: string,
    tx?: Transaction
  ): Promise<IntegrationClientForToken | null> {
    const database = tx || dbInstance;
    const [row] = await database
      .select(tokenColumns)
      .from(ic)
      .where(and(eq(ic.tokenHash, tokenHash), isNull(ic.revokedAt)))
      .limit(1);
    return row ?? null;
  }

  /** Writes a new client and answers it as stored, token hash left out. */
  async function create(
    data: IntegrationClientCreate,
    tx?: Transaction
  ): Promise<IntegrationClientRecord> {
    const database = tx || dbInstance;
    const [row] = await database
      .insert(ic)
      .values(data)
      .returning(recordColumns);
    if (!row) throw new Error("integration client insert returned no row");
    return row;
  }

  /**
   * The client as stored, its row locked until the caller's transaction ends:
   * what an edit judges (revoked? the range as it will stand?) before it
   * writes. `null` when there is none.
   */
  async function lockById(
    id: string,
    tx: Transaction
  ): Promise<IntegrationClientRecord | null> {
    const [row] = await tx
      .select(recordColumns)
      .from(ic)
      .where(eq(ic.id, id))
      .for("update")
      .limit(1);
    return row ?? null;
  }

  /**
   * Applies an edit to the client inside the caller's transaction, its row
   * locked, so the old values it answers are the ones really replaced. Only
   * a field that differs is written, and `updated_at` moves only when one
   * did: an edit that changes nothing writes and stamps nothing. Answers each
   * change, or `null` when there is no such client. A name a live client
   * already holds is the live-name violation, which propagates.
   */
  async function update(
    id: string,
    changes: IntegrationClientUpdate,
    tx: Transaction
  ): Promise<IntegrationClientChange[] | null> {
    const current = await lockById(id, tx);
    if (!current) return null;

    const set: Partial<typeof ic.$inferInsert> = {};
    const made: IntegrationClientChange[] = [];
    if (changes.name !== undefined && changes.name !== current.name) {
      set.name = changes.name;
      made.push({ field: "name", from: current.name, to: changes.name });
    }
    if (
      changes.scopes !== undefined &&
      !sameSet(changes.scopes, current.scopes)
    ) {
      set.scopes = changes.scopes;
      made.push({ field: "scopes", from: current.scopes, to: changes.scopes });
    }
    if (
      changes.allowedIps !== undefined &&
      !sameSet(changes.allowedIps, current.allowedIps)
    ) {
      set.allowedIps = changes.allowedIps;
      made.push({
        field: "allowedIps",
        from: current.allowedIps,
        to: changes.allowedIps,
      });
    }
    if (
      changes.validFrom !== undefined &&
      changes.validFrom !== current.validFrom
    ) {
      set.validFrom = changes.validFrom;
      made.push({
        field: "validFrom",
        from: current.validFrom,
        to: changes.validFrom,
      });
    }
    if (
      changes.validUntil !== undefined &&
      changes.validUntil !== current.validUntil
    ) {
      set.validUntil = changes.validUntil;
      made.push({
        field: "validUntil",
        from: current.validUntil,
        to: changes.validUntil,
      });
    }

    if (!made.length) return made;
    await tx
      .update(ic)
      .set({ ...set, updatedAt: new Date() })
      .where(eq(ic.id, id));
    return made;
  }

  /**
   * Puts a new token and dates on a live client, clears its last use and
   * stamps the change. Conditional, so a revoked or missing client is not
   * touched: answers whether a live client matched.
   */
  async function rotate(
    id: string,
    next: IntegrationClientRotation,
    tx?: Transaction
  ): Promise<boolean> {
    const database = tx || dbInstance;
    const rotated = await database
      .update(ic)
      .set({ ...next, lastUsedAt: null, updatedAt: new Date() })
      .where(and(eq(ic.id, id), isNull(ic.revokedAt)))
      .returning({ id: ic.id });
    return rotated.length > 0;
  }

  /**
   * Revokes a live client, stamping who and when. Conditional, so two admins
   * revoking at once cannot both match: answers whether this one did.
   */
  async function revoke(
    id: string,
    revokedBy: string,
    tx?: Transaction
  ): Promise<boolean> {
    const database = tx || dbInstance;
    const revoked = await database
      .update(ic)
      .set({ revokedAt: new Date(), revokedBy, updatedAt: new Date() })
      .where(and(eq(ic.id, id), isNull(ic.revokedAt)))
      .returning({ id: ic.id });
    return revoked.length > 0;
  }

  /**
   * Stamps the client's last use at `now`, at most once a minute, so a busy
   * client does not write on every request. Never moves `updated_at`: that is
   * the admin's last change. Answers whether it stamped.
   */
  async function touchLastUsed(
    id: string,
    now: Date = new Date(),
    tx?: Transaction
  ): Promise<boolean> {
    const database = tx || dbInstance;
    const touched = await database
      .update(ic)
      .set({ lastUsedAt: now })
      .where(
        and(
          eq(ic.id, id),
          or(
            isNull(ic.lastUsedAt),
            lt(ic.lastUsedAt, new Date(now.getTime() - TOUCH_EVERY_MS))
          )
        )
      )
      .returning({ id: ic.id });
    return touched.length > 0;
  }

  return {
    create,
    findAll,
    findById,
    findLiveByName,
    findLiveByTokenHash,
    getDetail,
    lockById,
    revoke,
    rotate,
    touchLastUsed,
    update,
  };
};
