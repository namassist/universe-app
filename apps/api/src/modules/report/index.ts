/**
 * The Report menu: five sheets about one shift and one about today, on screen
 * and as a workbook.
 *
 * Read-only by nature — every report is built from what the muster already
 * decided (`board-audit`, the board's empty seats, the readings) and nothing
 * here writes. The grant is `report: view`.
 *
 * **Scope is decided by the caller's role, not by the query string.** A `dept` role (admin,
 * manajer) reads its own department whatever it asks for, and asking for
 * another is a 403 rather than a silent swap, so a screen that drifted out of
 * step with the server fails loudly instead of printing the wrong sheet under
 * the right heading. A `self` role has no department to read a shift's worth of
 * other people through, so it reads nothing.
 */

import { Elysia, t } from "elysia";
import {
  DEFAULT_PAGE_SIZE,
  MAX_PAGE,
  REPORT_KINDS,
  SHIFT_KIND_LABELS,
  type ReportKind,
  type SessionPrincipal,
  type ShiftKind,
} from "@universe/contracts";

import { requireAuth } from "../../plugins/auth";
import {
  departmentsFor,
  departmentsLabel,
  oneDepartment,
  reportDepartment,
  reportDepartments,
  type DepartmentsScope,
} from "./service";
import {
  loadInductionReport,
  loadReport,
  positionIdsByNik,
  positionRegister,
  type ReportData,
} from "./data";
import { localDate } from "../muster/service";
import { reportWorkbook } from "./export";
import { listDayAndShift, listDepartments, listPosition } from "./list-query";
import { narrowToPositionIds, positionNote, searchRows } from "./rows";
import { pageFields } from "../../libs/page";
import {
  ErrorSchema,
  OptionalShiftQuerySchema,
  ShiftKindSchema,
} from "../../libs/schemas";
import { XLSX_TYPE } from "../../libs/mime";

const DATE_PATTERN = "^\\d{4}-\\d{2}-\\d{2}$";

const forbidden = { code: "forbidden", message: "Akses ditolak" };
const unknownDepartment = {
  code: "department_not_found",
  message: "Departemen tidak ditemukan",
};
const noDeadline = (shift: ShiftKind) => ({
  code: "no_deadline",
  message: `Tahap batas untuk shift ${SHIFT_KIND_LABELS[shift].toLowerCase()} tidak aktif — atur dulu di menu Timeline`,
});
const todayOnly = {
  code: "today_only",
  message: "Laporan ini hanya untuk hari ini",
};
const missingDate = { code: "missing_date", message: "Tanggal wajib diisi" };
const missingShift = { code: "missing_shift", message: "Shift wajib diisi" };

/*
 * Date and shift are optional on the wire because Induction Operators takes
 * neither; `resolveReport` requires both of every other report. Optional through
 * a plain union, never `t.UnionEnum`: that one injects "day" for a missing
 * shift, which once read an unasked-for shift as the day's.
 */
const ReportQuery = t.Object({
  date: t.Optional(t.String({ pattern: DATE_PATTERN })),
  shift: OptionalShiftQuerySchema,
  department: t.Optional(t.String({ format: "uuid" })),
  /** One position, as the report spells it (owner, 2026-10-11). */
  position: t.Optional(t.String({ minLength: 1, maxLength: 200 })),
});

const ReportParams = t.Object({ kind: t.UnionEnum(REPORT_KINDS) });

const cell = t.Optional(t.String());
const ReportRowSchema = t.Object({
  unit: cell,
  simperCode: cell,
  fleet: cell,
  bus: cell,
  location: cell,
  nik: cell,
  name: cell,
  roster: cell,
  position: cell,
  department: cell,
  simperMatrix: cell,
  saveraStatus: cell,
  jamIn: cell,
  sleepStatus: cell,
  remarks: cell,
  /** Operator No FTW only: savera's decision as sent, null with no reading. */
  ftwDecision: t.Optional(t.Nullable(t.String())),
});

const DepartmentSchema = t.Object({ id: t.String(), name: t.String() });

const ReportSchema = t.Object({
  kind: t.UnionEnum(REPORT_KINDS),
  date: t.String(),
  /** Null for a report about the whole day (`REPORT_TODAY_ONLY`). */
  shift: t.Nullable(ShiftKindSchema),
  /** The department the rows were narrowed to; null for the whole site. */
  department: t.Nullable(DepartmentSchema),
  /** Whether the board for this date and shift has been built yet. Always
   *  false for a report about the whole day, which reads no board. */
  boardGenerated: t.Boolean(),
  rows: t.Array(ReportRowSchema),
  /** The positions the report can be narrowed to, whatever is chosen now. */
  positions: t.Array(t.String()),
});

/*
 * The web's list and its export (#214): Tanggal, Shift and Departemen in the
 * filter grammar, read by `list-query.ts`, so they are plain strings here and a
 * malformed one is its default rather than a 422.
 */
const WebReportQuery = {
  date: t.Optional(t.String()),
  shift: t.Optional(t.String()),
  department: t.Optional(t.String()),
  position: t.Optional(t.String()),
  q: t.Optional(t.String()),
};

const PositionSchema = t.Object({ id: t.String(), name: t.String() });

const ReportPageSchema = t.Object({
  kind: t.UnionEnum(REPORT_KINDS),
  /** The day the rows are for, `today` and `yesterday` resolved. */
  date: t.String(),
  /** `now` resolved; null for a report about the whole day. */
  shift: t.Nullable(ShiftKindSchema),
  boardGenerated: t.Boolean(),
  rows: t.Array(ReportRowSchema),
  /** Posisi's choices: what the sheet holds, before Posisi narrows it. */
  positions: t.Array(PositionSchema),
  /** The positions `position` names, whether the sheet holds them or not. */
  chosenPositions: t.Array(PositionSchema),
  ...pageFields(),
});

type WebReportQueryValue = {
  date?: string;
  shift?: string;
  department?: string;
  position?: string;
  q?: string;
};

/** What a report is asked for, departments aside: those are the scope's. */
type ReportQueryValue = {
  date?: string;
  shift?: ShiftKind;
  position?: string;
};

type Refusal = { code: string; message: string };

type ResolvedReport =
  | { kind: "refused"; status: 403 | 422; error: Refusal }
  | {
      kind: "ok";
      date: string;
      /** Null for a report about the whole day. */
      shift: ShiftKind | null;
      departments: Extract<DepartmentsScope, { kind: "ok" }>;
      data: Extract<ReportData, { kind: "ok" }>;
    };

const refuse = (status: 403 | 422, error: Refusal): ResolvedReport => ({
  kind: "refused",
  status,
  error,
});

/**
 * One report's rows, or why not — the same answer for the screen and the
 * workbook.
 *
 * Scope first, so a caller with no right to the report learns nothing more
 * from it than that. Then the day: Induction Operators (`REPORT_TODAY_ONLY`)
 * is today by the server's clock, the one its holds are written by, and
 * asking it for another day is refused rather than answered with today under
 * the wrong heading. Every other report needs its date and shift said
 * outright.
 */
async function resolveReport(
  kind: ReportKind,
  query: ReportQueryValue,
  departments: DepartmentsScope
): Promise<ResolvedReport> {
  if (departments.kind === "forbidden") return refuse(403, forbidden);
  if (departments.kind === "unknown") return refuse(422, unknownDepartment);

  if (kind === "induction-operators") {
    const today = localDate(new Date());
    if (query.date && query.date !== today) return refuse(422, todayOnly);
    const data = await loadInductionReport(today, departments.ids);
    return { kind: "ok", date: today, shift: null, departments, data };
  }

  const { date, shift } = query;
  if (!date) return refuse(422, missingDate);
  if (!shift) return refuse(422, missingShift);
  const data = await loadReport(
    kind,
    date,
    shift,
    departments.ids,
    query.position ?? null
  );
  if (data.kind === "no-deadline") return refuse(422, noDeadline(shift));
  return { kind: "ok", date, shift, departments, data };
}

/**
 * The report the web's list and export ask for: the same resolver as the
 * phone's, so the three cannot name a different outcome for one operator.
 */
async function resolveWebReport(
  kind: ReportKind,
  query: WebReportQueryValue,
  principal: SessionPrincipal
) {
  const report = await resolveReport(
    kind,
    listDayAndShift(kind, query, new Date()),
    await reportDepartments(principal, listDepartments(kind, query))
  );
  if (report.kind === "refused") return report;

  const position = listPosition(kind, query);
  const [register, positionIds] = await Promise.all([
    positionRegister(),
    positionIdsByNik(report.data.rows),
  ]);
  const narrowed = narrowToPositionIds(
    report.data.rows,
    positionIds,
    position,
    register
  );
  /* An id is no way to read the register: a scoped caller is told the names of
     their own department's positions, and of those the sheet holds. */
  const siteWide = principal.kind === "user" && principal.scope === "all";
  const held = new Set(narrowed.choices.map((c) => c.id));
  const chosen = (position?.values ?? []).flatMap((id) => {
    const known = register.get(id);
    const told =
      known &&
      (siteWide ||
        held.has(id) ||
        report.departments.ids?.includes(known.departmentId));
    return told ? [{ id, name: known.name }] : [];
  });
  const note =
    position &&
    positionNote(
      position.operator,
      chosen.map((p) => p.name)
    );
  /* Posisi's choices are read above, so neither it nor the search thins them. */
  const rows = searchRows(narrowed.rows, query.q?.trim() ?? "");
  return {
    ...report,
    data: { ...report.data, rows },
    choices: narrowed.choices,
    chosen,
    positionNote: note,
  };
}

export const reportRoutes = new Elysia({ prefix: "/reports", tags: ["report"] })
  .use(requireAuth)

  /**
   * The departments this caller may narrow a report to. Served here rather
   * than read from the master catalogue, whose grant admin and manajer do not
   * hold — and a list offering departments the report would then refuse is a
   * filter that only ever produces a 403.
   */
  .get("/departments", ({ principal }) => departmentsFor(principal), {
    auth: { menu: "report", mode: "view" },
    response: {
      200: t.Array(
        t.Object({ id: t.String(), name: t.String(), company: t.String() })
      ),
      401: ErrorSchema,
      403: ErrorSchema,
    },
    detail: { summary: "Departments this caller may narrow a report to" },
  })

  .get(
    "/:kind",
    async ({ params, query, principal, status }) => {
      const report = await resolveReport(
        params.kind,
        query,
        oneDepartment(await reportDepartment(principal, query.department))
      );
      if (report.kind === "refused")
        return report.status === 403
          ? status(403, report.error)
          : status(422, report.error);

      return {
        kind: params.kind,
        date: report.date,
        shift: report.shift,
        department: report.departments.named[0] ?? null,
        boardGenerated: report.data.boardGenerated,
        rows: report.data.rows,
        positions: report.data.positions,
      };
    },
    {
      auth: { menu: "report", mode: "view" },
      params: ReportParams,
      query: ReportQuery,
      response: {
        200: ReportSchema,
        401: ErrorSchema,
        403: ErrorSchema,
        422: ErrorSchema,
      },
      detail: {
        summary: "One report for a date and shift, or for today as a whole",
      },
    }
  )

  /* The web's read: one page of the same rows. The phone keeps `/:kind`
     (ADR-0012, amendment of 2026-12-16). */
  .get(
    "/:kind/list",
    async ({ params, query, principal, status }) => {
      const report = await resolveWebReport(params.kind, query, principal);
      if (report.kind === "refused")
        return report.status === 403
          ? status(403, report.error)
          : status(422, report.error);

      const page = Math.min(query.page ?? 1, MAX_PAGE);
      const pageSize = query.pageSize ?? DEFAULT_PAGE_SIZE;
      const { rows } = report.data;
      return {
        kind: params.kind,
        date: report.date,
        shift: report.shift,
        boardGenerated: report.data.boardGenerated,
        rows: rows.slice((page - 1) * pageSize, page * pageSize),
        positions: report.choices,
        chosenPositions: report.chosen,
        total: rows.length,
        page,
        pageSize,
      };
    },
    {
      auth: { menu: "report", mode: "view" },
      params: ReportParams,
      query: t.Object({
        ...WebReportQuery,
        page: t.Optional(t.Integer({ minimum: 1 })),
        pageSize: t.Optional(t.Integer({ minimum: 1, maximum: 100 })),
      }),
      response: {
        200: ReportPageSchema,
        401: ErrorSchema,
        403: ErrorSchema,
        422: ErrorSchema,
      },
      detail: {
        summary: "A page of one report",
        description:
          "Paged (ADR-0012): no unbounded mode; a page past the end has no rows and the true total. `date` is Tanggal (`today`, `yesterday` or `on.<day>`; default `today`, by the site's clock) and `shift` is `in.day`, `in.night` or `in.now`, the desk shift (day before noon, night from noon) and the default; anything else reads as the default. A report about the whole day ignores both and answers `shift: null`. `department` is `in.<id>,…` or `notin.<id>,…`, several ids; the reports about people narrow by the operator's department, Equipment No Operator by the unit's, and a unit with no department is listed only when the parameter is absent. A department-scoped caller is narrowed to their own without it, and naming any other department, under `in` or `notin`, is a 403. An id that names no department is a 422 (`department_not_found`). `position` is `in.<id>,…` or `notin.<id>,…` over the register's position ids; a unit has no position, so Equipment No Operator ignores it. `positions` are the ones the sheet holds for the date, shift and department, whatever `position` says, and `chosenPositions` names those `position` asks for. `q` searches, contains and case aside: name and NIK on the reports about people, the unit code on Equipment No Operator, all three on Final Validation; `total` counts what matched. `date` and `shift` in the response are the resolved ones.",
      },
    }
  )

  /** The same report as the site's template workbook, every matching row. */
  .get(
    "/:kind/export",
    async ({ params, query, principal, status }) => {
      const report = await resolveWebReport(params.kind, query, principal);
      if (report.kind === "refused")
        return report.status === 403
          ? status(403, report.error)
          : status(422, report.error);

      const q = query.q?.trim();
      const buffer = await reportWorkbook({
        kind: params.kind,
        date: report.date,
        shift: report.shift,
        department: departmentsLabel(report.departments),
        positionNote: report.positionNote,
        searchNote: q ? `Pencarian: "${q}"` : undefined,
        rows: report.data.rows,
      });
      const shiftPart = report.shift
        ? `-${SHIFT_KIND_LABELS[report.shift].toLowerCase()}`
        : "";
      const name = `${params.kind}-${report.date}${shiftPart}.xlsx`;
      return new Response(new Uint8Array(buffer), {
        headers: {
          "content-type": XLSX_TYPE,
          "content-disposition": `attachment; filename="${name}"`,
        },
      });
    },
    {
      auth: { menu: "report", mode: "view" },
      params: ReportParams,
      query: t.Object(WebReportQuery),
      detail: {
        summary: "One report as an .xlsx in the site's template layout",
        responses: {
          200: {
            description: "The report's workbook",
            content: {
              [XLSX_TYPE]: { schema: { type: "string", format: "binary" } },
            },
          },
          401: { description: "No session" },
          403: { description: "No grant on report, or outside the scope" },
          422: {
            description: "Bad query or no deadline for the shift",
          },
        },
      },
    }
  );
