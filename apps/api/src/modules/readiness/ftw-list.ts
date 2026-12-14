/**
 * Monitoring FTW's one query (spec #166, ticket #169).
 *
 * The page, its total, the export and the empty state's total are one SQL
 * statement over two sources joined with `UNION ALL`: the range's readings, and
 * the unfiled FTWs (people rostered `D` or `N` who owe an upload by the wall's
 * `ftwObliged` rule and have none that date). The late flag, the upload half and
 * the category group are SQL expressions over that union, so search, filters,
 * order, `LIMIT`/`OFFSET` and `count` all run in the database. The caller's
 * scope is a where clause on both sources.
 *
 * People columns come from the register when it holds the NIK, else the
 * reading's own text; the search matches the name shown. The 7-day strip is
 * computed afterwards, for the page's people only.
 */

import { and, inArray, sql, type SQL } from "drizzle-orm";
import {
  type Filter,
  type Filters,
  type EmployeeStatus,
  type RosterCode,
  FTW_CATEGORIES,
  FTW_CATEGORY_RANK,
  FTW_EMPLOYEE_STATUSES,
  FTW_LATE_FILTERS,
  FTW_ROSTER_FILTERS,
  FTW_FIT_PREFIX,
  FTW_HALF_SPLIT,
  FTW_STRIP_DAYS,
  FTW_TIDAK_PREFIX,
  type FtwHalf,
  type FtwStripDay,
  type Sort,
} from "@universe/contracts";

import { db, schema } from "../../db/index";
import { literalPattern } from "../../libs/like";
import { rosterDayInForce } from "../roster/service";
import { daysBefore, type FtwRange } from "./ftw-clock";
import { ftwObligedWhere } from "./ftw-obliged";
import { ftwDeadline } from "./model";

/** The caller's scope over a reading's NIK and over the register's. */
export type FtwScope = { readings: SQL; register: SQL };

/** What narrows the list: the days, the halves, the search and the pills. */
export type FtwListFilter = {
  range: FtwRange;
  /** The upload halves kept, or null for both. */
  halves: FtwHalf[] | null;
  q?: string;
  /** The parsed pills (`FTW_FILTER_SPEC`); Tanggal and Shift are in `range` and `halves`. */
  filters?: Filters;
  /** The column sort, or null for the default colour order. */
  sort?: Sort | null;
};

/** One row of the list, as the API answers it. */
export type FtwListItem = {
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
  rosterShift: "day" | "night" | null;
  rosterCode: RosterCode | null;
  employeeStatus: EmployeeStatus | null;
  inductionHold: boolean;
  half: FtwHalf | null;
  strip: FtwStripDay[];
};

const f = schema.ftwReadings;
const e = schema.employees;
const rd = schema.rosterDays;

/** The register's names beside the employee, shared by both sources. */
const registerJoins = sql`
  left join ${schema.companies} on ${schema.companies.id} = ${e.companyId}
  left join ${schema.departments} on ${schema.departments.id} = ${e.departmentId}
  left join ${schema.positions} on ${schema.positions.id} = ${e.positionId}
  left join ${schema.mess} on ${schema.mess.id} = ${e.messId}`;

const inductionHold = sql`(${e.status} = 'standby' and exists (
  select 1 from ${schema.inductionHolds}
  where ${schema.inductionHolds.employeeId} = ${e.id}
    and ${schema.inductionHolds.releasedAt} is null
))`;

/** Uploaded readings in the range, people from the register where it has them. */
function readingsSource(
  range: FtwRange,
  scope: FtwScope,
  niks: string[] | null
): SQL {
  return sql`
  select
    ${f.nik} as nik,
    ${f.date}::text as date,
    coalesce(${e.name}, ${f.name}) as name,
    coalesce(${schema.companies.name}, ${f.company}) as company,
    coalesce(${schema.departments.name}, ${f.department}) as department,
    coalesce(${schema.positions.name}, ${f.position}) as position,
    coalesce(${schema.mess.name}, ${f.mess}) as mess,
    ${e.departmentId}::text as department_id,
    ${e.positionId}::text as position_id,
    ${e.messId}::text as mess_id,
    ${f.shift} as shift,
    ${f.sleepMinutes} as sleep_minutes,
    ${f.sleepCategory} as sleep_category,
    ${f.ftwDecision} as ftw_decision,
    to_char(${f.sentAt}, 'YYYY-MM-DD HH24:MI:SS') as sent_at,
    null::text as roster_shift,
    day_code.code::text as roster_code,
    ${e.status}::text as employee_status,
    coalesce(${inductionHold}, false) as induction_hold
  from ${f}
  left join ${e} on ${e.nik} = ${f.nik}
  ${registerJoins}
  left join lateral (
    select ${rd.code} as code from ${rd}
    where ${rd.employeeId} = ${e.id} and ${rd.date} = ${f.date} and ${rosterDayInForce}
    limit 1
  ) day_code on true
  where ${f.date} >= ${range.from} and ${f.date} <= ${range.to}
    and ${scope.readings}
    ${niks ? sql`and ${inArray(f.nik, niks)}` : sql``}`;
}

/** Obliged people rostered D or N with no reading that date. */
function unfiledSource(
  range: FtwRange,
  scope: FtwScope,
  niks: string[] | null
): SQL {
  return sql`
  select distinct on (${e.nik}, ${rd.date})
    ${e.nik} as nik,
    ${rd.date}::text as date,
    ${e.name} as name,
    ${schema.companies.name} as company,
    ${schema.departments.name} as department,
    ${schema.positions.name} as position,
    ${schema.mess.name} as mess,
    ${e.departmentId}::text as department_id,
    ${e.positionId}::text as position_id,
    ${e.messId}::text as mess_id,
    null::text as shift,
    0 as sleep_minutes,
    null::text as sleep_category,
    null::text as ftw_decision,
    null::text as sent_at,
    case when ${rd.code} = 'N' then 'night' else 'day' end as roster_shift,
    ${rd.code}::text as roster_code,
    ${e.status}::text as employee_status,
    ${inductionHold} as induction_hold
  from ${rd}
  join ${e} on ${e.id} = ${rd.employeeId}
  ${registerJoins}
  where ${rd.date} >= ${range.from} and ${rd.date} <= ${range.to}
    and ${rd.code} in ('D', 'N')
    and ${rosterDayInForce}
    and ${ftwObligedWhere}
    and not exists (
      select 1 from ${f} where ${f.nik} = ${e.nik} and ${f.date} = ${rd.date}
    )
    and ${scope.register}
    ${niks ? sql`and ${inArray(e.nik, niks)}` : sql``}
  order by ${e.nik}, ${rd.date}, ${rd.code}`;
}

/**
 * The union with its three derived columns: `half` (the send time's, or the
 * roster's shift for an unfiled FTW), `late` (sent at or after its half's
 * `ftw-deadline`) and the category group with its rank.
 */
function derived(
  range: FtwRange,
  scope: FtwScope,
  niks: string[] | null,
  gates: { day: string | null; night: string | null }
): SQL {
  const clock = sql`substr(h.sent_at, 12, 8)`;
  const lateIn = (gate: string | null) =>
    gate ? sql`${clock} >= ${gate}` : sql`false`;
  const rank = Object.entries(FTW_CATEGORY_RANK)
    .map(([cat, n]) => sql`when ${sql.raw(`'${cat}'`)} then ${n}`)
    .reduce((a, b) => sql`${a} ${b}`);
  return sql`
  select c.*, case c.cat ${rank} end as cat_rank
  from (
    select h.*,
      case
        when h.sent_at is not null and ${clock} >= ${FTW_HALF_SPLIT} then '2'
        when h.sent_at is not null then '1'
        when h.roster_shift = 'day' then '1'
        when h.roster_shift = 'night' then '2'
      end as half,
      case
        when h.sent_at is null then false
        when ${clock} < ${FTW_HALF_SPLIT} then ${lateIn(gates.day)}
        else ${lateIn(gates.night)}
      end as late,
      case
        when h.sleep_category is null then 'belum'
        when h.sleep_category like ${`${FTW_FIT_PREFIX}%`} then 'fit'
        when h.sleep_category like ${`${FTW_TIDAK_PREFIX}%`} then 'tidak'
        else 'istirahat'
      end as cat
    from (
      (${readingsSource(range, scope, niks)})
      union all
      (${unfiledSource(range, scope, niks)})
    ) h
  ) c`;
}

async function gates() {
  const [day, night] = await Promise.all([
    ftwDeadline("day"),
    ftwDeadline("night"),
  ]);
  return { day, night };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const oneOf =
  <T extends string>(list: readonly T[]) =>
  (v: string): v is T =>
    (list as readonly string[]).includes(v);

/**
 * A choice pill as any of / none of its values (ADR-0013). Values `valid`
 * refuses are dropped and a pill left with none is ignored. `none of` keeps the
 * rows the predicate cannot answer for (a person the register does not hold),
 * and `empty` / `notempty` read `isEmpty` on a nullable field.
 */
function choiceClause(
  filter: Filter | undefined,
  valid: (value: string) => boolean,
  predicate: (value: string) => SQL,
  isEmpty?: SQL
): SQL | undefined {
  if (filter?.type !== "choice") return undefined;
  if (isEmpty && filter.operator === "empty") return isEmpty;
  if (isEmpty && filter.operator === "notempty") return sql`not (${isEmpty})`;
  if (filter.operator !== "in" && filter.operator !== "notin") return undefined;
  const values = filter.values.filter(valid);
  if (!values.length) return undefined;
  const any = sql`(${sql.join(values.map(predicate), sql` or `)})`;
  return filter.operator === "in" ? any : sql`not coalesce(${any}, false)`;
}

/** A register id column of the union, matched as text. */
const idIn = (column: string) => (value: string) =>
  sql`${sql.raw(column)} = ${value}`;

function pillsOf(filters: Filters = {}): (SQL | undefined)[] {
  return [
    choiceClause(
      filters.department,
      (v) => UUID.test(v),
      idIn("v.department_id")
    ),
    choiceClause(filters.position, (v) => UUID.test(v), idIn("v.position_id")),
    choiceClause(
      filters.mess,
      (v) => UUID.test(v),
      idIn("v.mess_id"),
      sql`v.mess is null`
    ),
    choiceClause(filters.employeeStatus, oneOf(FTW_EMPLOYEE_STATUSES), (v) =>
      v === "standby"
        ? sql`(v.employee_status = 'standby' and not v.induction_hold)`
        : v === "induction"
          ? sql`(v.employee_status = 'standby' and v.induction_hold)`
          : sql`v.employee_status = ${v}`
    ),
    choiceClause(
      filters.roster,
      oneOf(FTW_ROSTER_FILTERS),
      (v) =>
        v === "other"
          ? sql`(v.roster_code is not null and v.roster_code not in ('D', 'N'))`
          : sql`v.roster_code = ${v}`,
      sql`v.roster_code is null`
    ),
    choiceClause(filters.ftw, oneOf(FTW_CATEGORIES), (v) => sql`v.cat = ${v}`),
    choiceClause(filters.late, oneOf(FTW_LATE_FILTERS), (v) =>
      // An unfiled FTW has no send time: it is neither late nor on time.
      v === "yes" ? sql`v.late` : sql`(v.sent_at is not null and not v.late)`
    ),
  ];
}

function whereOf(filter: FtwListFilter): SQL {
  const needle = filter.q?.trim();
  const pattern = needle ? literalPattern(needle) : null;
  return (
    and(
      filter.halves ? sql`v.half in ${filter.halves}` : undefined,
      pattern
        ? sql`(v.name ilike ${pattern} or v.nik ilike ${pattern})`
        : undefined,
      ...pillsOf(filter.filters)
    ) ?? sql`true`
  );
}

type Raw = Record<string, unknown>;

const toItem = (r: Raw): FtwListItem => ({
  nik: r.nik as string,
  date: r.date as string,
  name: r.name as string,
  company: (r.company as string | null) ?? null,
  department: (r.department as string | null) ?? null,
  position: (r.position as string | null) ?? null,
  mess: (r.mess as string | null) ?? null,
  shift: (r.shift as string | null) ?? null,
  sleepMinutes: Number(r.sleep_minutes),
  sleepCategory: (r.sleep_category as string | null) ?? null,
  ftwDecision: (r.ftw_decision as string | null) ?? null,
  sentAt: (r.sent_at as string | null) ?? null,
  late: r.late === true,
  rosterShift: (r.roster_shift as "day" | "night" | null) ?? null,
  rosterCode: (r.roster_code as RosterCode | null) ?? null,
  employeeStatus: (r.employee_status as EmployeeStatus | null) ?? null,
  inductionHold: r.induction_hold === true,
  half: (r.half as FtwHalf | null) ?? null,
  strip: [],
});

/** Name, then NIK and date, break every tie so equal rows never swap places. */
const TIE_BREAK = sql`lower(v.name), v.nik, v.date`;

/**
 * The list's order: the colour order by default, or the column the reader
 * sorted by. Rows with nothing to compare (no send time, no reading's sleep)
 * sit at the end whichever way the column points.
 */
function orderOf(sort: Sort | null | undefined): SQL {
  const dir = sort?.direction === "desc" ? sql`desc` : sql`asc`;
  switch (sort?.column) {
    case "sleep":
      return sql`order by (v.sleep_category is null), v.sleep_minutes ${dir}, ${TIE_BREAK}`;
    case "date":
      return sql`order by v.date ${dir}, ${TIE_BREAK}`;
    case "sentAt":
      return sql`order by v.sent_at ${dir} nulls last, ${TIE_BREAK}`;
    default:
      return sql`order by v.cat_rank, v.sent_at desc nulls last, ${TIE_BREAK}`;
  }
}

/** One page, in the default order, with each row's strip. */
export async function ftwPage(
  filter: FtwListFilter,
  scope: FtwScope,
  paging: { page: number; pageSize: number }
): Promise<{ rows: FtwListItem[]; total: number }> {
  const g = await gates();
  const view = derived(filter.range, scope, null, g);
  const where = whereOf(filter);
  const [rows, [counted]] = await Promise.all([
    db.execute<Raw>(sql`
      select v.* from (${view}) v where ${where} ${orderOf(filter.sort)}
      limit ${paging.pageSize} offset ${(paging.page - 1) * paging.pageSize}`),
    db.execute<Raw>(
      sql`select count(*)::int as n from (${view}) v where ${where}`
    ),
  ]);
  const items = [...rows].map(toItem);
  await attachStrips(items, scope, g);
  return { rows: items, total: Number(counted?.n ?? 0) };
}

/** Every matching row, in the list's order (the export). */
export async function ftwAllRows(
  filter: FtwListFilter,
  scope: FtwScope
): Promise<FtwListItem[]> {
  const view = derived(filter.range, scope, null, await gates());
  const rows = await db.execute<Raw>(
    sql`select v.* from (${view}) v where ${whereOf(filter)} ${orderOf(filter.sort)}`
  );
  return [...rows].map(toItem);
}

/** The same request without Shift: the empty state's "every half" count. */
export async function ftwTotal(
  filter: FtwListFilter,
  scope: FtwScope
): Promise<number> {
  const view = derived(filter.range, scope, null, await gates());
  const [row] = await db.execute<Raw>(
    sql`select count(*)::int as n from (${view}) v where ${whereOf(filter)}`
  );
  return Number(row?.n ?? 0);
}

/**
 * Each row's seven days up to its own date: Dapat Bekerja is `ok`, any other
 * reading or an unfiled day is `bad`, a day with neither `na`. Read for the
 * page's people only, over the days the page reaches.
 */
async function attachStrips(
  items: FtwListItem[],
  scope: FtwScope,
  g: { day: string | null; night: string | null }
): Promise<void> {
  if (!items.length) return;
  const niks = [...new Set(items.map((i) => i.nik))];
  const dates = items.map((i) => i.date).sort();
  const range = {
    from: daysBefore(dates[0]!, FTW_STRIP_DAYS - 1),
    to: dates[dates.length - 1]!,
  };
  const rows = await db.execute<Raw>(
    sql`select v.nik, v.date, v.cat from (${derived(range, scope, niks, g)}) v`
  );
  const dayOf = new Map<string, FtwStripDay>();
  for (const r of rows) {
    const key = `${r.nik}|${r.date}`;
    const next: FtwStripDay = r.cat === "fit" ? "ok" : "bad";
    // One row per person and day by construction; `bad` wins a tie anyway.
    if (dayOf.get(key) !== "bad") dayOf.set(key, next);
  }
  for (const item of items)
    item.strip = Array.from({ length: FTW_STRIP_DAYS }, (_, i) => {
      const day = daysBefore(item.date, FTW_STRIP_DAYS - 1 - i);
      return dayOf.get(`${item.nik}|${day}`) ?? "na";
    });
}
