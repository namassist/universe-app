/**
 * Peringkat Operator: a period of settled points — a week, a month or a range
 * the caller picks — per unit type or for all of them, ranked.
 *
 * Read-only — the ledger is written by the scheduler as each shift closes
 * (`modules/points/service.ts`) and nothing here scores anything. The grant is
 * `leaderboard: view`.
 *
 * Departments define the leaderboard: the ledger rows are those of the chosen
 * departments, and operators are ranked among them (ADR-0013, amendment of
 * 2026-12-17). The department is the one copied onto each ledger row when the
 * shift settled, so a past period does not move when somebody changes
 * department, and somebody who moved mid-period is on each department's
 * leaderboard with that department's shifts.
 *
 * Scope is the Report menu's rule (`reportDepartments`): a `dept` role reads
 * its own department, naming any other under `in` or `notin` is a 403, and a
 * `self` role reads nothing.
 *
 * A shift with no unit to its name — a spare stood down or not ready, with no
 * standing unit — is stored untyped, and a type's board counts it for the type
 * that person operated most in the period (ties: the one operated last). Left
 * off every type's board, a spare's stand-downs would count on the All board
 * only while a PLAN holder's every shift lands on one: on September's boards
 * that was 439 stand-downs. Somebody who operated nothing in the period
 * counts on the All board only.
 *
 * A row's points, counts and penalty are the board's: on a type's board, that
 * type's shifts. Its rostered shifts, attendance, sleep and streak are the
 * person's, whatever they drove: the operation ratio (operated ÷ rostered
 * shifts) on a type's board is the share of their whole roster spent on that
 * type, and a streak is one run per person.
 *
 * One page at a time (ADR-0012): every row is ranked, `podium` is the first
 * three of them, then `q` narrows, `total` counts what is left and the page is
 * cut. A rank and the podium belong to the whole leaderboard, never to the
 * search or the page.
 *
 * The order is `rankLeaderboard`'s. Who owes an FTW is the register's answer
 * today, not the ledger's: somebody who owes none has no sleep figure here,
 * so the figure shown is the figure ranked.
 */

import {
  and,
  asc,
  desc,
  eq,
  gte,
  inArray,
  isNotNull,
  lt,
  sql,
  type AnyColumn,
  type SQL,
} from "drizzle-orm";
import { Elysia, t } from "elysia";
import {
  DEFAULT_PAGE_SIZE,
  LEADERBOARD_FILTER_SPEC,
  LEADERBOARD_MAX_DAYS,
  MAX_PAGE,
  parseFilters,
} from "@universe/contracts";

import { requireAuth } from "../../plugins/auth";
import { db, schema } from "../../db/index";
import {
  monthOf,
  periodRange,
  rankLeaderboard,
  searchLeaderboard,
} from "./leaderboard";
import { localDate } from "../muster/service";
import { ftwObligedWhere } from "../readiness/service";
import {
  OperatorBreakdownSchema,
  operatorBreakdown,
} from "./operator-breakdown";
import {
  departmentsFor,
  reportDepartments,
  type DepartmentFilter,
} from "../report/service";
import { pageFields } from "../../libs/page";
import { ErrorSchema } from "../../libs/schemas";
import { isUuid } from "../../libs/uuid";

const forbidden = { code: "forbidden", message: "Akses ditolak" };
const unknownDepartment = {
  code: "department_not_found",
  message: "Departemen tidak ditemukan",
};
const badPeriod = { code: "bad_period", message: "Periode tidak valid" };
const periodTooLong = {
  code: "period_too_long",
  message: `Periode paling lama ${LEADERBOARD_MAX_DAYS} hari`,
};

/** No year 0, which Postgres has no date for. */
const DATE = t.String({ pattern: "^[1-9]\\d{3}-\\d{2}-\\d{2}$" });

const LeaderboardQuery = t.Object({
  /** First and last day, both counted; both or neither. Neither reads the
      current month by the server's clock. */
  from: t.Optional(DATE),
  to: t.Optional(DATE),
  /** One unit type's board; every type summed when absent. */
  unitType: t.Optional(t.String({ format: "uuid" })),
  /** `in.<id>,…` or `notin.<id>,…` (ADR-0013); anything else is ignored. */
  department: t.Optional(t.String()),
});

/** The departments a query names; none where it names none it can be read by. */
function askedDepartments(
  raw: string | undefined
): DepartmentFilter | undefined {
  const { department } = parseFilters(LEADERBOARD_FILTER_SPEC, () => raw);
  return department?.type === "choice"
    ? { ids: department.values, negate: department.operator === "notin" }
    : undefined;
}

/** The leaderboard's own query: Rincian Poin's, and one page of the rows. */
const LeaderboardPageQuery = t.Object({
  ...LeaderboardQuery.properties,
  /** A value that is no id is ignored: every type. */
  unitType: t.Optional(t.String()),
  /** A name in any case, or a run of NIK digits. */
  q: t.Optional(t.String()),
  page: t.Optional(t.Integer({ minimum: 1 })),
  pageSize: t.Optional(t.Integer({ minimum: 1, maximum: 100 })),
});

const Named = t.Object({ id: t.String(), name: t.String() });

const LeaderboardRowSchema = t.Object({
  rank: t.Number(),
  employeeId: t.String(),
  nik: t.String(),
  name: t.String(),
  /** The department of their last shift in the period. */
  department: t.Nullable(t.String()),
  photoFileName: t.Nullable(t.String()),
  total: t.Number(),
  /** Rostered shifts on the ledger, counted or not, on any type. */
  shifts: t.Number(),
  operated: t.Number(),
  stoodDown: t.Number(),
  notReady: t.Number(),
  /** The points lost, as a negative number; 0 with none. */
  penalty: t.Number(),
  /** The run their last shift in the period ended on. */
  streak: t.Number(),
  /** Shifts they tapped in for, on time or late. */
  attended: t.Number(),
  /** Owes a fit-to-work filing, as the register has it today. */
  ftwObliged: t.Boolean(),
  /** Over the shifts with a reading; null with none, and for somebody who
      owes no FTW. */
  sleepAvgMinutes: t.Nullable(t.Number()),
  /** Units operated on this board, most shifts first. */
  units: t.Array(t.Object({ code: t.String(), shifts: t.Number() })),
});

const LeaderboardSchema = t.Object({
  from: t.String(),
  to: t.String(),
  /** The type the rows were summed for, whether or not anybody in scope has
      points on it; null for every type. */
  unitType: t.Nullable(Named),
  /** The types anybody in scope earned points on in the period — the tabs. */
  unitTypes: t.Array(Named),
  /** The first three ranked rows, whatever the search and the page. */
  podium: t.Array(LeaderboardRowSchema),
  rows: t.Array(LeaderboardRowSchema),
  ...pageFields(),
});

const p = schema.operatorPoints;
const count = (outcome: string) =>
  sql<number>`(count(*) filter (where ${p.outcome} = ${outcome}))::int`;
const sum = (column: AnyColumn) =>
  sql<number>`coalesce(sum(${column}), 0)::int`;

/** The board's own sums: on a type's board, only shifts credited to it. */
function boardTallies(inScope: SQL | undefined, unitType: string | null) {
  /* Each person's most-operated type in the period, in scope: operated
     shifts only, so not being ready against a planned unit does not make
     that unit's type their home. */
  const typed = db.$with("typed").as(
    db
      .select({
        employeeId: p.employeeId,
        unitTypeId: p.unitTypeId,
        shifts: sql<number>`count(*)`.as("shifts"),
        last: sql<string>`max(${p.date})`.as("last"),
      })
      .from(p)
      .where(and(inScope, eq(p.outcome, "operated"), isNotNull(p.unitTypeId)))
      .groupBy(p.employeeId, p.unitTypeId)
  );
  const home = db.$with("home").as(
    db
      .selectDistinctOn([typed.employeeId], {
        employeeId: typed.employeeId,
        unitTypeId: sql<string>`${typed.unitTypeId}`.as("home_type_id"),
      })
      .from(typed)
      .orderBy(
        typed.employeeId,
        desc(typed.shifts),
        desc(typed.last),
        asc(typed.unitTypeId)
      )
  );
  return db
    .with(typed, home)
    .select({
      employeeId: p.employeeId,
      total: sum(p.total),
      operated: count("operated"),
      stoodDown: count("stood-down"),
      notReady: count("not-ready"),
      penalty: sql<number>`coalesce(sum(${p.total}) filter (where ${p.total} < 0), 0)::int`,
    })
    .from(p)
    .leftJoin(home, eq(home.employeeId, p.employeeId))
    .where(
      and(
        inScope,
        unitType
          ? sql`coalesce(${p.unitTypeId}, ${home.unitTypeId}) = ${unitType}`
          : undefined
      )
    )
    .groupBy(p.employeeId);
}

/** The person's own figures over every shift in scope, on any type. */
function personTallies(inScope: SQL | undefined) {
  return db
    .select({
      employeeId: p.employeeId,
      shifts: sql<number>`count(*)::int`,
      attended: sql<number>`(count(*) filter (where ${p.attended}))::int`,
      sleepAvgMinutes: sql<number | null>`round(avg(${p.sleepMinutes}))::int`,
    })
    .from(p)
    .where(inScope)
    .groupBy(p.employeeId);
}

/** Each person's last shift in the period: the streak it ended on, and the
    NIK, name and department as they then stood. */
function lastShifts(inScope: SQL | undefined) {
  return db
    .selectDistinctOn([p.employeeId], {
      employeeId: p.employeeId,
      nik: p.nik,
      name: p.name,
      streak: p.streak,
      department: schema.departments.name,
      photoFileName: schema.employees.photoFileName,
    })
    .from(p)
    .leftJoin(schema.departments, eq(schema.departments.id, p.departmentId))
    .leftJoin(schema.employees, eq(schema.employees.id, p.employeeId))
    .where(inScope)
    .orderBy(p.employeeId, desc(p.date), desc(p.shift));
}

/** The units each person operated, on this board's type, most shifts first. */
function operatedUnits(inScope: SQL | undefined, unitType: string | null) {
  const shifts = sql<number>`count(*)::int`;
  return db
    .select({
      employeeId: p.employeeId,
      code: sql<string>`${p.unitCode}`,
      shifts,
    })
    .from(p)
    .where(
      and(
        inScope,
        eq(p.outcome, "operated"),
        isNotNull(p.unitCode),
        unitType ? eq(p.unitTypeId, unitType) : undefined
      )
    )
    .groupBy(p.employeeId, p.unitCode)
    .orderBy(p.employeeId, desc(shifts), asc(p.unitCode));
}

/** Of the people with a shift in scope, the ones who owe an FTW. */
function obligedPeople(inScope: SQL | undefined) {
  return db
    .select({ employeeId: schema.employees.id })
    .from(schema.employees)
    .where(
      and(
        inArray(
          schema.employees.id,
          db.select({ id: p.employeeId }).from(p).where(inScope)
        ),
        ftwObligedWhere
      )
    );
}

async function boardRows(inScope: SQL | undefined, unitType: string | null) {
  const [board, people, last, units, obliged] = await Promise.all([
    boardTallies(inScope, unitType),
    personTallies(inScope),
    lastShifts(inScope),
    operatedUnits(inScope, unitType),
    obligedPeople(inScope),
  ]);
  const owesFtw = new Set(obliged.map((r) => r.employeeId));
  const person = new Map(people.map((r) => [r.employeeId, r]));
  const latest = new Map(last.map((r) => [r.employeeId, r]));
  const unitsOf = new Map<string, { code: string; shifts: number }[]>();
  for (const { employeeId, code, shifts } of units)
    unitsOf.set(employeeId, [
      ...(unitsOf.get(employeeId) ?? []),
      { code, shifts },
    ]);
  /* The reads are not one snapshot: a shift settled between them can
     put somebody on the board before their last shift is read. Such a row is
     left for the next read rather than half-filled. */
  return board.flatMap((b) => {
    const shift = latest.get(b.employeeId);
    const own = person.get(b.employeeId);
    if (!shift || !own) return [];
    const ftwObliged = owesFtw.has(b.employeeId);
    return [
      {
        ...b,
        nik: shift.nik,
        name: shift.name,
        department: shift.department,
        photoFileName: shift.photoFileName,
        streak: shift.streak,
        shifts: own.shifts,
        attended: own.attended,
        ftwObliged,
        sleepAvgMinutes: ftwObliged ? own.sleepAvgMinutes : null,
        units: unitsOf.get(b.employeeId) ?? [],
      },
    ];
  });
}

async function unitTypeNamed(id: string) {
  const [row] = await db
    .select({ id: schema.unitTypes.id, name: schema.unitTypes.name })
    .from(schema.unitTypes)
    .where(eq(schema.unitTypes.id, id));
  return row;
}

/**
 * The period a query asks for: both ends or neither, neither being the
 * current month by the server's clock. The board and the breakdown refuse the
 * same spans.
 */
function readPeriod(query: { from?: string; to?: string }) {
  if ((query.from === undefined) !== (query.to === undefined))
    return { kind: "error" as const, error: badPeriod };
  const thisMonth = monthOf(localDate(new Date()));
  const period = periodRange(
    query.from ?? thisMonth.from,
    query.to ?? thisMonth.to
  );
  if (period.kind === "ok") return period;
  return {
    kind: "error" as const,
    error: period.kind === "too-long" ? periodTooLong : badPeriod,
  };
}

const operatorNotFound = {
  code: "operator_not_found",
  message: "Operator tidak punya poin pada periode ini",
};
const unknownUnitType = {
  code: "unit_type_not_found",
  message: "Jenis unit tidak ditemukan",
};

export const leaderboardRoutes = new Elysia({
  prefix: "/leaderboard",
  tags: ["leaderboard"],
})
  .use(requireAuth)

  /** The departments this caller may narrow the board to — the reports' list,
      under this menu's own grant. */
  .get("/departments", ({ principal }) => departmentsFor(principal), {
    auth: { menu: "leaderboard", mode: "view" },
    response: {
      200: t.Array(
        t.Object({ id: t.String(), name: t.String(), company: t.String() })
      ),
      401: ErrorSchema,
      403: ErrorSchema,
    },
    detail: { summary: "Departments this caller may narrow the board to" },
  })

  .get(
    "/",
    async ({ query, principal, status }) => {
      const scope = await reportDepartments(
        principal,
        askedDepartments(query.department)
      );
      if (scope.kind === "forbidden") return status(403, forbidden);
      if (scope.kind === "unknown") return status(422, unknownDepartment);

      const period = readPeriod(query);
      if (period.kind !== "ok") return status(422, period.error);

      const inScope = and(
        gte(p.date, period.from),
        lt(p.date, period.toExclusive),
        scope.ids ? inArray(p.departmentId, scope.ids) : undefined
      );
      const asked =
        query.unitType && isUuid(query.unitType) ? query.unitType : null;
      const unitType = asked ? await unitTypeNamed(asked) : null;
      if (unitType === undefined) return status(422, unknownUnitType);

      const [unitTypes, rows] = await Promise.all([
        db
          .selectDistinct({
            id: schema.unitTypes.id,
            name: schema.unitTypes.name,
          })
          .from(p)
          .innerJoin(schema.unitTypes, eq(schema.unitTypes.id, p.unitTypeId))
          .where(inScope)
          .orderBy(asc(schema.unitTypes.name)),
        boardRows(inScope, unitType?.id ?? null),
      ]);

      const ranked = rankLeaderboard(rows);
      const found = searchLeaderboard(ranked, query.q ?? "");
      const page = Math.min(query.page ?? 1, MAX_PAGE);
      const pageSize = query.pageSize ?? DEFAULT_PAGE_SIZE;
      return {
        from: period.from,
        to: period.to,
        unitType,
        unitTypes,
        podium: ranked.slice(0, 3),
        rows: found.slice((page - 1) * pageSize, page * pageSize),
        total: found.length,
        page,
        pageSize,
      };
    },
    {
      auth: { menu: "leaderboard", mode: "view" },
      query: LeaderboardPageQuery,
      response: {
        200: LeaderboardSchema,
        401: ErrorSchema,
        403: ErrorSchema,
        422: ErrorSchema,
      },
      detail: {
        summary: "A page of a period of operator points, ranked",
        description:
          "Paged (ADR-0012): no unbounded mode; a page past the end has no rows and the true total. Every row is ranked before `q` (a name in any case, or a run of NIK digits) narrows and the page is cut, so a rank never moves with either, and `podium` is the first three ranked rows whatever `q` and `page`. `total` counts what matched. `from` and `to` are both or neither, neither being the current month. `unitType` is a unit type's id: one that names none is a 422 (`unit_type_not_found`), a value that is not a uuid is ignored, and the response names it even when nobody in scope has points on it. `unitTypes` are the types that have points in scope in the period. `department` is `in.<id>,…` or `notin.<id>,…`, several ids, and defines the leaderboard: every figure is summed over the ledger rows of those departments (as copied when each shift settled) and ranked among them; anything else reads as no filter. A department-scoped caller is narrowed to their own without it, and naming any other department, under `in` or `notin`, is a 403; a `self` role is refused. An id that names no department is a 422 (`department_not_found`), and a 403 for a scoped role.",
      },
    }
  )

  /** One operator's period, shift by shift: what the board's points are
      made of. The board's departments, period and unit type; somebody with no
      settled shift in scope is not found, which is also what another
      department's operator is to a department-scoped role. */
  .get(
    "/operators/:employeeId",
    async ({ params, query, principal, status }) => {
      const scope = await reportDepartments(
        principal,
        askedDepartments(query.department)
      );
      if (scope.kind === "forbidden") return status(403, forbidden);
      if (scope.kind === "unknown") return status(422, unknownDepartment);
      /* The schema's uuid format also admits `urn:uuid:…`, which Postgres
         cannot cast: such an id names nobody, and no unit type. */
      if (!isUuid(params.employeeId)) return status(404, operatorNotFound);
      if (query.unitType !== undefined && !isUuid(query.unitType))
        return status(422, unknownUnitType);

      const period = readPeriod(query);
      if (period.kind !== "ok") return status(422, period.error);

      const result = await operatorBreakdown({
        employeeId: params.employeeId,
        period,
        departments: scope.ids,
        unitType: query.unitType ?? null,
        today: localDate(new Date()),
      });
      if (result.kind === "not-found") return status(404, operatorNotFound);
      if (result.kind === "unknown-unit-type")
        return status(422, unknownUnitType);
      return result.body;
    },
    {
      auth: { menu: "leaderboard", mode: "view" },
      params: t.Object({ employeeId: t.String({ format: "uuid" }) }),
      query: LeaderboardQuery,
      response: {
        200: OperatorBreakdownSchema,
        401: ErrorSchema,
        403: ErrorSchema,
        404: ErrorSchema,
        422: ErrorSchema,
      },
      detail: {
        summary: "One operator's points for a period, shift by shift",
        description:
          "`from`, `to`, `unitType` and `department` as the leaderboard takes them, under the same scope, 403 and 422s, so `total` is that leaderboard's row for the operator. Ledger lines and roster days are those of the chosen departments; when the operator's department today is not one of them, roster days stop at their last shift settled in them. Not paged. Somebody with no settled shift in scope is a 404.",
      },
    }
  );
