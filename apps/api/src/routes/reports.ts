/**
 * The Report menu: five sheets about one shift and one about today, on screen
 * and as a workbook.
 *
 * Read-only by nature — every report is built from what the muster already
 * decided (`board-audit`, the board's empty seats, the readings) and nothing
 * here writes. The grant is `report: view`.
 *
 * **Scope is decided here, not by the query string.** A `dept` role (admin,
 * manajer) reads its own department whatever it asks for, and asking for
 * another — alone or beside its own — is a 403 rather than a silent swap, so a screen that drifted out of
 * step with the server fails loudly instead of printing the wrong sheet under
 * the right heading. A `self` role has no department to read a shift's worth of
 * other people through, so it reads nothing.
 */

import { asc, eq, inArray } from "drizzle-orm";
import { Elysia, t } from "elysia";
import {
  REPORT_KINDS,
  SHIFT_KIND_LABELS,
  type ReportKind,
  type SessionPrincipal,
  type ShiftKind,
} from "@universe/contracts";

import { requireAuth } from "../auth/macro";
import { departmentIdOfNik } from "../auth/scope";
import { db, schema } from "../db";
import { present } from "../list-filter";
import {
  loadInductionReport,
  loadReport,
  type ReportData,
} from "../report-data";
import { localDate } from "../scheduler";
import { anyOf, Uuid } from "./list-filter";
import { reportWorkbook } from "./report-export";
import {
  ErrorSchema,
  OptionalShiftQuerySchema,
  ShiftKindSchema,
} from "./schemas";

const DATE_PATTERN = "^\\d{4}-\\d{2}-\\d{2}$";
const XLSX_TYPE =
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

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

type Department = { id: string; name: string };

type DepartmentScope =
  | { kind: "ok"; department: Department | null }
  | { kind: "forbidden" }
  | { kind: "unknown" };

type DepartmentsScope =
  /** Null for the whole site; an empty list when every one was excluded. */
  | { kind: "ok"; departments: Department[] | null }
  | { kind: "forbidden" }
  | { kind: "unknown" };

const departmentColumns = {
  id: schema.departments.id,
  name: schema.departments.name,
};

async function departmentById(id: string): Promise<Department | null> {
  const [row] = await db
    .select(departmentColumns)
    .from(schema.departments)
    .where(eq(schema.departments.id, id))
    .limit(1);
  return row ?? null;
}

/** Every department, in the order the department filter offers them. */
async function allDepartments(): Promise<Department[]> {
  return db
    .select(departmentColumns)
    .from(schema.departments)
    .innerJoin(
      schema.companies,
      eq(schema.companies.id, schema.departments.companyId)
    )
    .orderBy(asc(schema.departments.name), asc(schema.companies.code));
}

/**
 * The departments a caller's report is narrowed to — never wider than theirs
 * (`docs/table-filter-api.md` §2.7).
 *
 * A site-wide role gets the ones asked for, in the order asked (the header
 * prints them in that order), less the ones refused; refusing alone names
 * every other department, so the header says what the report holds. An id
 * that names no department is a 422 either way. A `dept` role gets its own
 * department, or none when it refused it; asking for any other is a 403.
 */
export async function reportDepartments(
  principal: SessionPrincipal,
  requested: readonly string[] = [],
  refused: readonly string[] = []
): Promise<DepartmentsScope> {
  if (principal.kind !== "user") return { kind: "forbidden" };
  const wanted = [...new Set(present(requested))];
  const unwanted = new Set(present(refused));

  if (principal.scope === "all") {
    if (!wanted.length && !unwanted.size)
      return { kind: "ok", departments: null };
    const named = [...new Set([...wanted, ...unwanted])];
    const found = new Map(
      (
        await db
          .select(departmentColumns)
          .from(schema.departments)
          .where(inArray(schema.departments.id, named))
      ).map((d) => [d.id, d])
    );
    if (found.size < named.length) return { kind: "unknown" };
    const base = wanted.length
      ? wanted.map((id) => found.get(id)!)
      : await allDepartments();
    return {
      kind: "ok",
      departments: base.filter((d) => !unwanted.has(d.id)),
    };
  }

  /* `self`, or a `dept` account whose NIK names nobody: closed, the way
     `scopeWhere` fails for the same accounts. */
  if (principal.scope !== "dept" || !principal.nik)
    return { kind: "forbidden" };
  const own = await departmentIdOfNik(principal.nik);
  if (!own || wanted.some((id) => id !== own)) return { kind: "forbidden" };
  const department = await departmentById(own);
  if (!department) return { kind: "forbidden" };
  return { kind: "ok", departments: unwanted.has(own) ? [] : [department] };
}

/**
 * The one department a caller's view is narrowed to, by the same rule —
 * Peringkat Operator narrows by it (`routes/leaderboard.ts`).
 */
export async function reportDepartment(
  principal: SessionPrincipal,
  requested: string | undefined
): Promise<DepartmentScope> {
  const scope = await reportDepartments(
    principal,
    requested ? [requested] : []
  );
  if (scope.kind !== "ok") return scope;
  return { kind: "ok", department: scope.departments?.[0] ?? null };
}

/**
 * The departments a caller may narrow a report to — every one for a site-wide
 * role, their own for a `dept` role, none otherwise. Peringkat Operator's
 * filter offers the same list.
 */
export async function departmentsFor(
  principal: SessionPrincipal
): Promise<{ id: string; name: string; company: string }[]> {
  if (principal.kind !== "user") return [];
  const base = db
    .select({
      id: schema.departments.id,
      name: schema.departments.name,
      company: schema.companies.code,
    })
    .from(schema.departments)
    .innerJoin(
      schema.companies,
      eq(schema.companies.id, schema.departments.companyId)
    )
    .$dynamic();
  if (principal.scope === "all")
    return base.orderBy(
      asc(schema.departments.name),
      asc(schema.companies.code)
    );
  const scope = await reportDepartment(principal, undefined);
  if (scope.kind !== "ok" || !scope.department) return [];
  return base.where(eq(schema.departments.id, scope.department.id));
}

/*
 * Date and shift are optional on the wire because Induction Operators takes
 * neither; `resolveReport` requires both of every other report. Optional through
 * a plain union, never `t.UnionEnum`: that one injects "day" for a missing
 * shift, which once read an unasked-for shift as the day's.
 */
const ReportQuery = t.Object({
  date: t.Optional(t.String({ pattern: DATE_PATTERN })),
  shift: OptionalShiftQuerySchema,
  ...anyOf("department", Uuid),
  /** By id, never by name: a name may hold a comma (§2.7). */
  ...anyOf("position", Uuid),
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
});

const DepartmentSchema = t.Object({ id: t.String(), name: t.String() });

const PositionOptionSchema = t.Object({
  id: t.String(),
  name: t.String(),
  /** The position's own department, to tell two of one name apart. */
  department: t.String(),
});

const ReportSchema = t.Object({
  kind: t.UnionEnum(REPORT_KINDS),
  date: t.String(),
  /** Null for a report about the whole day (`REPORT_TODAY_ONLY`). */
  shift: t.Nullable(ShiftKindSchema),
  /** The departments the rows were narrowed to, in the order the header
   *  prints them; null for the whole site. */
  departments: t.Nullable(t.Array(DepartmentSchema)),
  /** Whether the board for this date and shift has been built yet. Always
   *  false for a report about the whole day, which reads no board. */
  boardGenerated: t.Boolean(),
  rows: t.Array(ReportRowSchema),
  /** The positions the report can be narrowed to, whatever is chosen now. */
  positions: t.Array(PositionOptionSchema),
});

type ReportQueryValue = {
  date?: string;
  shift?: ShiftKind;
  department?: string[];
  departmentNot?: string[];
  position?: string[];
  positionNot?: string[];
};

type Refusal = { code: string; message: string };

type ResolvedReport =
  | { kind: "refused"; status: 403 | 422; error: Refusal }
  | {
      kind: "ok";
      date: string;
      /** Null for a report about the whole day. */
      shift: ShiftKind | null;
      departments: Department[] | null;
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
  principal: SessionPrincipal
): Promise<ResolvedReport> {
  const scope = await reportDepartments(
    principal,
    query.department,
    query.departmentNot
  );
  if (scope.kind === "forbidden") return refuse(403, forbidden);
  if (scope.kind === "unknown") return refuse(422, unknownDepartment);
  const departments = scope.departments;
  const departmentIds = departments?.map((d) => d.id) ?? null;

  if (kind === "induction-operators") {
    const today = localDate(new Date());
    if (query.date && query.date !== today) return refuse(422, todayOnly);
    const data = await loadInductionReport(today, departmentIds);
    return { kind: "ok", date: today, shift: null, departments, data };
  }

  const { date, shift } = query;
  if (!date) return refuse(422, missingDate);
  if (!shift) return refuse(422, missingShift);
  const data = await loadReport(kind, date, shift, departmentIds, {
    anyOf: query.position ?? [],
    noneOf: query.positionNot ?? [],
  });
  if (data.kind === "no-deadline") return refuse(422, noDeadline(shift));
  return { kind: "ok", date, shift, departments, data };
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
      const report = await resolveReport(params.kind, query, principal);
      if (report.kind === "refused")
        return report.status === 403
          ? status(403, report.error)
          : status(422, report.error);

      return {
        kind: params.kind,
        date: report.date,
        shift: report.shift,
        departments: report.departments,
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

  /** The same report as the site's template workbook. */
  .get(
    "/:kind/export",
    async ({ params, query, principal, status }) => {
      const report = await resolveReport(params.kind, query, principal);
      if (report.kind === "refused")
        return report.status === 403
          ? status(403, report.error)
          : status(422, report.error);

      const buffer = await reportWorkbook({
        kind: params.kind,
        date: report.date,
        shift: report.shift,
        /* Every name, in the header's order (owner, 2026-12-01). */
        department: report.departments?.map((d) => d.name).join(", ") ?? null,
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
      query: ReportQuery,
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
            description:
              "Bad query, no deadline for the shift, or another day asked of a today-only report",
          },
        },
      },
    }
  );
