/**
 * The readiness screens' routes: snapshot lists plus the manual sync escape
 * hatch beside the timeline.
 *
 * Lists read only the local snapshots — the whole point of ingesting is that
 * no request ever waits on savera or Nakula. The scheduled ingest windows
 * (`ftw-ingest`, `finger-ingest`) are the normal write path; the sync routes
 * exist for pulls outside the timeline and for recovery when an automated
 * window failed. One pass, not a window: the operator clicking the button
 * wants "now", and can click again.
 *
 * Mounted under the menus that own the data (`fit-to-work`, `attendance`)
 * so the permission that shows a screen is the permission that refreshes it.
 * Sync requires `manage`; reading only `view`.
 */

import type { SQL } from "drizzle-orm";
import {
  DEFAULT_PAGE_SIZE,
  FTW_FILTER_SPEC,
  type FtwFilterField,
  FTW_SORT_SPEC,
  parseFilters,
  parseSort,
  type SessionPrincipal,
} from "@universe/contracts";
import ExcelJS from "exceljs";
import { Elysia, t } from "elysia";
import { requireAuth } from "../../plugins/auth";
import { nikInScope } from "../auth/service";
import { schema } from "../../db/index";
import { ingestDates, syncFtwReadings } from "./ingest";
import { deriveDate } from "./derive-readings";
import {
  AttendanceListSchema,
  ErrorSchema,
  FtwPageSchema,
  IngestSyncResultSchema,
  IngestSyncStatusSchema,
} from "../../libs/schemas";
import { attendanceRows, lastSyncedAt } from "./rows";
import {
  ftwAllRows,
  ftwPage,
  ftwTotal,
  type FtwListFilter,
  type FtwListItem,
} from "./ftw-list";
import { isRangeInvalid, resolveFtwHalves, resolveFtwRange } from "./ftw-clock";
import { XLSX_TYPE } from "../../libs/mime";

const sourceUnreachable = {
  code: "source_unreachable",
  message: "Sumber data eksternal tidak dapat dihubungi",
};

/**
 * A range is two dates the right way round, spanning at most two months —
 * the screens page through days, not through years, and an unbounded range
 * would make one request return the whole history the snapshots accumulate.
 */
/** The export's columns, in the order a reader scans them. */
const FTW_EXPORT_COLUMNS = [
  "nik",
  "nama",
  "tanggal",
  "perusahaan",
  "departemen",
  "jabatan",
  "mess",
  "roster",
  "shift_upload",
  "jam_tidur",
  "menit_tidur",
  "kategori",
  "putusan_ftw",
  "waktu_kirim",
  "telat",
  "status_karyawan",
] as const;

type FtwExportRow = FtwListItem;

/**
 * Minutes as the screen shows them — "7j 20m" — beside the raw number.
 *
 * Both, because a spreadsheet is read by people *and* summed by them: the
 * label is what a supervisor recognises from the screen, and the integer is
 * the only one a formula can average.
 */
const sleepText = (minutes: number) =>
  `${Math.floor(minutes / 60)}j ${String(minutes % 60).padStart(2, "0")}m`;

async function ftwWorkbook(rows: FtwExportRow[]): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("ftw");
  ws.columns = FTW_EXPORT_COLUMNS.map((key) => ({
    header: key,
    key,
    width: key === "nama" || key === "departemen" ? 30 : 16,
  }));
  ws.getRow(1).font = { bold: true };
  for (const r of rows)
    ws.addRow({
      nik: r.nik,
      nama: r.name,
      tanggal: r.date,
      perusahaan: r.company ?? "",
      departemen: r.department ?? "",
      jabatan: r.position ?? "",
      mess: r.mess ?? "",
      roster: r.rosterCode ?? "",
      // Derived, not savera's own column — see the list route for why that
      // column cannot be trusted for this.
      shift_upload: r.half ? `Shift ${r.half}` : "",
      jam_tidur: sleepText(r.sleepMinutes),
      menit_tidur: r.sleepMinutes,
      kategori: r.sleepCategory ?? "",
      putusan_ftw: r.ftwDecision ?? "",
      waktu_kirim: r.sentAt ? r.sentAt.slice(11, 19) : "",
      telat: r.late ? "YA" : "",
      status_karyawan: r.inductionHold
        ? "standby (induksi)"
        : (r.employeeStatus ?? ""),
    });
  return Buffer.from(await wb.xlsx.writeBuffer());
}

/** The caller's scope over a reading's NIK and over the register's. */
async function readingScope(
  principal: SessionPrincipal,
  readingNik: typeof schema.ftwReadings.nik | typeof schema.fingerReadings.nik
): Promise<{ readings: SQL; register: SQL }> {
  const [readings, register] = await Promise.all([
    nikInScope(principal, readingNik),
    nikInScope(principal, schema.employees.nik),
  ]);
  return { readings, register };
}

const ftwScope = (principal: SessionPrincipal) =>
  readingScope(principal, schema.ftwReadings.nik);

const attendanceScope = (principal: SessionPrincipal) =>
  readingScope(principal, schema.fingerReadings.nik);

const MAX_RANGE_DAYS = 62;

const invalidRange = {
  code: "invalid_range",
  message: `Rentang tanggal terbalik atau lebih dari ${MAX_RANGE_DAYS} hari`,
};

function rangeDays(from: string, to: string): number {
  const ms = Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`);
  return ms / (24 * 60 * 60 * 1000) + 1;
}

/** The search and every pill (`FTW_FILTER_SPEC`), as the list and the export read them. */
const filterQuery = {
  q: t.Optional(t.String()),
  department: t.Optional(t.String()),
  position: t.Optional(t.String()),
  mess: t.Optional(t.String()),
  employeeStatus: t.Optional(t.String()),
  roster: t.Optional(t.String()),
  shift: t.Optional(t.String()),
  ftw: t.Optional(t.String()),
  late: t.Optional(t.String()),
  date: t.Optional(t.String()),
};

/** The list's and the export's request as a filter, relative values resolved at `now`. */
function ftwFilterOf(
  query: { q?: string; sort?: string } & Partial<
    Record<FtwFilterField, string>
  >,
  now: Date
): FtwListFilter {
  const filters = parseFilters(
    FTW_FILTER_SPEC,
    (name) => query[name as FtwFilterField]
  );
  return {
    range: resolveFtwRange(filters.date, now),
    halves: resolveFtwHalves(filters.shift, now),
    q: query.q,
    filters,
    sort: parseSort(FTW_SORT_SPEC, query.sort),
  };
}

const RangeQuerySchema = t.Object({
  from: t.String({ format: "date" }),
  to: t.String({ format: "date" }),
});

export const fitToWorkSyncRoutes = new Elysia({
  prefix: "/fit-to-work",
  tags: ["fit-to-work"],
})
  .use(requireAuth)

  /**
   * One page of Monitoring FTW (ADR-0012, ADR-0013). Tanggal and Shift are
   * relative in the URL and resolved here against the site's clock; a reversed
   * or over-long range is refused rather than read as the default.
   */
  .get(
    "/",
    async ({ query, principal, status }) => {
      if (isRangeInvalid(query.date)) return status(422, invalidRange);
      const now = new Date();
      const filter = ftwFilterOf(query, now);
      const scope = await ftwScope(principal);
      const page = query.page ?? 1;
      const pageSize = query.pageSize ?? DEFAULT_PAGE_SIZE;
      const { rows, total } = await ftwPage(filter, scope, { page, pageSize });
      return {
        rows,
        total,
        page,
        pageSize,
        lastSyncedAt: await lastSyncedAt(schema.ftwReadings),
        // The empty state's count: only when Shift is what narrows it.
        ...(rows.length === 0 && total === 0 && filter.halves
          ? {
              totalAllHalves: await ftwTotal(
                { ...filter, halves: null },
                scope
              ),
            }
          : {}),
      };
    },
    {
      auth: { menu: "fit-to-work", mode: "view" },
      query: t.Object({
        ...filterQuery,
        sort: t.Optional(t.String()),
        page: t.Optional(t.Integer({ minimum: 1 })),
        pageSize: t.Optional(t.Integer({ minimum: 1, maximum: 100 })),
      }),
      response: {
        200: FtwPageSchema,
        401: ErrorSchema,
        403: ErrorSchema,
        422: ErrorSchema,
      },
      detail: {
        summary: "A page of FTW readings and unfiled FTWs",
        description:
          "Paged (ADR-0012): no unbounded mode. `date` is Tanggal (`today`, `yesterday`, `last.7`, `last.30`, `on.<day>` or `between.<from>,<to>`, at most 62 days; default `today`); `shift` is `in.1`, `in.2`, `all` or the default, the upload half the site is in now. `department`, `position` and `mess` (register ids), `employeeStatus` (`aktif`, `standby`, `induction`, `nonaktif`), `roster` (`D`, `N`, `other`), `ftw` (`tidak`, `istirahat`, `fit`, `belum`) and `late` (`yes`, `no`) are `in.<values>` or `notin.<values>`; `mess` and `roster` also `empty` and `notempty`. Fields combine with AND; a malformed value is ignored. Both are resolved against the site's clock. `sort` is `sleep`, `date` or `sentAt` with `.asc` or `.desc` (rows with no send time stay last); malformed or absent is the default colour order. `totalAllHalves` is present only when `rows` is empty and Shift narrows the result.",
      },
    }
  )

  /**
   * The same rows as the list, unpaged and in its order, as a spreadsheet.
   * Search, Tanggal, Shift and the sort travel with it; people columns come from the
   * register.
   */
  .get(
    "/export",
    async ({ query, principal, status }) => {
      if (isRangeInvalid(query.date)) return status(422, invalidRange);
      const filter = ftwFilterOf(query, new Date());
      const rows = await ftwAllRows(filter, await ftwScope(principal));
      const { from, to } = filter.range;
      const name = `ftw-${from}${from === to ? "" : `-sd-${to}`}.xlsx`;
      return new Response(new Uint8Array(await ftwWorkbook(rows)), {
        headers: {
          "content-type": XLSX_TYPE,
          "content-disposition": `attachment; filename="${name}"`,
        },
      });
    },
    {
      auth: { menu: "fit-to-work", mode: "view" },
      query: t.Object({ ...filterQuery, sort: t.Optional(t.String()) }),
      detail: {
        summary: "Export the matching FTW readings as a spreadsheet",
        responses: {
          200: {
            description: "An .xlsx of every row the list matches, in its order",
            content: {
              [XLSX_TYPE]: { schema: { type: "string", format: "binary" } },
            },
          },
          401: { description: "No session" },
          403: { description: "No grant on fit-to-work" },
          422: { description: "Range too wide or inverted" },
        },
      },
    }
  )

  .post(
    "/sync",
    async ({ status }) => {
      try {
        const result = await syncFtwReadings(ingestDates());
        return { ...result, syncedAt: new Date().toISOString() };
      } catch (error) {
        console.error("[ingest] manual ftw sync failed", error);
        return status(502, sourceUnreachable);
      }
    },
    {
      auth: { menu: "fit-to-work", mode: "manage" },
      response: {
        200: IngestSyncResultSchema,
        401: ErrorSchema,
        403: ErrorSchema,
        502: ErrorSchema,
      },
      detail: { summary: "Pull FTW verdicts from savera now (one pass)" },
    }
  )

  .get(
    "/sync-status",
    async () => ({ lastSyncedAt: await lastSyncedAt(schema.ftwReadings) }),
    {
      auth: { menu: "fit-to-work", mode: "view" },
      response: {
        200: IngestSyncStatusSchema,
        401: ErrorSchema,
        403: ErrorSchema,
      },
      detail: { summary: "When FTW readings last synced" },
    }
  );

/**
 * Tapped in on a day the roster does not schedule — the anomaly the screen
 * highlights (owner, 2026-08-30).
 *
 * A null `rosterCode` is deliberately *not* a mismatch. Two thirds of the taps
 * come from NIKs with no employee record at all, and never will have a roster;
 * flagging them would light up most of the screen every morning to report a
 * gap in our own records rather than anything about the person who tapped.
 */
const isMismatch = (r: {
  firstInAt: string | null;
  rosterCode: string | null;
}): boolean =>
  !!r.firstInAt &&
  r.rosterCode !== null &&
  r.rosterCode !== "D" &&
  r.rosterCode !== "N";

/** The attendance export's columns, in the order a reader scans them. */
const ATTENDANCE_EXPORT_COLUMNS = [
  "nik",
  "nama",
  "tanggal",
  "perusahaan",
  "departemen",
  "posisi",
  "roster",
  "jam_masuk",
  "mesin_masuk",
  "ip_masuk",
  "telat",
  "keterangan",
] as const;

type AttendanceExportRow = Awaited<ReturnType<typeof attendanceRows>>[number];

async function attendanceWorkbook(
  rows: AttendanceExportRow[]
): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("absensi");
  ws.columns = ATTENDANCE_EXPORT_COLUMNS.map((key) => ({
    header: key,
    key,
    width: key === "nama" || key === "departemen" || key === "posisi" ? 30 : 16,
  }));
  ws.getRow(1).font = { bold: true };
  for (const r of rows)
    ws.addRow({
      nik: r.nik,
      nama: r.name ?? "",
      tanggal: r.date,
      perusahaan: r.company ?? "",
      departemen: r.department ?? "",
      posisi: r.position ?? "",
      roster: r.rosterCode ?? "",
      jam_masuk: r.firstInAt ? r.firstInAt.slice(11, 19) : "",
      mesin_masuk: r.firstInMachine ?? "",
      ip_masuk: r.firstInIp ?? "",
      // Blank rather than "TIDAK" when unknowable: an empty cell reads as "no
      // answer", which is the truth when the roster does not say.
      telat: r.late === null ? "" : r.late ? "YA" : "TIDAK",
      keterangan: !r.firstInAt
        ? `Dijadwalkan ${r.rosterCode} tapi tidak tap`
        : isMismatch(r)
          ? `Tap masuk tapi roster ${r.rosterCode}`
          : "",
    });
  return Buffer.from(await wb.xlsx.writeBuffer());
}

export const attendanceSyncRoutes = new Elysia({
  prefix: "/attendance",
  tags: ["attendance"],
})
  .use(requireAuth)

  .get(
    "/",
    async ({ query, principal, status }) => {
      const { from, to } = query;
      const span = rangeDays(from, to);
      if (span < 1 || span > MAX_RANGE_DAYS) return status(422, invalidRange);

      return {
        rows: await attendanceRows(from, to, await attendanceScope(principal)),
        lastSyncedAt: await lastSyncedAt(schema.fingerReadings),
      };
    },
    {
      auth: { menu: "attendance", mode: "view" },
      query: RangeQuerySchema,
      response: {
        200: AttendanceListSchema,
        401: ErrorSchema,
        403: ErrorSchema,
        422: ErrorSchema,
      },
      detail: { summary: "Fingerprint tap snapshots for a date range" },
    }
  )

  /** The taps as a spreadsheet — the screen's filters travel with it. */
  .get(
    "/export",
    async ({ query, principal, status }) => {
      const { from, to } = query;
      const span = rangeDays(from, to);
      if (span < 1 || span > MAX_RANGE_DAYS) return status(422, invalidRange);

      const rows = (
        await attendanceRows(from, to, await attendanceScope(principal))
      ).filter((r) => {
        if (query.company && r.company !== query.company) return false;
        if (query.department && r.department !== query.department) return false;
        if (query.roster && r.rosterCode !== query.roster) return false;
        if (query.status === "late" && r.late !== true) return false;
        if (query.status === "no-tap" && r.firstInAt) return false;
        if (query.status === "mismatch" && !isMismatch(r)) return false;
        if (query.status === "on-time" && r.late !== false) return false;
        if (query.q) {
          const needle = query.q.toLowerCase();
          if (
            !(r.name ?? "").toLowerCase().includes(needle) &&
            !r.nik.includes(needle)
          )
            return false;
        }
        return true;
      });

      const name = `absensi-${from}${from === to ? "" : `-sd-${to}`}.xlsx`;
      return new Response(new Uint8Array(await attendanceWorkbook(rows)), {
        headers: {
          "content-type": XLSX_TYPE,
          "content-disposition": `attachment; filename="${name}"`,
        },
      });
    },
    {
      auth: { menu: "attendance", mode: "view" },
      query: t.Object({
        from: t.String(),
        to: t.String(),
        company: t.Optional(t.String()),
        department: t.Optional(t.String()),
        roster: t.Optional(t.String()),
        /** "late" | "no-tap" | "mismatch" | "on-time" — the screen's. */
        status: t.Optional(t.String()),
        q: t.Optional(t.String()),
      }),
      detail: {
        summary: "Export the filtered attendance taps as a spreadsheet",
        responses: {
          200: {
            description: "An .xlsx of exactly the rows the screen is showing",
            content: {
              [XLSX_TYPE]: { schema: { type: "string", format: "binary" } },
            },
          },
          401: { description: "No session" },
          403: { description: "No grant on attendance" },
          422: { description: "Range too wide or inverted" },
        },
      },
    }
  )

  .post(
    "/sync",
    async ({ status }) => {
      try {
        /*
         * Rebuilds the readings from the taps we hold, since the cutover
         * (owner, 2026-09-14). It used to pull Nakula, and leaving it that way
         * would have turned a helpful button into the one thing able to
         * overwrite the machines' own record with a stale copy of it.
         *
         * Same promise to whoever presses it: make today's attendance current.
         */
        let rebuilt = 0;
        for (const date of ingestDates()) rebuilt += await deriveDate(date);
        /* `inserted` answers "what did pressing this change", and a rebuild
           rewrites rows rather than discovering them — so it is honestly
           zero rather than flattered by the count of rows touched. */
        return {
          fetched: rebuilt,
          upserted: rebuilt,
          inserted: 0,
          skipped: 0,
          syncedAt: new Date().toISOString(),
        };
      } catch (error) {
        console.error("[derive] manual rebuild failed", error);
        return status(502, sourceUnreachable);
      }
    },
    {
      auth: { menu: "attendance", mode: "manage" },
      response: {
        200: IngestSyncResultSchema,
        401: ErrorSchema,
        403: ErrorSchema,
        502: ErrorSchema,
      },
      detail: { summary: "Rebuild the readings from the taps we hold" },
    }
  )

  .get(
    "/sync-status",
    async () => ({ lastSyncedAt: await lastSyncedAt(schema.fingerReadings) }),
    {
      auth: { menu: "attendance", mode: "view" },
      response: {
        200: IngestSyncStatusSchema,
        401: ErrorSchema,
        403: ErrorSchema,
      },
      detail: { summary: "When fingerprint readings last synced" },
    }
  );
