/**
 * The Attendance list's one query (spec #183, ticket #184).
 *
 * The page, its total, `present`, the export and the empty state's total are
 * one SQL statement over two sources joined with `UNION ALL`: the range's
 * readings with an IN tap, and the no-shows (people rostered `D` or `N` in the
 * roster in force with no IN tap for that shift). The arrival tap, the late
 * flag against the shift's `finger-in` deadline, the status and its rank are
 * SQL expressions over that union, so search, filters, order, `LIMIT`/`OFFSET`
 * and `count` all run in the database. The caller's scope is a where clause on
 * both sources.
 *
 * One row per shift the morning is accountable for, not one per tap. Check-out
 * is not a row: it was only ever here because a reading is keyed by (nik,
 * date), so a night shift's 06:00 checkout landed on the next date as a row
 * with no arrival.
 */

import { and, sql, type SQL } from "drizzle-orm";
import {
  ATTENDANCE_STATUS_RANK,
  ATTENDANCE_STATUSES,
  type AttendanceStatus,
  type Filters,
  type Sort,
} from "@universe/contracts";

import { db, schema } from "../../db/index";
import { choiceClause, idIn, oneOf } from "../../libs/filter-where";
import { literalPattern } from "../../libs/like";
import { isUuid } from "../../libs/uuid";
import { rosterDayInForce } from "../roster/service";
import type { RosterNarrowing } from "./attendance-clock";
import type { FtwRange } from "./ftw-clock";
import { fingerInDeadline } from "./model";

/** The caller's scope over a reading's NIK and over the register's. */
export type AttendanceScope = { readings: SQL; register: SQL };

/** What narrows the list: the days, Roster, the search and the pills. */
export type AttendanceListFilter = {
  range: FtwRange;
  /** The roster codes kept (or dropped), or null for every shift. */
  roster: RosterNarrowing | null;
  q?: string;
  /** The parsed pills (`ATTENDANCE_FILTER_SPEC`); Tanggal and Roster are in `range` and `roster`. */
  filters?: Filters;
  /** The column sort, or null for the default severity order. */
  sort?: Sort | null;
};

/** One row of the list, as the API answers it. */
export type AttendanceListItem = {
  nik: string;
  date: string;
  /** Null when the NIK matches no employee here: shown, not hidden. */
  name: string | null;
  department: string | null;
  position: string | null;
  company: string | null;
  rosterCode: string | null;
  firstInAt: string | null;
  firstInIp: string | null;
  firstInMachine: string | null;
  late: boolean | null;
  status: AttendanceStatus;
};

const fr = schema.fingerReadings;
const e = schema.employees;
const rd = schema.rosterDays;

/** The register's names beside the employee, shared by both sources. */
const registerJoins = sql`
  left join ${schema.companies} on ${schema.companies.id} = ${e.companyId}
  left join ${schema.departments} on ${schema.departments.id} = ${e.departmentId}
  left join ${schema.positions} on ${schema.positions.id} = ${e.positionId}`;

/** The people columns both sources hold: names for the screen, ids for the pills. */
const personColumns = sql`
    ${e.name} as name,
    ${schema.companies.name} as company,
    ${schema.departments.name} as department,
    ${schema.positions.name} as position,
    ${e.companyId}::text as company_id,
    ${e.departmentId}::text as department_id,
    ${e.positionId}::text as position_id`;

const STAMP = "YYYY-MM-DD HH24:MI:SS";

/**
 * The range's readings that carry an IN tap, the arrival being the shift's own
 * column: the morning one for `D`, the afternoon one for `N`. Never `a ?? b`
 * for a person with a shift, because for a night shift that fallback silently
 * accepts a 06:20 wrong-button tap as the arrival of a shift that starts at
 * 17:00. A reading whose own column is empty is not an arrival: it is a
 * no-show, which the other source holds. With no `D`/`N` to ask (no roster, or
 * a day-off code) there is no shift and so no own column: the morning tap
 * stands, else the afternoon's.
 */
function tapsSource(range: FtwRange, scope: AttendanceScope): SQL {
  return sql`
  select t.* from (
    select
      ${fr.nik} as nik,
      ${fr.date}::text as date,
      ${personColumns},
      day_code.code::text as roster_code,
      to_char(case day_code.code
        when 'D' then ${fr.firstInAt}
        when 'N' then ${fr.firstInPmAt}
        else coalesce(${fr.firstInAt}, ${fr.firstInPmAt})
      end, ${STAMP}) as in_at,
      case day_code.code
        when 'D' then ${fr.firstInIp}
        when 'N' then ${fr.firstInPmIp}
        else case when ${fr.firstInAt} is not null then ${fr.firstInIp} else ${fr.firstInPmIp} end
      end as in_ip
    from ${fr}
    left join ${e} on ${e.nik} = ${fr.nik}
    ${registerJoins}
    left join lateral (
      select ${rd.code} as code from ${rd}
      where ${rd.employeeId} = ${e.id} and ${rd.date} = ${fr.date} and ${rosterDayInForce}
      limit 1
    ) day_code on true
    where ${fr.date} >= ${range.from} and ${fr.date} <= ${range.to}
      and ${scope.readings}
      and (${fr.firstInAt} is not null or ${fr.firstInPmAt} is not null)
  ) t where t.in_at is not null`;
}

/** Rostered `D` or `N` with no IN tap for that shift. */
function noShowsSource(range: FtwRange, scope: AttendanceScope): SQL {
  return sql`
  select distinct on (${e.nik}, ${rd.date})
    ${e.nik} as nik,
    ${rd.date}::text as date,
    ${personColumns},
    ${rd.code}::text as roster_code,
    null::text as in_at,
    null::text as in_ip
  from ${rd}
  join ${e} on ${e.id} = ${rd.employeeId}
  ${registerJoins}
  where ${rd.date} >= ${range.from} and ${rd.date} <= ${range.to}
    and ${rd.code} in ('D', 'N')
    and ${rosterDayInForce}
    and not exists (
      select 1 from ${fr}
      where ${fr.nik} = ${e.nik} and ${fr.date} = ${rd.date}
        and case ${rd.code} when 'N' then ${fr.firstInPmAt} else ${fr.firstInAt} end is not null
    )
    and ${scope.register}
  order by ${e.nik}, ${rd.date}, ${rd.code}`;
}

type Gates = { day: string | null; night: string | null };

const gates = async (): Promise<Gates> => {
  const [day, night] = await Promise.all([
    fingerInDeadline("day"),
    fingerInDeadline("night"),
  ]);
  return { day, night };
};

/**
 * The union with its derived columns: the arrival's machine (by address, the
 * address itself when unregistered), `late` (at or after the person's own
 * shift's `finger-in` deadline; null when nothing can be judged), the status
 * (`attendanceStatusOf`, as a `case`) and its rank.
 */
function derived(range: FtwRange, scope: AttendanceScope, g: Gates): SQL {
  const clock = sql`substr(u.in_at, 12, 8)`;
  const lateAt = (code: string, gate: string | null) =>
    gate ? sql`when u.roster_code = ${code} then ${clock} >= ${gate}` : sql``;
  const rank = Object.entries(ATTENDANCE_STATUS_RANK)
    .map(([status, n]) => sql`when ${status} then ${n}`)
    .reduce((a, b) => sql`${a} ${b}`);
  return sql`
  select s.*, case s.status ${rank} end as status_rank
  from (
    select l.*,
      /* attendanceStatusOf(), over the columns */
      case
        when l.in_at is null then 'no-show'
        when l.late then 'late'
        when l.roster_code is not null and l.roster_code not in ('D', 'N') then 'off-roster'
        when l.late is false then 'on-time'
        else 'unknown'
      end as status
    from (
      select u.*,
        m.id::text as machine_id,
        coalesce(m.name, u.in_ip) as machine,
        case
          when u.in_at is null then null
          ${lateAt("D", g.day)}
          ${lateAt("N", g.night)}
          else null
        end as late
      from (
        (${tapsSource(range, scope)})
        union all
        (${noShowsSource(range, scope)})
      ) u
      left join ${schema.fingerprintMachines} m on m.ip = u.in_ip
    ) l
  ) s`;
}

function pillsOf(filters: Filters = {}): (SQL | undefined)[] {
  return [
    choiceClause(
      filters.status,
      oneOf(ATTENDANCE_STATUSES),
      (v) => sql`v.status = ${v}`
    ),
    choiceClause(filters.department, isUuid, idIn("v.department_id")),
    choiceClause(filters.position, isUuid, idIn("v.position_id")),
    choiceClause(filters.company, isUuid, idIn("v.company_id")),
    choiceClause(filters.machine, isUuid, idIn("v.machine_id")),
  ];
}

function rosterClause(roster: RosterNarrowing | null): SQL | undefined {
  if (!roster) return undefined;
  const any = sql`v.roster_code in ${roster.codes}`;
  // None of D keeps the other shift, the day-off codes and the unrostered.
  return roster.negate ? sql`not coalesce(${any}, false)` : any;
}

function whereOf(filter: AttendanceListFilter): SQL {
  const needle = filter.q?.trim();
  const pattern = needle ? literalPattern(needle) : null;
  return (
    and(
      rosterClause(filter.roster),
      pattern
        ? sql`(v.name ilike ${pattern} or v.nik ilike ${pattern})`
        : undefined,
      ...pillsOf(filter.filters)
    ) ?? sql`true`
  );
}

type Raw = Record<string, unknown>;

const toItem = (r: Raw): AttendanceListItem => ({
  nik: r.nik as string,
  date: r.date as string,
  name: (r.name as string | null) ?? null,
  department: (r.department as string | null) ?? null,
  position: (r.position as string | null) ?? null,
  company: (r.company as string | null) ?? null,
  rosterCode: (r.roster_code as string | null) ?? null,
  firstInAt: (r.in_at as string | null) ?? null,
  firstInIp: (r.in_ip as string | null) ?? null,
  firstInMachine: (r.machine as string | null) ?? null,
  late: typeof r.late === "boolean" ? r.late : null,
  status: r.status as AttendanceStatus,
});

/** Name, then NIK and date, break every tie so equal rows never swap places. */
const TIE_BREAK = sql`lower(v.name), v.nik, v.date`;

/**
 * The list's order: the day, newest first, then the worst first by default, or
 * the column the reader sorted by. Rows with no tap sit at the end under Jam
 * masuk, whichever way it points.
 */
function orderOf(sort: Sort | null | undefined): SQL {
  const dir = sort?.direction === "asc" ? sql`asc` : sql`desc`;
  switch (sort?.column) {
    case "date":
      return sql`order by v.date ${dir}, ${TIE_BREAK}`;
    case "in":
      return sql`order by v.in_at ${dir} nulls last, ${TIE_BREAK}`;
    default:
      return sql`order by v.date desc, v.status_rank, ${TIE_BREAK}`;
  }
}

/** The filtered set's size and how many of its rows hold a tap. */
export type AttendanceTotals = { total: number; present: number };

/** One page in the list's order, with the totals of the whole filtered set. */
export async function attendancePage(
  filter: AttendanceListFilter,
  scope: AttendanceScope,
  paging: { page: number; pageSize: number }
): Promise<{ rows: AttendanceListItem[] } & AttendanceTotals> {
  const view = derived(filter.range, scope, await gates());
  const where = whereOf(filter);
  const found = await db.execute<Raw>(sql`
    select v.*,
      count(*) over ()::int as total_n,
      (count(*) filter (where v.in_at is not null) over ())::int as present_n
    from (${view}) v where ${where} ${orderOf(filter.sort)}
    limit ${paging.pageSize} offset ${(paging.page - 1) * paging.pageSize}`);
  const rows = [...found];
  // A page past the end has no row to carry the totals: count them.
  if (!rows.length) return { rows: [], ...(await totalsOf(view, where)) };
  return {
    rows: rows.map(toItem),
    total: Number(rows[0]!.total_n),
    present: Number(rows[0]!.present_n),
  };
}

async function totalsOf(view: SQL, where: SQL): Promise<AttendanceTotals> {
  const [row] = await db.execute<Raw>(sql`
    select count(*)::int as total,
      (count(*) filter (where v.in_at is not null))::int as present
    from (${view}) v where ${where}`);
  return { total: Number(row?.total ?? 0), present: Number(row?.present ?? 0) };
}

/** The totals of a request: the empty state's "every shift" count. */
export async function attendanceTotals(
  filter: AttendanceListFilter,
  scope: AttendanceScope
): Promise<AttendanceTotals> {
  return totalsOf(derived(filter.range, scope, await gates()), whereOf(filter));
}

/** Every matching row, in the list's order (the export). */
export async function attendanceAllRows(
  filter: AttendanceListFilter,
  scope: AttendanceScope
): Promise<AttendanceListItem[]> {
  const view = derived(filter.range, scope, await gates());
  const rows = await db.execute<Raw>(
    sql`select v.* from (${view}) v where ${whereOf(filter)} ${orderOf(filter.sort)}`
  );
  return [...rows].map(toItem);
}
