/**
 * The ticket list's one query (spec #183, ticket #185).
 *
 * The page, its total and the three counts come from the database: search,
 * filters, scope, order, `LIMIT`/`OFFSET` and `count` all run in SQL. Nothing
 * is cut or filtered after the fact, so the counts under the table describe
 * the same set the table pages through, however many slips the day holds.
 *
 * Tanggal arrives as a resolved range (the controller resolves `today`,
 * `last.7` ... against the site's clock); the caller's scope arrives as a where
 * clause on the slip's NIK, built by the controller.
 */

import { and, asc, desc, eq, sql, type SQL } from "drizzle-orm";
import {
  TICKET_ROLES,
  TICKET_SHIFTS,
  TICKET_STATUSES,
  TICKET_STATUS_RANK,
  type Filter,
  type Filters,
  type Sort,
  type TicketRole,
  type TicketShift,
  type TicketStatus,
} from "@universe/contracts";

import { db, schema } from "../../db/index";
import { literalPattern } from "../../libs/like";

/** The days Tanggal covers, inclusive. */
export type TicketRange = { from: string; to: string };

/** What narrows the list: the days, the search and the pills. */
export type TicketListFilter = {
  range: TicketRange;
  q?: string;
  /** The parsed pills (`TICKET_FILTER_SPEC`); Tanggal is in `range`. */
  filters?: Filters;
  /** The column sort, or null for the default order. */
  sort?: Sort | null;
};

/** One row of the list, as the API answers it. */
export type TicketListItem = {
  id: string;
  date: string;
  nik: string;
  name: string | null;
  department: string | null;
  shift: TicketShift;
  role: TicketRole | null;
  status: TicketStatus;
  at: string;
  unit: string | null;
  machine: string;
  printer: string | null;
  attempts: number;
  lastError: string | null;
  preview: string;
  issuedAt: string;
};

export type TicketCounts = { printed: number; failed: number; dry: number };

const tk = schema.tickets;
const emp = schema.employees;

/** The tap time on the slip, `YYYY-MM-DD HH:MM:SS`: part of the slip, not a column. */
const atOf = sql<string>`${tk.fields}->>'at'`;
/** `role` lives in the stored fields too; a slip printed before the line existed has none. */
const roleOf = sql<string | null>`${tk.fields}->>'role'`;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const oneOf =
  <T extends string>(list: readonly T[]) =>
  (v: string): v is T =>
    (list as readonly string[]).includes(v);

/**
 * A choice pill as any of / none of its values (ADR-0013). Values `valid`
 * refuses are dropped, and a pill left with none is ignored. `none of` keeps
 * the rows the predicate cannot answer for (a slip with no printer, a person
 * the register does not hold), and `empty` / `notempty` read `isEmpty` on a
 * nullable field.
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

function whereOf(filter: TicketListFilter, scope: SQL): SQL {
  const { filters = {}, range } = filter;
  const needle = filter.q?.trim();
  const pattern = needle ? literalPattern(needle) : null;
  return (
    and(
      sql`${tk.date} >= ${range.from} and ${tk.date} <= ${range.to}`,
      scope,
      pattern
        ? sql`(${emp.name} ilike ${pattern} or ${tk.nik} ilike ${pattern})`
        : undefined,
      choiceClause(
        filters.department,
        (v) => UUID.test(v),
        (v) => sql`${emp.departmentId} = ${v}`
      ),
      choiceClause(
        filters.role,
        oneOf(TICKET_ROLES),
        (v) => sql`${roleOf} = ${v}`,
        sql`${roleOf} is null`
      ),
      choiceClause(
        filters.shift,
        oneOf(TICKET_SHIFTS),
        (v) => sql`${tk.shift} = ${v}`
      ),
      choiceClause(
        filters.status,
        oneOf(TICKET_STATUSES),
        (v) => sql`${tk.status} = ${v}`
      ),
      choiceClause(
        filters.printer,
        (v) => UUID.test(v),
        (v) => sql`${tk.printerId} = ${v}`
      )
    ) ?? sql`true`
  );
}

/** Failed first, then dry, then printed. */
const statusRank = sql`case ${tk.status} ${sql.join(
  TICKET_STATUSES.map(
    (s) => sql`when ${sql.raw(`'${s}'`)} then ${TICKET_STATUS_RANK[s]}`
  ),
  sql` `
)} end`;

/**
 * The list's order. The default is the day newest first, then the status, then
 * the newest tap; Jam replaces all three with the tap time alone. The slip's id
 * breaks every tie, so equal rows never swap places between requests.
 */
function orderOf(sort: Sort | null | undefined): SQL[] {
  if (sort?.column === "at")
    return [sort.direction === "asc" ? asc(atOf) : desc(atOf), asc(tk.id)];
  return [desc(tk.date), asc(statusRank), desc(atOf), asc(tk.id)];
}

/** One page of the list, its total and the three counts over the whole filtered set. */
export async function ticketPage(
  filter: TicketListFilter,
  scope: SQL,
  paging: { page: number; pageSize: number }
): Promise<{ rows: TicketListItem[] } & TicketCounts & { total: number }> {
  const where = whereOf(filter, scope);

  const [rows, [counts]] = await Promise.all([
    db
      .select({
        id: tk.id,
        date: sql<string>`${tk.date}::text`,
        nik: tk.nik,
        name: emp.name,
        department: schema.departments.name,
        shift: tk.shift,
        status: tk.status,
        preview: tk.preview,
        fields: tk.fields,
        attempts: tk.attempts,
        lastError: tk.lastError,
        issuedAt: tk.createdAt,
        machine: schema.fingerprintMachines.name,
        ip: tk.ip,
        printer: schema.printers.name,
      })
      .from(tk)
      .leftJoin(emp, eq(emp.nik, tk.nik))
      .leftJoin(schema.departments, eq(schema.departments.id, emp.departmentId))
      .leftJoin(
        schema.fingerprintMachines,
        eq(schema.fingerprintMachines.ip, tk.ip)
      )
      .leftJoin(schema.printers, eq(schema.printers.id, tk.printerId))
      .where(where)
      .orderBy(...orderOf(filter.sort))
      .limit(paging.pageSize)
      .offset((paging.page - 1) * paging.pageSize),
    db
      .select({
        printed: sql<number>`count(*) filter (where ${tk.status} = 'printed')::int`,
        failed: sql<number>`count(*) filter (where ${tk.status} = 'failed')::int`,
        dry: sql<number>`count(*) filter (where ${tk.status} = 'dry')::int`,
      })
      .from(tk)
      .leftJoin(emp, eq(emp.nik, tk.nik))
      .where(where),
  ]);

  const printed = counts?.printed ?? 0;
  const failed = counts?.failed ?? 0;
  const dry = counts?.dry ?? 0;
  return {
    rows: rows.map((r) => {
      const fields = r.fields as {
        at: string;
        seat: { unit: string } | null;
        role?: TicketRole;
      };
      return {
        id: r.id,
        date: r.date,
        nik: r.nik,
        name: r.name ?? null,
        department: r.department ?? null,
        shift: r.shift,
        /* Null on a slip printed before the line existed, which the screen
           shows as a dash rather than guessing. */
        role: fields.role ?? null,
        status: r.status,
        at: fields.at,
        unit: fields.seat?.unit ?? null,
        machine: r.machine ?? r.ip,
        printer: r.printer ?? null,
        attempts: r.attempts,
        lastError: r.lastError,
        preview: r.preview,
        issuedAt: r.issuedAt.toISOString(),
      };
    }),
    total: printed + failed + dry,
    printed,
    failed,
    dry,
  };
}
