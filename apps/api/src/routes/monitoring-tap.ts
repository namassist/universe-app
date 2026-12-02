/**
 * Every tap, as the machines recorded it — duplicates and all.
 *
 * The Attendance screen shows one row a person a day: the arrival the board
 * acts on. That is the answer, and answering is what it is for. This screen
 * shows the *working*: somebody who tapped twice, somebody who tapped at two
 * machines, somebody whose tap landed a minute after the deadline.
 *
 * The question it exists to settle is one a supervisor used to have to take to
 * another team — "did he tap at all, and where" — and could not settle here at
 * all, because until the taps were kept we held only the reduction.
 *
 * Read-only. There is nothing on this screen to change; the taps are what the
 * machines said, and the reading derived from them is rebuilt rather than
 * edited. Three days of them, which is what we keep — the machines hold months
 * and remain the archive.
 */

import { and, desc, eq, gte, lt, sql, type SQL } from "drizzle-orm";
import type { PgSelect } from "drizzle-orm/pg-core";
import ExcelJS from "exceljs";
import { Elysia, t, type Static } from "elysia";

import { requireAuth } from "../auth/macro";
import { nikInScope } from "../auth/scope";
import { db, schema } from "../db";
import { localDate } from "../scheduler";
import { emptyFilter, inFilter, searchFilter } from "../list-filter";
import { anyOf, emptiness, pageOf, paging, search, Uuid } from "./list-filter";
import {
  ActiveListenOneSchema,
  DeviceStatusListSchema,
  ErrorSchema,
  LiveLogSchema,
  TapMonitorSchema,
} from "./schemas";
import {
  activeListens,
  listenableMachines,
  ListenRefused,
  startListening,
  stopListening,
} from "../live-listener";

/**
 * The taps of one site day: from its midnight up to, not including, the next.
 * A tap keeps fractions of a second, so `<= 23:59:59` would drop one in the
 * day's last second. Postgres reads `24:00:00` as the next midnight, as
 * `derive.ts` relies on.
 */
const onDay = (date: string) =>
  and(
    gte(schema.deviceTaps.at, `${date} 00:00:00`),
    lt(schema.deviceTaps.at, `${date} 24:00:00`)
  );

/**
 * The list's filters, shared by the list and its export so the two cannot
 * drift (`docs/table-filter-api.md` §2.6). The machine is asked for by the
 * address it answers on, which is what a tap records.
 */
const TapListQuery = t.Object({
  date: t.Optional(t.String()),
  ...search(),
  ...anyOf("departmentId", Uuid),
  ...emptiness("department"),
  direction: t.Optional(t.Union([t.Literal("in"), t.Literal("out")])),
  ...anyOf("ip", t.String({ format: "ipv4" })),
  /** The list's page; the export ignores it and writes every tap. */
  ...paging(),
});
type TapFilters = Static<typeof TapListQuery>;

/**
 * The taps the list and the export are about: the day, then the filters.
 *
 * Every filter is in the query rather than applied to a page of rows, so the
 * page, its total and the export are all of the same set.
 *
 * Scope first (owner, 2026-12-02): a caller scoped to one department sees
 * that department's taps, and asking for another department's id finds
 * nothing rather than widening the view.
 */
function tapsWhere(
  scope: SQL,
  date: string,
  query: TapFilters
): SQL | undefined {
  return and(
    scope,
    onDay(date),
    searchFilter(
      [
        schema.deviceTaps.nik,
        schema.employees.name,
        schema.fingerprintMachines.name,
      ],
      query.q,
      query.qNot
    ),
    /* The register's department, by left join: a NIK it does not know has
       none, and stays in "none of" and answers "empty". */
    inFilter(
      schema.employees.departmentId,
      query.departmentId,
      query.departmentIdNot,
      { nullable: true }
    ),
    emptyFilter(schema.employees.departmentId, query.departmentEmpty),
    query.direction
      ? eq(schema.deviceTaps.direction, query.direction)
      : undefined,
    inFilter(schema.deviceTaps.ip, query.ip, query.ipNot)
  );
}

/** The joins the filters read: a tap's person and its machine. */
const tapsJoined = <T extends PgSelect>(select: T) =>
  select
    .leftJoin(
      schema.fingerprintMachines,
      eq(schema.fingerprintMachines.ip, schema.deviceTaps.ip)
    )
    .leftJoin(schema.employees, eq(schema.employees.nik, schema.deviceTaps.nik))
    .leftJoin(
      schema.departments,
      eq(schema.departments.id, schema.employees.departmentId)
    );

/** How many taps the filters match, on every page. */
async function tapCount(
  scope: SQL,
  date: string,
  query: TapFilters
): Promise<number> {
  const [row] = await tapsJoined(
    db
      .select({ n: sql<number>`count(*)::int` })
      .from(schema.deviceTaps)
      .$dynamic()
  ).where(tapsWhere(scope, date, query));
  return row?.n ?? 0;
}

/**
 * Taps for a date, named and placed, newest first: one page of them, or all
 * of them for the export.
 *
 * Joined to the register and the machine list rather than stored with names:
 * a tap is a fact about a moment, and a person renamed or a machine moved
 * afterwards must not rewrite what the machine said.
 */
async function tapsOn(
  scope: SQL,
  date: string,
  query: TapFilters,
  page?: { pageSize: number; offset: number }
) {
  const ordered = tapsJoined(
    db
      .select({
        nik: schema.deviceTaps.nik,
        at: schema.deviceTaps.at,
        direction: schema.deviceTaps.direction,
        verified: schema.deviceTaps.verified,
        ip: schema.deviceTaps.ip,
        machine: schema.fingerprintMachines.name,
        name: schema.employees.name,
        department: schema.departments.name,
      })
      .from(schema.deviceTaps)
      .$dynamic()
  )
    .where(tapsWhere(scope, date, query))
    /* `id` last, so two taps of one instant cannot trade places between two
       page requests. */
    .orderBy(desc(schema.deviceTaps.at), desc(schema.deviceTaps.id));
  const rows = await (page
    ? ordered.limit(page.pageSize).offset(page.offset)
    : ordered);

  return rows.map((r) => ({
    nik: r.nik,
    name: r.name,
    department: r.department,
    at: r.at,
    direction: r.direction,
    verified: r.verified,
    ip: r.ip,
    /* A machine that has since been removed from the registry still recorded
       this tap; its address is what we have left to call it. */
    machine: r.machine ?? r.ip,
  }));
}

type TapRow = Awaited<ReturnType<typeof tapsOn>>[number];

const EXPORT_COLUMNS = [
  "nik",
  "nama",
  "departemen",
  "waktu",
  "arah",
  "mesin",
  "ip",
  "verifikasi",
] as const;

async function tapWorkbook(rows: TapRow[]): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("tap");
  ws.columns = EXPORT_COLUMNS.map((key) => ({
    header: key,
    key,
    width: key === "nama" || key === "departemen" || key === "mesin" ? 30 : 16,
  }));
  ws.getRow(1).font = { bold: true };
  for (const r of rows)
    ws.addRow({
      nik: r.nik,
      nama: r.name ?? "",
      departemen: r.department ?? "",
      waktu: r.at,
      arah: r.direction === "in" ? "Masuk" : "Pulang",
      mesin: r.machine,
      ip: r.ip,
      verifikasi: r.verified,
    });
  return Buffer.from(await wb.xlsx.writeBuffer());
}

/**
 * Every machine and how the collector last found it.
 *
 * One statement rather than a query per machine: thirty-three round trips to
 * answer "is anything down" is how a status screen becomes the reason the
 * database is busy during a muster.
 *
 * `note` carries the answer in the shape the collector wrote it — `"51200,
 * 95ms"` for a count, `"50591 tap, 13894ms"` for a pull, a bare reason like
 * `"ECONNREFUSED"` for a failure. The leading integer is the record count, and
 * a failure has none, which is why it is read with a regexp rather than split.
 */
async function deviceStatusOn(date: string) {
  const rows = await db.execute(sql`
    with req as (
      select ip, ok, note, at
      from ${schema.deviceRequests}
      where (at at time zone 'Asia/Makassar')::date = ${date}::date
    ),
    tally as (
      select ip,
             count(*) filter (where ok)::int as ok,
             count(*) filter (where not ok)::int as failed,
             max(at) filter (where ok) as last_ok,
             max(at) filter (where not ok) as last_fail
      from req group by ip
    ),
    counted as (
      select distinct on (ip) ip,
             nullif(substring(note from '^[0-9]+'), '')::int as records
      from req
      where ok and note ~ '^[0-9]+'
      order by ip, at desc
    ),
    failed as (
      select distinct on (ip) ip, note from req
      where not ok order by ip, at desc
    ),
    taps as (
      select ip, count(*)::int as taps from ${schema.deviceTaps}
      where at >= ${`${date} 00:00:00`} and at < ${`${date} 24:00:00`}
      group by ip
    )
    select m.ip, m.name, m.active,
           c.records,
           to_char(t.last_ok at time zone 'Asia/Makassar', 'HH24:MI:SS') as "lastSeen",
           case when t.last_fail is not null
                 and (t.last_ok is null or t.last_fail > t.last_ok)
                then f.note end as "lastError",
           coalesce(t.ok, 0) as ok,
           coalesce(t.failed, 0) as failed,
           coalesce(p.taps, 0) as taps
    from ${schema.fingerprintMachines} m
    left join tally t on t.ip = m.ip
    left join counted c on c.ip = m.ip
    left join failed f on f.ip = m.ip
    left join taps p on p.ip = m.ip
    where m.active
    order by m.name
  `);
  return ((rows as unknown as { rows?: unknown[] }).rows ?? rows) as Array<{
    ip: string;
    name: string;
    active: boolean;
    records: number | null;
    lastSeen: string | null;
    lastError: string | null;
    ok: number;
    failed: number;
    taps: number;
  }>;
}

export const monitoringTapRoutes = new Elysia({
  prefix: "/monitoring-tap",
  tags: ["monitoring-tap"],
})
  .use(requireAuth)

  .get(
    "/",
    async ({ query, principal }) => {
      const date = query.date || localDate(new Date());
      /* Paged rather than cut: a muster day holds thousands of taps, and the
         old five hundred row cut dropped the earliest without saying so. */
      const { page, pageSize, offset } = pageOf(query);
      const scope = await nikInScope(principal, schema.deviceTaps.nik);

      /* The headline is counted over the whole day rather than the filtered
         set, so it does not change when somebody searches — the day the
         caller may see, so a department caller counts their own. */
      const headline = db
        .select({
          taps: sql<number>`count(*)::int`,
          people: sql<number>`count(distinct ${schema.deviceTaps.nik})::int`,
          machines: sql<number>`count(distinct ${schema.deviceTaps.ip})::int`,
        })
        .from(schema.deviceTaps)
        .where(and(scope, onDay(date)));
      const [rows, total, [totals]] = await Promise.all([
        tapsOn(scope, date, query, { pageSize, offset }),
        tapCount(scope, date, query),
        headline,
      ]);

      return {
        date,
        taps: totals?.taps ?? 0,
        people: totals?.people ?? 0,
        machines: totals?.machines ?? 0,
        rows,
        total,
        page,
        pageSize,
      };
    },
    {
      auth: { menu: "monitoring-tap", mode: "view" },
      query: TapListQuery,
      response: {
        200: TapMonitorSchema,
        401: ErrorSchema,
        403: ErrorSchema,
      },
      detail: { summary: "Every tap on one date, newest first" },
    }
  )

  .get(
    "/live",
    async ({ principal }) => {
      /* Newest first and capped: this is a testing log, read while somebody
         taps, not a report. Only the people the caller may see. */
      const rows = await db
        .select({
          nik: schema.deviceLiveEvents.nik,
          name: schema.employees.name,
          at: schema.deviceLiveEvents.at,
          receivedAt: schema.deviceLiveEvents.receivedAt,
          machine: schema.fingerprintMachines.name,
          ip: schema.deviceLiveEvents.ip,
        })
        .from(schema.deviceLiveEvents)
        .leftJoin(
          schema.employees,
          eq(schema.employees.nik, schema.deviceLiveEvents.nik)
        )
        .leftJoin(
          schema.fingerprintMachines,
          eq(schema.fingerprintMachines.ip, schema.deviceLiveEvents.ip)
        )
        .where(await nikInScope(principal, schema.deviceLiveEvents.nik))
        .orderBy(desc(schema.deviceLiveEvents.receivedAt))
        .limit(200);

      return {
        sessions: activeListens(),
        machines: await listenableMachines(),
        rows: rows.map((r) => ({
          nik: r.nik,
          name: r.name ?? null,
          at: r.at,
          receivedAt: r.receivedAt.toISOString(),
          machine: r.machine ?? r.ip,
        })),
      };
    },
    {
      auth: { menu: "monitoring-tap", mode: "view" },
      response: {
        200: LiveLogSchema,
        401: ErrorSchema,
        403: ErrorSchema,
      },
      detail: { summary: "Taps as they arrive, and who is listening" },
    }
  )

  .post(
    "/live/start",
    async ({ body, principal, status }) => {
      try {
        return await startListening({
          machineId: body.machineId,
          source: "manual",
          startedBy: principal.kind === "user" ? principal.name : null,
        });
      } catch (error) {
        if (error instanceof ListenRefused)
          return status(
            error.code === "machine_not_found"
              ? 404
              : error.code === "already_listening"
                ? 409
                : 422,
            { code: error.code, message: error.message }
          );
        /* The machine refused the handshake, or is not answering at all. Said
           plainly rather than as a 500: nothing here is broken. */
        return status(502, {
          code: "listen_failed",
          message:
            error instanceof Error ? error.message : "Mesin tidak menjawab",
        });
      }
    },
    {
      auth: { menu: "monitoring-tap", mode: "manage" },
      body: t.Object({ machineId: t.String({ format: "uuid" }) }),
      response: {
        200: ActiveListenOneSchema,
        401: ErrorSchema,
        403: ErrorSchema,
        404: ErrorSchema,
        409: ErrorSchema,
        422: ErrorSchema,
        502: ErrorSchema,
      },
      detail: { summary: "Start listening to one machine" },
    }
  )

  .post(
    "/live/stop",
    async ({ body }) => ({ stopped: await stopListening(body.ip) }),
    {
      auth: { menu: "monitoring-tap", mode: "manage" },
      body: t.Object({ ip: t.String({ minLength: 1 }) }),
      response: {
        200: t.Object({ stopped: t.Boolean() }),
        401: ErrorSchema,
        403: ErrorSchema,
      },
      detail: { summary: "Stop listening to one machine" },
    }
  )

  .get(
    "/devices",
    async ({ query }) => {
      const date = query.date || localDate(new Date());
      const rows = await deviceStatusOn(date);

      /* Only active machines are listed, and every one of them is collected
         from — so a silent row is a queue of people whose taps are not being
         read. */
      const seen = rows
        .map((r) => r.lastSeen)
        .filter((t): t is string => t !== null)
        .sort();

      return {
        date,
        answering: rows.filter((r) => r.lastSeen !== null).length,
        silent: rows.filter((r) => r.lastSeen === null).length,
        lastContact: seen.at(-1) ?? null,
        rows,
      };
    },
    {
      auth: { menu: "monitoring-tap", mode: "view" },
      query: t.Object({ date: t.Optional(t.String()) }),
      response: {
        200: DeviceStatusListSchema,
        401: ErrorSchema,
        403: ErrorSchema,
      },
      detail: {
        summary: "Every active machine and how the collector last found it",
      },
    }
  )

  .get(
    "/export",
    async ({ query, principal }) => {
      const date = query.date || localDate(new Date());
      const scope = await nikInScope(principal, schema.deviceTaps.nik);
      const rows = await tapsOn(scope, date, query);
      return new Response(new Uint8Array(await tapWorkbook(rows)), {
        headers: {
          "content-type":
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          "content-disposition": `attachment; filename="tap-${date}.xlsx"`,
        },
      });
    },
    {
      auth: { menu: "monitoring-tap", mode: "view" },
      query: TapListQuery,
      detail: { summary: "The same taps, as a workbook" },
    }
  );
