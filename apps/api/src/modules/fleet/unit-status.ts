/**
 * Unit operational status — the derived reading, the change, and the trail.
 *
 * The status itself is not a column: `breakdown` and `standby` are two flags
 * on `units`, and the reading ranks them worst-first (`breakdown` >
 * `standby` > `ready`). A transition therefore rewrites *both* flags every
 * time, so no combination of past changes can leave a unit both broken and
 * standing by. What the flags cannot hold — since when, and why — is
 * `unit_status_history`, appended inside the same transaction.
 *
 * A unit's location is its own work area (a formation's members carry their
 * leader's). A unit nobody placed has none: an honest null, not a blank to
 * fill.
 */

import {
  and,
  asc,
  count,
  desc,
  eq,
  ilike,
  inArray,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import { Elysia, t } from "elysia";
import {
  DEFAULT_PAGE_SIZE,
  MAX_PAGE,
  parseFilters,
  UNIT_STATUS_FILTER_SPEC,
  UNIT_STATUS_RANK,
  UNIT_STATUSES,
  type UnitStatus,
  type UnitStatusFilterField,
} from "@universe/contracts";

import { requireAuth } from "../../plugins/auth";
import { statusOf } from "./service";
import { db, schema } from "../../db/index";
import { choiceClause, oneOf } from "../../libs/filter-where";
import { literalPattern } from "../../libs/like";
import {
  ErrorSchema,
  UnitStatusHistorySchema,
  UnitStatusPageSchema,
  UnitStatusRowSchema,
  UnitStatusSchema,
} from "../../libs/schemas";

/** The write — both flags, every time, so transitions cannot compound. */
const FLAGS: Record<UnitStatus, { standby: boolean; breakdown: boolean }> = {
  ready: { standby: false, breakdown: false },
  standby: { standby: true, breakdown: false },
  breakdown: { standby: false, breakdown: true },
};

const notFound = { code: "unit_not_found", message: "Unit tidak ditemukan" };

/** A unit as the status screens read it, whichever units a caller asks for. */
function unitRowsQuery() {
  return db
    .select({
      id: schema.units.id,
      code: schema.units.code,
      modelName: schema.unitModels.name,
      brandName: schema.unitBrands.name,
      className: schema.unitClasses.name,
      typeName: schema.unitTypes.name,
      unitKind: schema.unitTypes.kind,
      standby: schema.units.standby,
      breakdown: schema.units.breakdown,
      /* The unit's own, not its formation's: a dozer in no fleet works
         somewhere too, and since 2026-09-04 the column says so. */
      location: schema.units.workArea,
    })
    .from(schema.units)
    .innerJoin(
      schema.unitModels,
      eq(schema.unitModels.id, schema.units.modelId)
    )
    .innerJoin(
      schema.unitBrands,
      eq(schema.unitBrands.id, schema.units.brandId)
    )
    .innerJoin(
      schema.unitClasses,
      eq(schema.unitClasses.id, schema.units.classId)
    )
    .innerJoin(schema.unitTypes, eq(schema.unitTypes.id, schema.units.typeId));
}

/** Latest change stamp per unit — one query however many units. */
async function latestChanges(unitIds: string[]): Promise<Map<string, Date>> {
  if (!unitIds.length) return new Map();
  const rows = await db
    .select({
      unitId: schema.unitStatusHistory.unitId,
      at: sql<Date>`max(${schema.unitStatusHistory.createdAt})`,
    })
    .from(schema.unitStatusHistory)
    .where(inArray(schema.unitStatusHistory.unitId, unitIds))
    .groupBy(schema.unitStatusHistory.unitId);
  return new Map(rows.map((r) => [r.unitId, new Date(r.at)]));
}

/** The rows in the shape both lists answer, each with its latest change. */
async function toStatusRows(
  rows: Awaited<ReturnType<typeof unitRowsQuery>>
): Promise<(typeof UnitStatusRowSchema.static)[]> {
  const changed = await latestChanges(rows.map((r) => r.id));
  return rows.map((r) => ({
    id: r.id,
    code: r.code,
    modelName: r.modelName,
    brandName: r.brandName,
    className: r.className,
    typeName: r.typeName,
    unitKind: r.unitKind,
    status: statusOf(r),
    location: r.location,
    updatedAt: changed.get(r.id)?.toISOString() ?? null,
  }));
}

/** `statusOf` as SQL: each status's condition on a unit's two flags. */
const { breakdown, standby } = schema.units;
const READS_AS: Record<UnitStatus, SQL> = {
  breakdown: sql`${breakdown}`,
  standby: sql`(${standby} and not ${breakdown})`,
  ready: sql`(not ${standby} and not ${breakdown})`,
};

/** The web list's default order: `UNIT_STATUS_RANK` over the same reading. */
const statusRank = sql`case ${sql.join(
  UNIT_STATUSES.map(
    (s) => sql`when ${READS_AS[s]} then ${sql.raw(String(UNIT_STATUS_RANK[s]))}`
  ),
  sql` `
)} end`;

/** How many of the matched units read as `status`. */
const countOf = (status: UnitStatus) =>
  sql<number>`count(*) filter (where ${READS_AS[status]})`.mapWith(Number);

/**
 * What the web's list shows: the active units the search and the filters
 * match. The page, its total and its counts read this one clause.
 */
function listWhere(query: { q?: string; status?: string }) {
  const filters = parseFilters(
    UNIT_STATUS_FILTER_SPEC,
    (name) => query[name as UnitStatusFilterField]
  );
  const needle = query.q?.trim();
  const pattern = needle ? literalPattern(needle) : "";
  return and(
    eq(schema.units.active, true),
    choiceClause(
      filters.status,
      oneOf(UNIT_STATUSES),
      (v) => READS_AS[v as UnitStatus]
    ),
    needle
      ? or(
          ilike(schema.units.code, pattern),
          // As the row shows it, so "model · brand" is found whole.
          ilike(
            sql`${schema.unitModels.name} || ' · ' || ${schema.unitBrands.name}`,
            pattern
          ),
          ilike(schema.units.workArea, pattern)
        )
      : undefined
  );
}

export const unitStatusRoutes = new Elysia({
  prefix: "/unit-status",
  tags: ["unit-status"],
})
  .use(requireAuth)

  /* The phone's read: every active unit, unpaged. The web reads `/list`
     (ADR-0012, amendment of 2026-12-15). */
  .get(
    "/",
    async () =>
      toStatusRows(
        await unitRowsQuery()
          .where(eq(schema.units.active, true))
          .orderBy(asc(schema.units.code))
      ),
    {
      auth: { menu: "unit-status", mode: "view" },
      response: {
        200: t.Array(UnitStatusRowSchema),
        401: ErrorSchema,
        403: ErrorSchema,
      },
      detail: { summary: "List active units with their operational status" },
    }
  )

  .get(
    "/list",
    async ({ query }) => {
      const page = Math.min(query.page ?? 1, MAX_PAGE);
      const pageSize = query.pageSize ?? DEFAULT_PAGE_SIZE;
      const where = listWhere(query);
      const readAt = new Date().toISOString();

      const [rows, [totals]] = await Promise.all([
        unitRowsQuery()
          .where(where)
          // Worst first, then the code; `id` keeps equal rows in one order.
          .orderBy(statusRank, asc(schema.units.code), asc(schema.units.id))
          .limit(pageSize)
          .offset((page - 1) * pageSize),
        /* The same joins as the page: the search reads model and brand. */
        db
          .select({
            total: count(),
            ready: countOf("ready"),
            breakdown: countOf("breakdown"),
            standby: countOf("standby"),
          })
          .from(schema.units)
          .innerJoin(
            schema.unitModels,
            eq(schema.unitModels.id, schema.units.modelId)
          )
          .innerJoin(
            schema.unitBrands,
            eq(schema.unitBrands.id, schema.units.brandId)
          )
          .where(where),
      ]);
      return {
        rows: await toStatusRows(rows),
        total: totals?.total ?? 0,
        page,
        pageSize,
        ready: totals?.ready ?? 0,
        breakdown: totals?.breakdown ?? 0,
        standby: totals?.standby ?? 0,
        readAt,
      };
    },
    {
      auth: { menu: "unit-status", mode: "view" },
      query: t.Object({
        q: t.Optional(t.String()),
        // `operator.value` filters (ADR-0013): see `UNIT_STATUS_FILTER_SPEC`.
        status: t.Optional(t.String()),
        page: t.Optional(t.Integer({ minimum: 1 })),
        pageSize: t.Optional(t.Integer({ minimum: 1, maximum: 100 })),
      }),
      response: {
        200: UnitStatusPageSchema,
        401: ErrorSchema,
        403: ErrorSchema,
      },
      detail: { summary: "A page of the active units with their status" },
    }
  )

  /* The history drawer's header: the unit a link names, on whichever page of
     the list it sits. */
  .get(
    "/:code",
    async ({ params, status }) => {
      const [row] = await toStatusRows(
        await unitRowsQuery().where(
          and(eq(schema.units.code, params.code), eq(schema.units.active, true))
        )
      );
      return row ?? status(404, notFound);
    },
    {
      auth: { menu: "unit-status", mode: "view" },
      params: t.Object({ code: t.String({ minLength: 1 }) }),
      response: {
        200: UnitStatusRowSchema,
        401: ErrorSchema,
        403: ErrorSchema,
        404: ErrorSchema,
      },
      detail: { summary: "One active unit with its operational status" },
    }
  )

  .get(
    "/:code/history",
    async ({ params, status }) => {
      const [unit] = await db
        .select({ id: schema.units.id })
        .from(schema.units)
        .where(eq(schema.units.code, params.code))
        .limit(1);
      if (!unit) return status(404, notFound);

      const rows = await db
        .select()
        .from(schema.unitStatusHistory)
        .where(eq(schema.unitStatusHistory.unitId, unit.id))
        .orderBy(desc(schema.unitStatusHistory.createdAt));
      return rows.map((r) => ({
        id: r.id,
        status: r.status,
        reason: r.reason,
        createdAt: r.createdAt.toISOString(),
      }));
    },
    {
      auth: { menu: "unit-status", mode: "view" },
      params: t.Object({ code: t.String({ minLength: 1 }) }),
      response: {
        200: t.Array(UnitStatusHistorySchema),
        401: ErrorSchema,
        403: ErrorSchema,
        404: ErrorSchema,
      },
      detail: { summary: "A unit's status changes, newest first" },
    }
  )

  .post(
    "/:code",
    async ({ params, body, status }) => {
      const reason = body.reason.trim();
      if (!reason)
        return status(422, {
          code: "validation_failed",
          message: "Alasan perubahan status wajib diisi",
        });

      const [unit] = await db
        .select({ id: schema.units.id })
        .from(schema.units)
        .where(eq(schema.units.code, params.code))
        .limit(1);
      if (!unit) return status(404, notFound);

      // The flags and the trail move together or not at all: a history row
      // claiming a change the flags never took would answer "since when"
      // with a lie.
      await db.transaction(async (tx) => {
        await tx
          .update(schema.units)
          .set(FLAGS[body.status])
          .where(eq(schema.units.id, unit.id));
        await tx.insert(schema.unitStatusHistory).values({
          unitId: unit.id,
          status: body.status,
          reason,
        });
      });

      return { status: body.status };
    },
    {
      auth: { menu: "unit-status", mode: "manage" },
      params: t.Object({ code: t.String({ minLength: 1 }) }),
      body: t.Object({
        status: UnitStatusSchema,
        reason: t.String({ minLength: 1 }),
      }),
      response: {
        200: t.Object({ status: UnitStatusSchema }),
        401: ErrorSchema,
        403: ErrorSchema,
        404: ErrorSchema,
        422: ErrorSchema,
      },
      detail: { summary: "Change a unit's status, with the reason on record" },
    }
  );
