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

import {
  and,
  eq,
  gte,
  inArray,
  isNotNull,
  isNull,
  lte,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import type {
  EmployeeStatus,
  RosterCode,
  SessionPrincipal,
  ShiftKind,
} from "@universe/contracts";
import ExcelJS from "exceljs";
import { Elysia, t } from "elysia";

import { requireAuth } from "../plugins/auth";
import { nikInScope } from "../modules/auth/service";
import { db, schema } from "../db/index";
import { rosterDayInForce } from "../modules/roster/service";
import { ingestDates, syncFtwReadings } from "../ingest";
import { deriveDate } from "../derive";
import { fingerInDeadline, ftwDeadline, shiftIn } from "../readiness";
import { ftwObliged } from "../ftw-obliged";
import {
  AttendanceListSchema,
  ErrorSchema,
  FtwListSchema,
  IngestSyncResultSchema,
  IngestSyncStatusSchema,
} from "../libs/schemas";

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

/** One row of the FTW list — an upload, or somebody who owes one. */
type FtwListRow = {
  nik: string;
  date: string;
  name: string;
  company: string | null;
  department: string | null;
  position: string | null;
  mess: string | null;
  shift: string | null;
  sleepMinutes: number;
  sleepCategory: string | null;
  ftwDecision: string | null;
  sentAt: string | null;
  late: boolean;
  /** Set only on an unfiled row: the shift the roster owed the upload for. */
  rosterShift: ShiftKind | null;
  /**
   * What the roster says this person was doing that day, in its own code.
   *
   * The list is savera's uploads as they came, and savera knows nothing of the
   * roster — so two operators filing at 04:26 look alike here even when one is
   * on days and the other files early for tonight. On 2026-09-20 that was
   * exactly the gap between this screen and the dashboard: two of its first
   * nine rows were rostered `N` and belonged to a shift the dashboard had not
   * reached. The code, not a shift, because `CR`, `OFF` and the rest are the
   * answer to "why is this person here at all" and a reader who can see `D`
   * and `N` will ask it.
   *
   * Null when the roster has nothing for that day — not everybody who uploads
   * is on it.
   */
  rosterCode: RosterCode | null;
  /**
   * The employee's status as it stands now — not on the row's date; the
   * register keeps no history of it.
   *
   * On 2026-10-03 this page counted 15 "Tidak Boleh Bekerja + Istirahat"
   * where the dashboard counted 13. The two were standby — held for induction
   * on their first day back, and given no unit — which nothing here said.
   * Null when the NIK matches no employee.
   */
  employeeStatus: EmployeeStatus | null;
  /** Standby because the system held them for induction (`induction-hold.ts`). */
  inductionHold: boolean;
};

type FtwExportRow = FtwListRow;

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
      shift_upload: halfOf(r) ? `Shift ${halfOf(r)}` : "",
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

/**
 * The half of the day a row belongs to — "1" before noon, "2" after.
 *
 * An upload is placed by when it was sent (savera's own `shift` column says
 * "Shift 1" on every row). Somebody who never sent one is placed by the shift
 * the roster owed it for, which is the only thing that says when he should
 * have (owner, 2026-09-17).
 */
function halfOf(
  row: Pick<FtwListRow, "sentAt" | "rosterShift">
): "1" | "2" | "" {
  if (row.sentAt) return row.sentAt.slice(11, 19) < "12:00:00" ? "1" : "2";
  if (row.rosterShift) return row.rosterShift === "day" ? "1" : "2";
  return "";
}

/**
 * Everybody who owed an FTW upload on a day in the range and has none.
 *
 * The "Belum lapor" rows (owner, 2026-09-17). savera reports only what was
 * sent, so until now the category could never hold anyone: the filter that
 * offered it always came back empty. The question is answered the way the
 * fit-to-work wall answers it, with the same two rules — rostered `D` or `N`
 * on that date in the document in force, and obliged by `ftwObliged` (active,
 * allocated position, a licence for a unit that asks for FTW). Two
 * definitions of "belum lapor" would be two answers to the same question on
 * two screens.
 *
 * "Has none" is any upload for that NIK and date, at any hour — the wall's
 * test too. An upload sent late is still an upload, and is the `late` flag's
 * business rather than this one's.
 */
/**
 * Every in-force roster code in the range, keyed by person and date.
 *
 * One query for the whole list rather than one per row: the screen opens on a
 * single day, and even a month is one indexed scan against the thousands of
 * lookups the alternative would make.
 *
 * `rosterDayInForce` for the usual reason — a re-uploaded month keeps its
 * archived rows, and joining on the date alone would answer with both.
 *
 * Narrowed by the list's own register scope: the codes only ever decorate
 * in-scope rows, and the phone's one-person history should not read the whole
 * site's roster to decorate one person's (review, 2026-11-22).
 */
async function rosterCodesIn(
  from: string,
  to: string,
  scope: SQL
): Promise<Map<string, RosterCode>> {
  const rows = await db
    .select({
      nik: schema.employees.nik,
      date: schema.rosterDays.date,
      code: schema.rosterDays.code,
    })
    .from(schema.rosterDays)
    .innerJoin(
      schema.employees,
      eq(schema.employees.id, schema.rosterDays.employeeId)
    )
    .where(
      and(
        gte(schema.rosterDays.date, from),
        lte(schema.rosterDays.date, to),
        rosterDayInForce,
        scope
      )
    );
  const byPersonDay = new Map<string, RosterCode>();
  for (const row of rows) byPersonDay.set(`${row.nik}|${row.date}`, row.code);
  return byPersonDay;
}

async function unfiledRows(
  from: string,
  to: string,
  scope: SQL
): Promise<FtwListRow[]> {
  const rostered = await db
    .select({
      nik: schema.employees.nik,
      name: schema.employees.name,
      date: schema.rosterDays.date,
      code: schema.rosterDays.code,
      company: schema.companies.name,
      department: schema.departments.name,
      position: schema.positions.name,
    })
    .from(schema.rosterDays)
    .innerJoin(
      schema.employees,
      eq(schema.employees.id, schema.rosterDays.employeeId)
    )
    .leftJoin(
      schema.companies,
      eq(schema.companies.id, schema.employees.companyId)
    )
    .leftJoin(
      schema.departments,
      eq(schema.departments.id, schema.employees.departmentId)
    )
    .leftJoin(
      schema.positions,
      eq(schema.positions.id, schema.employees.positionId)
    )
    .where(
      and(
        gte(schema.rosterDays.date, from),
        lte(schema.rosterDays.date, to),
        inArray(schema.rosterDays.code, ["D", "N"]),
        rosterDayInForce,
        scope
      )
    );
  if (!rostered.length) return [];

  const niks = [...new Set(rostered.map((r) => r.nik))];
  const obliged = await ftwObliged(niks);
  if (!obliged.size) return [];

  const filed = new Set(
    (
      await db
        .select({
          nik: schema.ftwReadings.nik,
          date: schema.ftwReadings.date,
        })
        .from(schema.ftwReadings)
        .where(
          and(
            gte(schema.ftwReadings.date, from),
            lte(schema.ftwReadings.date, to),
            inArray(schema.ftwReadings.nik, [...obliged])
          )
        )
    ).map((r) => `${r.nik}|${r.date}`)
  );

  /* One row per person per date, even if two documents both claim the day. */
  const seen = new Set<string>();
  return rostered.flatMap((r) => {
    const key = `${r.nik}|${r.date}`;
    if (!obliged.has(r.nik) || filed.has(key) || seen.has(key)) return [];
    seen.add(key);
    return [
      {
        nik: r.nik,
        date: r.date,
        name: r.name,
        company: r.company,
        department: r.department,
        position: r.position,
        mess: null,
        shift: null,
        sleepMinutes: 0,
        sleepCategory: null,
        ftwDecision: null,
        sentAt: null,
        late: false,
        rosterShift: r.code === "N" ? ("night" as const) : ("day" as const),
        rosterCode: r.code,
        employeeStatus: null,
        inductionHold: false,
      },
    ];
  });
}

/**
 * nik → status now, read as the Karyawan screen reads it so the two colour a
 * person alike. One query for the whole range, whatever its length.
 */
async function employeeStatusOf(
  niks: string[]
): Promise<Map<string, { status: EmployeeStatus; inductionHold: boolean }>> {
  if (!niks.length) return new Map();
  /* A join, not an `exists`: drizzle leaves the columns of a join-less select
     unqualified, and `id` inside the subquery would bind to the hold's own. */
  const rows = await db
    .select({
      nik: schema.employees.nik,
      status: schema.employees.status,
      inductionHold: sql<boolean>`(${schema.employees.status} = 'standby'
        and ${schema.inductionHolds.id} is not null)`,
    })
    .from(schema.employees)
    .leftJoin(
      schema.inductionHolds,
      and(
        eq(schema.inductionHolds.employeeId, schema.employees.id),
        isNull(schema.inductionHolds.releasedAt)
      )
    )
    .where(inArray(schema.employees.nik, niks));
  return new Map(rows.map((r) => [r.nik, r]));
}

/**
 * The list both the screen and its export read: the range's uploads, each
 * flagged late or not, followed by the unfiled — newest day first, then name.
 */
/**
 * `scope` is the caller's: `nikInScope` for the web list, or one NIK for
 * `/me/fit-to-work`. Every query below names only the people it admits, so
 * no caller can be answered for anyone else.
 */
export async function ftwListRows(
  from: string,
  to: string,
  scope: { readings: SQL; register: SQL }
): Promise<FtwListRow[]> {
  /*
   * Which gate a reading is judged against.
   *
   * The engine knows the shift because it is building one shift's board;
   * a list of readings has no such context, and savera's own `shift`
   * column is unusable — 1,030 rows say "Shift 1" and none says "Shift 2",
   * night uploads included. So the half of the day the upload falls in
   * stands in for it. This is presentation only: the board still judges
   * every reading against the exact gate of the shift it is building, and
   * the two never disagree for a person on the shift they uploaded for.
   */
  const [dayGate, nightGate] = await Promise.all([
    ftwDeadline("day"),
    ftwDeadline("night"),
  ]);
  const isLate = (sentAt: string | null): boolean => {
    if (!sentAt) return false;
    const at = sentAt.slice(11, 19);
    const gate = at < "12:00:00" ? dayGate : nightGate;
    return gate ? at >= gate : false;
  };

  const [uploads, rosterCodes] = await Promise.all([
    db
      .select()
      .from(schema.ftwReadings)
      .where(
        and(
          gte(schema.ftwReadings.date, from),
          lte(schema.ftwReadings.date, to),
          scope.readings
        )
      ),
    rosterCodesIn(from, to, scope.register),
  ]);

  const rows: FtwListRow[] = [
    ...uploads.map((r) => ({
      nik: r.nik,
      date: r.date,
      name: r.name,
      company: r.company,
      department: r.department,
      position: r.position,
      mess: r.mess,
      shift: r.shift,
      sleepMinutes: r.sleepMinutes,
      sleepCategory: r.sleepCategory,
      ftwDecision: r.ftwDecision,
      sentAt: r.sentAt,
      /** Uploaded after its shift's `ftw-deadline` — refused by the board. */
      late: isLate(r.sentAt),
      rosterShift: null,
      rosterCode: rosterCodes.get(`${r.nik}|${r.date}`) ?? null,
      employeeStatus: null,
      inductionHold: false,
    })),
    ...(await unfiledRows(from, to, scope.register)),
  ];

  const status = await employeeStatusOf([...new Set(rows.map((r) => r.nik))]);
  for (const row of rows) {
    const known = status.get(row.nik);
    if (!known) continue;
    row.employeeStatus = known.status;
    row.inductionHold = known.inductionHold;
  }
  return rows.sort(
    (a, b) => b.date.localeCompare(a.date) || a.name.localeCompare(b.name)
  );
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

const RangeQuerySchema = t.Object({
  from: t.String({ format: "date" }),
  to: t.String({ format: "date" }),
});

export async function lastSyncedAt(
  table: typeof schema.ftwReadings | typeof schema.fingerReadings
): Promise<string | null> {
  const [row] = await db
    .select({ at: sql<string | null>`max(${table.syncedAt})` })
    .from(table);
  return row?.at ? new Date(row.at).toISOString() : null;
}

export const fitToWorkSyncRoutes = new Elysia({
  prefix: "/fit-to-work",
  tags: ["fit-to-work"],
})
  .use(requireAuth)

  .get(
    "/",
    async ({ query, principal, status }) => {
      const { from, to } = query;
      const span = rangeDays(from, to);
      if (span < 1 || span > MAX_RANGE_DAYS) return status(422, invalidRange);

      return {
        rows: await ftwListRows(from, to, await ftwScope(principal)),
        lastSyncedAt: await lastSyncedAt(schema.ftwReadings),
      };
    },
    {
      auth: { menu: "fit-to-work", mode: "view" },
      query: RangeQuerySchema,
      response: {
        200: FtwListSchema,
        401: ErrorSchema,
        403: ErrorSchema,
        422: ErrorSchema,
      },
      detail: { summary: "FTW verdict snapshots for a date range" },
    }
  )

  /**
   * The readings as a spreadsheet — what is on the screen, not what is in the
   * table.
   *
   * Every filter the list screen offers is repeated here as a query parameter,
   * because an export that quietly ignored them would hand someone the whole
   * range when they had narrowed to nine names. The cost is that two
   * predicates now describe one idea; they are kept adjacent and short for
   * exactly that reason, and `late` is computed in one place either way.
   */
  .get(
    "/export",
    async ({ query, principal, status }) => {
      const { from, to } = query;
      const span = rangeDays(from, to);
      if (span < 1 || span > MAX_RANGE_DAYS) return status(422, invalidRange);

      const rows = (
        await ftwListRows(from, to, await ftwScope(principal))
      ).filter((r) => {
        if (query.company && r.company !== query.company) return false;
        if (query.department && r.department !== query.department) return false;
        if (query.shift && halfOf(r) !== query.shift) return false;
        if (query.category === "late" && !r.late) return false;
        if (query.category && query.category !== "late") {
          const cat = (r.sleepCategory ?? "").toLowerCase();
          const key = !r.sleepCategory
            ? "belum"
            : cat.startsWith("dapat")
              ? "fit"
              : cat.startsWith("tidak")
                ? "tidak"
                : "istirahat";
          if (key !== query.category) return false;
        }
        if (query.q) {
          const needle = query.q.toLowerCase();
          if (!r.name.toLowerCase().includes(needle) && !r.nik.includes(needle))
            return false;
        }
        return true;
      });

      const name = `ftw-${from}${from === to ? "" : `-sd-${to}`}.xlsx`;
      return new Response(new Uint8Array(await ftwWorkbook(rows)), {
        headers: {
          "content-type":
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          "content-disposition": `attachment; filename="${name}"`,
        },
      });
    },
    {
      auth: { menu: "fit-to-work", mode: "view" },
      query: t.Object({
        from: t.String(),
        to: t.String(),
        company: t.Optional(t.String()),
        department: t.Optional(t.String()),
        /** "1" or "2" — the upload half of the day, as the screen derives it. */
        shift: t.Optional(t.String()),
        /** A sleep category key, or "late" for the administrative one. */
        category: t.Optional(t.String()),
        q: t.Optional(t.String()),
      }),
      detail: {
        summary: "Export the filtered FTW readings as a spreadsheet",
        responses: {
          200: {
            description: "An .xlsx of exactly the rows the screen is showing",
            content: {
              "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet":
                { schema: { type: "string", format: "binary" } },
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
 * One row per shift the morning is accountable for — not one row per tap.
 *
 * The population is the union of two facts, because either one alone lies
 * (owner, 2026-08-30):
 *
 *   - every IN tap in the range, so the screen never disagrees with the
 *     machines; and
 *   - every roster day that says `D` or `N`, so someone who was scheduled and
 *     *never tapped at all* has a row. Driven by taps alone they had none —
 *     they were invisible on the one screen whose job is to notice them.
 *
 * OUT taps are gone entirely. They were only ever here because a reading is
 * keyed by (nik, date), so a night shift's 06:00 checkout landed on the next
 * date as a row with no arrival — 461 of them, needing a `checkoutOf` lookup
 * to explain that they were not faults. With one row per rostered shift the
 * question does not arise: the night shift's IN is on its own roster date, and
 * the checkout is not shown at all.
 *
 * Left joins on the employee stay: a tap from a NIK with no employee record is
 * still a fact about the morning. Those rows carry a null `rosterCode`, which
 * is *not* the same claim as a roster that disagrees — see `AttendanceReading`.
 */
export async function attendanceRows(
  from: string,
  to: string,
  scope: { readings: SQL; register: SQL }
) {
  /*
   * Only the active document. The previous reading joined `roster_days`
   * without it, so a month that had been re-uploaded held two rows per
   * (employee, date) and the map kept whichever arrived last — the archive
   * silently overruling the roster in force.
   */
  const roster = await db
    .select({
      nik: schema.employees.nik,
      date: schema.rosterDays.date,
      code: schema.rosterDays.code,
      name: schema.employees.name,
      department: schema.departments.name,
      position: schema.positions.name,
      company: schema.companies.name,
    })
    .from(schema.rosterDays)
    .innerJoin(
      schema.employees,
      eq(schema.employees.id, schema.rosterDays.employeeId)
    )
    .leftJoin(
      schema.departments,
      eq(schema.departments.id, schema.employees.departmentId)
    )
    .leftJoin(
      schema.positions,
      eq(schema.positions.id, schema.employees.positionId)
    )
    .leftJoin(
      schema.companies,
      eq(schema.companies.id, schema.employees.companyId)
    )
    .where(
      and(
        gte(schema.rosterDays.date, from),
        lte(schema.rosterDays.date, to),
        rosterDayInForce,
        scope.register
      )
    );

  const rosterAt = new Map(roster.map((r) => [`${r.nik} ${r.date}`, r]));

  const readings = await db
    .select({
      nik: schema.fingerReadings.nik,
      date: schema.fingerReadings.date,
      firstInAt: schema.fingerReadings.firstInAt,
      firstInIp: schema.fingerReadings.firstInIp,
      firstInPmAt: schema.fingerReadings.firstInPmAt,
      firstInPmIp: schema.fingerReadings.firstInPmIp,
      name: schema.employees.name,
      department: schema.departments.name,
      position: schema.positions.name,
      company: schema.companies.name,
    })
    .from(schema.fingerReadings)
    .leftJoin(
      schema.employees,
      eq(schema.employees.nik, schema.fingerReadings.nik)
    )
    .leftJoin(
      schema.departments,
      eq(schema.departments.id, schema.employees.departmentId)
    )
    .leftJoin(
      schema.positions,
      eq(schema.positions.id, schema.employees.positionId)
    )
    .leftJoin(
      schema.companies,
      eq(schema.companies.id, schema.employees.companyId)
    )
    .where(
      and(
        gte(schema.fingerReadings.date, from),
        lte(schema.fingerReadings.date, to),
        scope.readings,
        /* An OUT with no IN of either half is no longer a row of its own: it
           is the tail of a shift whose own row lives on the previous date. */
        or(
          isNotNull(schema.fingerReadings.firstInAt),
          isNotNull(schema.fingerReadings.firstInPmAt)
        )
      )
    );

  /*
   * The gate each person is judged against is their *own* shift's, taken from
   * the roster code on the row — unlike the FTW screen, which has no roster to
   * consult and has to infer a half-day from the upload time. Exact here, so
   * no inference is warranted.
   *
   * `null` when the roster says nothing: we genuinely cannot tell whether
   * 05:20 was late for that person, and answering "not late" would be a claim
   * rather than an absence of one.
   */
  const [dayGate, nightGate] = await Promise.all([
    fingerInDeadline("day"),
    fingerInDeadline("night"),
  ]);

  /*
   * IP → machine name. The whole registry is 58 rows, so it loads once and is
   * looked up in memory rather than joined per reading twice over.
   *
   * An address with no registered machine keeps showing as the address: it is
   * still where the tap happened, and blanking it would hide a machine someone
   * forgot to register rather than reporting one.
   */
  const machineByIp = new Map(
    (
      await db
        .select({
          ip: schema.fingerprintMachines.ip,
          name: schema.fingerprintMachines.name,
        })
        .from(schema.fingerprintMachines)
    ).map((m) => [m.ip, m.name])
  );
  const machineAt = (ip: string | null) =>
    ip ? (machineByIp.get(ip) ?? ip) : null;

  const lateness = (code: string | null, at: string | null): boolean | null => {
    if (!at || !code) return null;
    const gate = code === "N" ? nightGate : code === "D" ? dayGate : null;
    // Strictly at-or-after: the deadline is when the gate closes, not the last
    // moment through it — the same comparison the pass rule makes.
    return gate ? at.slice(11, 19) >= gate : null;
  };

  type Row = {
    nik: string;
    date: string;
    name: string | null;
    department: string | null;
    position: string | null;
    company: string | null;
    rosterCode: string | null;
    firstInAt: string | null;
    firstInIp: string | null;
    firstInMachine: string | null;
    late: boolean | null;
  };

  const rows = new Map<string, Row>();

  /*
   * Which of the two IN taps is *the* arrival is a question only the roster
   * answers, so it is answered here and once (`shiftIn`). With no roster we
   * cannot ask it — those rows fall back to whichever half was tapped, and
   * their `late` stays null, which is the same "we do not know" the verdict
   * already carried.
   */
  const arrival = (r: (typeof readings)[number], code: string | null) => {
    if (code === "D" || code === "N")
      return shiftIn(r, code === "N" ? "night" : "day")!;
    return r.firstInAt
      ? { firstInAt: r.firstInAt, firstInIp: r.firstInIp }
      : { firstInAt: r.firstInPmAt, firstInIp: r.firstInPmIp };
  };

  /* Every tap first — the machines are the ground truth about arrival. */
  for (const r of readings) {
    const key = `${r.nik} ${r.date}`;
    const rosterCode = rosterAt.get(key)?.code ?? null;
    const { firstInAt, firstInIp } = arrival(r, rosterCode);
    rows.set(key, {
      nik: r.nik,
      date: r.date,
      /* Fall back to the roster's copy of the name: the tap's join can miss
         only when the NIK is unknown here, and then the roster has none
         either — but keeping the order explicit costs nothing. */
      name: r.name ?? rosterAt.get(key)?.name ?? null,
      department: r.department ?? rosterAt.get(key)?.department ?? null,
      position: r.position ?? rosterAt.get(key)?.position ?? null,
      company: r.company ?? rosterAt.get(key)?.company ?? null,
      rosterCode,
      firstInAt,
      firstInIp,
      firstInMachine: machineAt(firstInIp),
      late: lateness(rosterCode, firstInAt),
    });
  }

  /* Then the scheduled shifts nobody tapped for. Only `D` and `N`: a rostered
     `OFF` with no tap is a person on leave behaving exactly as expected, and
     990 of those a day would bury the four that matter. */
  for (const r of roster) {
    if (r.code !== "D" && r.code !== "N") continue;
    const key = `${r.nik} ${r.date}`;
    if (rows.has(key)) continue;
    rows.set(key, {
      nik: r.nik,
      date: r.date,
      name: r.name,
      department: r.department,
      position: r.position,
      company: r.company,
      rosterCode: r.code,
      firstInAt: null,
      firstInIp: null,
      firstInMachine: null,
      late: null,
    });
  }

  return [...rows.values()].sort(
    (a, b) =>
      b.date.localeCompare(a.date) ||
      (a.firstInAt ?? "").localeCompare(b.firstInAt ?? "")
  );
}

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
          "content-type":
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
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
              "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet":
                { schema: { type: "string", format: "binary" } },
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
