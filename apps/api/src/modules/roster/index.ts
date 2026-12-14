/**
 * Roster documents and the days they carry.
 *
 * The roster is the first input of the allocation engine, and this file is the
 * read side of it: which uploads exist, what one of them says, and — the
 * question the whole product turns on — who is scheduled for a shift on a given
 * date. Writing a roster is the importer's job (`roster-import.ts`); changing
 * one day of it is the revision's (`roster-revision.ts`).
 *
 * Two shapes here are unlike the rest of the API and both follow from size
 * (design D8). A month for one department is roughly 2,000 rows and a year is
 * 750,000, so:
 *
 * - the grid is **paginated by the API**, by employee, never by cell; and
 * - the aggregates on the document list are counted for the documents on the
 *   page rather than by grouping the whole day table.
 */

import {
  and,
  asc,
  countDistinct,
  desc,
  eq,
  exists,
  gte,
  ilike,
  inArray,
  isNull,
  notExists,
  lte,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { Elysia, t } from "elysia";
import {
  DEFAULT_PAGE_SIZE,
  isRosterCode,
  isRosterDetailCorrected,
  isRosterDocumentStatus,
  parseFilters,
  ROSTER_CODE_KIND,
  ROSTER_FILTER_SPEC,
  type Filter,
  ROSTER_DETAIL_FILTER_SPEC,
  type Filters,
  type RosterCode,
  type RosterFilterField,
  type SessionPrincipal,
} from "@universe/contracts";
import { literalPattern } from "../../libs/like";

import { requireAuth } from "../../plugins/auth";
import { scopeWhere } from "../auth/service";
import { db, schema } from "../../db/index";
import { choiceWhere, flagWhere } from "../../libs/filter-where";
import { isUuid } from "../../libs/uuid";
import { monthDays, monthToFirstDay } from "./month";
import { rosterWorkbook } from "./export";
import { syncRoster } from "./sync";
import { reconcileInductionHolds } from "../allocation/service";
import { localDate } from "../muster/service";

/** Same wording as the readiness sync routes: one failure, one sentence. */
const sourceUnreachable = {
  code: "source_unreachable",
  message: "Sumber data eksternal tidak dapat dihubungi",
};
import {
  ErrorSchema,
  OptionalRosterCodeSchema,
  RosterDocumentPageSchema,
  RosterDocumentSchema,
  RosterPeriodSchema,
  RosterGridRowSchema,
  RosterGridSchema,
  RosterInForceSchema,
  RosterSyncResultSchema,
} from "../../libs/schemas";
import { XLSX_TYPE } from "../../libs/mime";

/** A choice filter with its values mapped; those `map` refuses become empty. */
function mapChoice(
  filter: Filter | undefined,
  map: (value: string) => string | null
): Filter | undefined {
  if (filter?.type !== "choice") return filter;
  return { ...filter, values: filter.values.map((v) => map(v) ?? "") };
}

const doc = schema.rosterDocuments;
const day = schema.rosterDays;
const emp = schema.employees;
const dpt = schema.departments;
const pos = schema.positions;
const usr = schema.users;

/* ------------------------------------------------------------------- scope */

/**
 * Which documents a caller may see.
 *
 * `dept` resolves through `department_id` like every other scoped collection.
 * `self` has no column on this table — a document belongs to a department, not
 * to a person — so rather than letting `scopeWhere` fail closed and leave an
 * operator staring at an empty Roster Data screen, a document is in scope for a
 * `self` caller when it carries a day **for them**. That is the same lifting
 * the revision spec asks for on submissions: the parent is reachable when a
 * child of it is.
 *
 * The row-level restriction is not weakened by this — `/:id/days` scopes the
 * rows themselves, so a `self` caller reaching a document still sees only its
 * own line of it.
 */
async function documentScope(principal: SessionPrincipal): Promise<SQL> {
  if (principal.kind === "user" && principal.scope === "self") {
    if (!principal.nik) return sql`false`;
    return exists(
      db
        .select({ one: sql`1` })
        .from(day)
        .innerJoin(emp, eq(emp.id, day.employeeId))
        .where(and(eq(day.documentId, doc.id), eq(emp.nik, principal.nik)))
    );
  }
  return scopeWhere(principal, { dept: doc.departmentId });
}

/* ------------------------------------------------------------- document read */

const documentColumns = {
  id: doc.id,
  departmentId: doc.departmentId,
  departmentName: dpt.name,
  month: doc.month,
  fileName: doc.fileName,
  uploadedById: doc.uploadedBy,
  uploadedByName: usr.name,
  status: doc.status,
  source: doc.source,
  createdAt: doc.createdAt,
};

/**
 * `leftJoin` to the uploader, not `innerJoin`.
 *
 * A mirrored document has no uploader, and an inner join would not render it
 * without a name — it would drop the row entirely, so the whole ingested
 * roster would be missing from a list that reports no error.
 */
function documentQuery() {
  return db
    .select(documentColumns)
    .from(doc)
    .innerJoin(dpt, eq(dpt.id, doc.departmentId))
    .leftJoin(usr, eq(usr.id, doc.uploadedBy));
}

type DocumentJoinRow = Awaited<ReturnType<typeof documentQuery>>[number];

/**
 * How many people and how many rows each of these documents holds.
 *
 * Restricted to the ids on the page rather than grouping `roster_days` whole:
 * the unique index on `(document_id, employee_id, date)` serves this directly,
 * and a group-by over the year would read 750,000 rows to decorate twelve.
 */
async function countsFor(
  ids: string[]
): Promise<Map<string, { employeeCount: number; dayCount: number }>> {
  const counts = new Map<string, { employeeCount: number; dayCount: number }>();
  if (!ids.length) return counts;
  const rows = await db
    .select({
      documentId: day.documentId,
      employeeCount: countDistinct(day.employeeId),
      dayCount: sql<number>`count(*)::int`,
    })
    .from(day)
    .where(inArray(day.documentId, ids))
    .groupBy(day.documentId);
  for (const row of rows)
    counts.set(row.documentId, {
      employeeCount: Number(row.employeeCount),
      dayCount: Number(row.dayCount),
    });
  return counts;
}

async function toDocuments(rows: DocumentJoinRow[]) {
  const counts = await countsFor(rows.map((r) => r.id));
  return rows.map((row) => ({
    ...row,
    createdAt: row.createdAt.toISOString(),
    employeeCount: counts.get(row.id)?.employeeCount ?? 0,
    dayCount: counts.get(row.id)?.dayCount ?? 0,
  }));
}

const documentNotFound = {
  code: "roster_document_not_found",
  message: "Dokumen roster tidak ditemukan",
};

/* ------------------------------------------------------------------- grid */

const MAX_PAGE_SIZE = 100;

/**
 * The grid's filters, read from its query through the declaration the browser
 * shares (`ROSTER_DETAIL_FILTER_SPEC`, ADR-0013). A malformed parameter reads
 * as absent. The one place a new grid filter is parsed.
 */
const gridFilters = (query: Record<string, unknown>): Filters =>
  parseFilters(ROSTER_DETAIL_FILTER_SPEC, (name) => {
    const value = query[name];
    return typeof value === "string" ? value : undefined;
  });

/**
 * The span Tanggal asks for, clamped to the document's month (`month` is its
 * days in order). `null` is no Tanggal: the whole month. A day or a bound
 * outside the month is pulled back to its edge, so a span that lies wholly
 * outside clamps to nothing (`lo` past `hi`) and the grid is empty, not an
 * error. The grammar orders a `between`, so the bounds arrive ordered.
 */
function gridSpan(month: string[], filters: Filters) {
  const first = month[0]!;
  const last = month[month.length - 1]!;
  const date = filters.date;
  if (date?.type !== "date") return null;
  const [from, to] =
    date.operator === "on"
      ? [date.value, date.value]
      : date.operator === "between"
        ? (date.value.split(",") as [string, string])
        : [undefined, undefined];
  if (!from || !to) return null;
  return { lo: from > first ? from : first, hi: to < last ? to : last };
}

type Span = { lo: string; hi: string } | null;

/**
 * Kode roster: the people rostered (`in`) or never rostered (`notin`) one of
 * the codes inside the span (the document's month without one). Its own alias
 * of the day table, so the subquery does not read the outer rows. A value that
 * is no roster code is dropped, and a filter left with none is ignored.
 */
function codeWhere(
  documentId: string,
  span: Span,
  filter: Filters[string] | undefined
): SQL | undefined {
  if (filter?.type !== "choice") return undefined;
  if (filter.operator !== "in" && filter.operator !== "notin") return undefined;
  const codes = filter.values.filter(isRosterCode);
  if (!codes.length) return undefined;
  const rd = alias(day, "rd");
  const rostered = db
    .select({ one: sql`1` })
    .from(rd)
    .where(
      and(
        eq(rd.documentId, documentId),
        eq(rd.employeeId, emp.id),
        inArray(rd.code, codes),
        span ? and(gte(rd.date, span.lo), lte(rd.date, span.hi)) : undefined
      )
    );
  return filter.operator === "in" ? exists(rostered) : notExists(rostered);
}

/**
 * Dikoreksi: a live roster correction of the person inside `window`. Only on
 * the document in force, where corrections are written; an archived document
 * ignores it.
 */
function correctedWhere(
  window: { lo: string; hi: string },
  filter: Filters[string] | undefined
): SQL | undefined {
  const rc = schema.rosterCorrections;
  return flagWhere(
    exists(
      db
        .select({ one: sql`1` })
        .from(rc)
        .where(
          and(
            eq(rc.employeeId, emp.id),
            isNull(rc.revokedAt),
            gte(rc.date, window.lo),
            lte(rc.date, window.hi)
          )
        )
    ),
    filter,
    isRosterDetailCorrected,
    (value) => value === "yes"
  );
}

export const rosterRoutes = new Elysia({
  prefix: "/roster",
  tags: ["roster"],
})
  .use(requireAuth)

  .get(
    "/",
    async ({ query, principal }) => {
      const filters = parseFilters(
        ROSTER_FILTER_SPEC,
        (name) => query[name as RosterFilterField]
      );
      const where = and(
        await documentScope(principal),
        choiceWhere(doc.departmentId, filters.department, isUuid),
        // A period reads as the first day of its month, which is how the
        // column is stored; a value that is not a month is dropped.
        choiceWhere(
          doc.month,
          mapChoice(filters.period, monthToFirstDay),
          (v) => v !== ""
        ),
        choiceWhere(doc.status, filters.status, isRosterDocumentStatus)
      );
      const page = query.page ?? 1;
      const pageSize = query.pageSize ?? DEFAULT_PAGE_SIZE;

      const [rows, [count]] = await Promise.all([
        documentQuery()
          .where(where)
          .orderBy(desc(doc.month), asc(dpt.name), asc(doc.id))
          .limit(pageSize)
          .offset((page - 1) * pageSize),
        db
          .select({ total: sql<number>`count(*)::int` })
          .from(doc)
          .where(where),
      ]);
      return {
        rows: await toDocuments(rows),
        total: Number(count?.total ?? 0),
        page,
        pageSize,
      };
    },
    {
      auth: { menu: "roster-data", mode: "view" },
      query: t.Object({
        department: t.Optional(t.String()),
        period: t.Optional(t.String()),
        status: t.Optional(t.String()),
        page: t.Optional(t.Integer({ minimum: 1 })),
        pageSize: t.Optional(t.Integer({ minimum: 1, maximum: 100 })),
      }),
      response: {
        200: RosterDocumentPageSchema,
        401: ErrorSchema,
        403: ErrorSchema,
      },
      detail: {
        summary: "A page of roster documents, newest month first",
        description:
          "Paged (ADR-0012): no unbounded mode. A page past the end answers no rows and the true total. Filters are `operator.value` (ADR-0013); Status defaults to `in.aktif` and `all` is both. Order: month newest first, department A-Z, id.",
      },
    }
  )

  /* Declared before /:id so "periods" is never parsed as a document id. */
  .get(
    "/periods",
    async ({ principal }) => {
      const rows = await db
        .selectDistinct({ month: doc.month })
        .from(doc)
        .where(await documentScope(principal))
        .orderBy(desc(doc.month));
      return rows.map((r) => ({ month: r.month.slice(0, 7) }));
    },
    {
      auth: { menu: "roster-data", mode: "view" },
      response: {
        200: t.Array(RosterPeriodSchema),
        401: ErrorSchema,
        403: ErrorSchema,
      },
      detail: {
        summary: "The months that have a roster document in scope",
        description:
          "Any status, archived included, newest first. Roster Data's Periode choices.",
      },
    }
  )

  /* Declared before /:id so "in-force" is never parsed as a document id. */
  .get(
    "/in-force",
    async ({ query, principal }) => {
      const filters = [
        eq(day.date, query.date),
        // The roster in force is the active document's, and only its. Archived
        // documents keep their rows precisely so that this predicate can be the
        // only thing separating history from truth (design D5).
        eq(doc.status, "aktif"),
        await scopeWhere(principal, { dept: emp.departmentId, self: emp.nik }),
        query.code ? eq(day.code, query.code) : undefined,
        query.departmentId
          ? eq(doc.departmentId, query.departmentId)
          : undefined,
      ].filter((f) => f !== undefined);

      const rows = await db
        .select({
          employeeId: emp.id,
          nik: emp.nik,
          name: emp.name,
          departmentId: emp.departmentId,
          code: day.code,
        })
        .from(day)
        .innerJoin(doc, eq(doc.id, day.documentId))
        .innerJoin(emp, eq(emp.id, day.employeeId))
        .where(and(...filters))
        .orderBy(asc(emp.name));

      // Resolved here rather than stored (design D2): the map in contracts is
      // the only definition of a kind, so a stored row cannot disagree with it.
      return rows.map((row) => ({
        ...row,
        kind: ROSTER_CODE_KIND[row.code as RosterCode],
      }));
    },
    {
      auth: { menu: "roster-data", mode: "view" },
      query: t.Object({
        /** ISO `YYYY-MM-DD`. */
        date: t.String({ format: "date" }),
        code: OptionalRosterCodeSchema,
        departmentId: t.Optional(t.String()),
      }),
      response: {
        200: t.Array(RosterInForceSchema),
        401: ErrorSchema,
        403: ErrorSchema,
      },
      detail: {
        summary: "The roster in force for a date — active documents only",
      },
    }
  )

  /**
   * The document as a spreadsheet.
   *
   * Declared before `/:id` for the same reason `employees.ts` declares its
   * export before `/:nik`: a path segment that could be read as an identifier
   * has to be claimed first.
   */
  .get(
    "/:id/export",
    async ({ params, principal, set, status }) => {
      const [document] = await db
        .select({ id: doc.id, month: doc.month, fileName: doc.fileName })
        .from(doc)
        .where(and(eq(doc.id, params.id), await documentScope(principal)))
        .limit(1);
      if (!document) return status(404, documentNotFound);

      const days = monthDays(document.month);
      // Departemen and posisi come along because the sheet is read by people:
      // they are how a supervisor finds their own crew in it.
      const cells = await db
        .select({
          employeeId: day.employeeId,
          nik: emp.nik,
          name: emp.name,
          department: dpt.name,
          position: pos.name,
          date: day.date,
          code: day.code,
        })
        .from(day)
        .innerJoin(emp, eq(emp.id, day.employeeId))
        .innerJoin(dpt, eq(dpt.id, emp.departmentId))
        .innerJoin(pos, eq(pos.id, emp.positionId))
        .where(
          and(
            eq(day.documentId, document.id),
            await scopeWhere(principal, {
              dept: emp.departmentId,
              self: emp.nik,
            })
          )
        )
        .orderBy(asc(pos.name), asc(emp.name));

      const byEmployee = new Map<
        string,
        {
          nik: string;
          name: string;
          department: string;
          position: string;
          codes: Map<string, RosterCode>;
        }
      >();
      for (const cell of cells) {
        let row = byEmployee.get(cell.employeeId);
        if (!row)
          byEmployee.set(
            cell.employeeId,
            (row = {
              nik: cell.nik,
              name: cell.name,
              department: cell.department,
              position: cell.position,
              codes: new Map(),
            })
          );
        row.codes.set(cell.date, cell.code as RosterCode);
      }

      set.headers["content-type"] = XLSX_TYPE;
      set.headers["content-disposition"] =
        `attachment; filename="roster_${document.month.slice(0, 7)}.xlsx"`;
      return new Response(
        new Uint8Array(
          await rosterWorkbook(
            document.month,
            [...byEmployee.values()].map((row) => ({
              nik: row.nik,
              name: row.name,
              department: row.department,
              position: row.position,
              codes: days.map((d) => row.codes.get(d) ?? null),
            }))
          )
        )
      );
    },
    {
      auth: { menu: "roster-data", mode: "view" },
      params: t.Object({ id: t.String({ format: "uuid" }) }),
      // Described by hand: the body is a binary workbook, and a TypeBox
      // `response` schema would try to validate it as an object.
      detail: {
        summary: "Download a roster document as a spreadsheet",
        responses: {
          200: {
            description:
              "An .xlsx whose columns are exactly what the roster import accepts",
            content: {
              [XLSX_TYPE]: { schema: { type: "string", format: "binary" } },
            },
          },
          401: { description: "No session" },
          403: { description: "Lacks view on roster-data" },
          404: { description: "No such document, or out of scope" },
        },
      },
    }
  )

  .get(
    "/:id",
    async ({ params, principal, status }) => {
      const [row] = await documentQuery()
        .where(and(eq(doc.id, params.id), await documentScope(principal)))
        .limit(1);
      if (!row) return status(404, documentNotFound);
      const [document] = await toDocuments([row]);
      return document!;
    },
    {
      auth: { menu: "roster-data", mode: "view" },
      params: t.Object({ id: t.String({ format: "uuid" }) }),
      response: {
        200: RosterDocumentSchema,
        401: ErrorSchema,
        403: ErrorSchema,
        404: ErrorSchema,
      },
      detail: { summary: "One roster document" },
    }
  )

  /**
   * A page of a document's grid (design D8, ADR-0012).
   *
   * Two queries and a fold rather than one: the page is decided by *employee*,
   * so the people come first and their cells second. Fetching cells first and
   * slicing them would cut a person's month in half at the page boundary. The
   * people page and the total are the database's (`LIMIT`/`OFFSET` and a
   * count), never a slice of everyone.
   *
   * `date` (Tanggal: one day, or a span) narrows the grid to part of the month.
   * It stays the same grid, not a second shape: the columns are still `days`
   * and the codes are still positional, so a week renders through the code that
   * renders a month. A day or a bound outside the document's month is clamped
   * to it: a document holds one month, so outside can only mean the edge.
   *
   * Narrowing also changes what a *row* is: only the people rostered inside
   * the span appear, which is the question being asked when someone picks one.
   * The order is name, then NIK.
   */
  .get(
    "/:id/days",
    async ({ params, query, principal, status }) => {
      const [document] = await db
        .select({ id: doc.id, month: doc.month, status: doc.status })
        .from(doc)
        .where(and(eq(doc.id, params.id), await documentScope(principal)))
        .limit(1);
      if (!document) return status(404, documentNotFound);

      const month = monthDays(document.month);
      const filters = gridFilters(query);
      const span = gridSpan(month, filters);
      const days = span
        ? month.filter((d) => d >= span.lo && d <= span.hi)
        : month;
      const inSpan = span
        ? and(gte(day.date, span.lo), lte(day.date, span.hi))
        : undefined;
      const page = query.page ?? 1;
      const pageSize = query.pageSize ?? DEFAULT_PAGE_SIZE;
      const needle = query.q?.trim();

      const rowFilters = [
        eq(day.documentId, document.id),
        inSpan,
        // Scoped on the rows themselves, so a `self` caller who reached the
        // document sees its own line of it and nothing else.
        await scopeWhere(principal, { dept: emp.departmentId, self: emp.nik }),
        needle
          ? or(
              ilike(emp.nik, literalPattern(needle)),
              ilike(emp.name, literalPattern(needle))
            )
          : undefined,
        choiceWhere(emp.positionId, filters.position, isUuid),
        codeWhere(document.id, span, filters.code),
        document.status === "aktif"
          ? correctedWhere(
              span ?? { lo: month[0]!, hi: month[month.length - 1]! },
              filters.corrected
            )
          : undefined,
      ].filter((f) => f !== undefined);

      // The people on this page, and how many there are in total. `groupBy`
      // rather than `distinct` so the ordering columns are unambiguous.
      const [pageRows, [totals]] = await Promise.all([
        db
          .select({ id: emp.id, nik: emp.nik, name: emp.name })
          .from(day)
          .innerJoin(emp, eq(emp.id, day.employeeId))
          .where(and(...rowFilters))
          .groupBy(emp.id, emp.nik, emp.name)
          .orderBy(asc(emp.name), asc(emp.nik), asc(emp.id))
          .limit(pageSize)
          .offset((page - 1) * pageSize),
        db
          .select({ total: countDistinct(day.employeeId) })
          .from(day)
          .innerJoin(emp, eq(emp.id, day.employeeId))
          .where(and(...rowFilters)),
      ]);
      const total = totals?.total ?? 0;

      /*
       * The tally, over the same rows the table is drawn from.
       *
       * Its own query rather than folded out of the cells above: those are one
       * page of people, and this has to count the whole set — the point of the
       * number is that it does not move when you turn the page.
       */
      const tally = await db
        .select({ code: day.code, count: sql<number>`count(*)::int` })
        .from(day)
        .innerJoin(emp, eq(emp.id, day.employeeId))
        .where(and(...rowFilters))
        .groupBy(day.code)
        .orderBy(desc(sql`count(*)`), asc(day.code));
      const summary = tally.map((row) => ({
        code: row.code as RosterCode,
        count: row.count,
      }));

      if (!pageRows.length)
        return { days, rows: [], total, page, pageSize, summary };

      const cells = await db
        .select({
          employeeId: day.employeeId,
          date: day.date,
          code: day.code,
        })
        .from(day)
        .where(
          and(
            eq(day.documentId, document.id),
            inSpan,
            inArray(
              day.employeeId,
              pageRows.map((p) => p.id)
            )
          )
        );

      const byEmployee = new Map<string, Map<string, RosterCode>>();
      for (const cell of cells) {
        let row = byEmployee.get(cell.employeeId);
        if (!row) byEmployee.set(cell.employeeId, (row = new Map()));
        row.set(cell.date, cell.code as RosterCode);
      }

      /* The days on this page an admin set by hand. Only on the document in
         force: that is the one a correction is written into, and an archived
         grid is a record of what it held. */
      const corrected = new Map<string, RosterGridCorrection[]>();
      if (document.status === "aktif" && days.length) {
        const rows = await db
          .select({
            employeeId: schema.rosterCorrections.employeeId,
            date: schema.rosterCorrections.date,
            fromCode: schema.rosterCorrections.fromCode,
            toCode: schema.rosterCorrections.toCode,
            reason: schema.rosterCorrections.reason,
            createdByName: schema.users.name,
            createdAt: schema.rosterCorrections.createdAt,
          })
          .from(schema.rosterCorrections)
          .innerJoin(
            schema.users,
            eq(schema.users.id, schema.rosterCorrections.createdBy)
          )
          .where(
            and(
              isNull(schema.rosterCorrections.revokedAt),
              inArray(
                schema.rosterCorrections.employeeId,
                pageRows.map((p) => p.id)
              ),
              gte(schema.rosterCorrections.date, days[0]!),
              lte(schema.rosterCorrections.date, days[days.length - 1]!)
            )
          );
        for (const row of rows) {
          const list = corrected.get(row.employeeId) ?? [];
          list.push({
            date: row.date,
            fromCode: row.fromCode,
            toCode: row.toCode,
            reason: row.reason,
            createdByName: row.createdByName,
            createdAt: row.createdAt.toISOString(),
          });
          corrected.set(row.employeeId, list);
        }
      }

      return {
        days,
        rows: pageRows.map((person) => {
          const codes = byEmployee.get(person.id);
          return {
            employeeId: person.id,
            nik: person.nik,
            name: person.name,
            // Positional, aligned to `days` — see `RosterGridRowSchema`.
            codes: days.map((d) => codes?.get(d) ?? null),
            corrections: corrected.get(person.id) ?? [],
          };
        }),
        total,
        page,
        pageSize,
        summary,
      };
    },
    {
      auth: { menu: "roster-data", mode: "view" },
      params: t.Object({ id: t.String({ format: "uuid" }) }),
      query: t.Object({
        q: t.Optional(t.String()),
        /** Tanggal, `on.<day>` or `between.<day>,<day>` (ADR-0013). Omit for the month. */
        date: t.Optional(t.String()),
        /** Jabatan, Kode roster and Dikoreksi: `operator.value` (ADR-0013). */
        position: t.Optional(t.String()),
        code: t.Optional(t.String()),
        corrected: t.Optional(t.String()),
        page: t.Optional(t.Integer({ minimum: 1 })),
        pageSize: t.Optional(t.Integer({ minimum: 1, maximum: MAX_PAGE_SIZE })),
      }),
      response: {
        200: RosterGridSchema,
        401: ErrorSchema,
        403: ErrorSchema,
        404: ErrorSchema,
      },
      detail: { summary: "A page of a roster document's grid" },
    }
  )

  /*
   * Pull the roster from unggul_att now.
   *
   * The scheduled `roster-ingest` stage is the normal write path; this is the
   * escape hatch beside it, exactly as the readiness screens have one. It runs
   * a single pass rather than a window: whoever pressed it wants "now", and can
   * press it again.
   *
   * `manage` on the menu, and it writes every department. The pull is
   * site-wide by construction — the source's department filter is accepted and
   * ignored — so this is a grant to press, not a grant to narrow.
   */
  .post(
    "/sync",
    async ({ status }) => {
      try {
        const result = await syncRoster();
        /* The scheduled pull re-checks who is back from leave, and so must
           this one: a roster pulled by hand is the same new roster. Not fatal
           — the pull succeeded, and the next stage retries the holds. */
        await reconcileInductionHolds(localDate(new Date())).catch((error) =>
          console.error(
            "[roster] induction holds after manual sync failed",
            error
          )
        );
        return { ...result, syncedAt: new Date().toISOString() };
      } catch (error) {
        console.error("[roster] manual sync failed", error);
        return status(502, sourceUnreachable);
      }
    },
    {
      auth: { menu: "roster-data", mode: "manage" },
      response: {
        200: RosterSyncResultSchema,
        401: ErrorSchema,
        403: ErrorSchema,
        502: ErrorSchema,
      },
      detail: { summary: "Mirror the roster from unggul_att now (one pass)" },
    }
  );

type RosterGridCorrection =
  (typeof RosterGridRowSchema.static)["corrections"][number];

/* Shared with the roster export so both resolve a document, its month, and
   its scope the same way. */
export { documentQuery, documentScope, toDocuments, documentNotFound };
export type { DocumentJoinRow };
