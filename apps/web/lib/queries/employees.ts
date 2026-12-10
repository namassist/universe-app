import { queryOptions } from "@tanstack/react-query";

import type { EmployeeStatus } from "@universe/contracts";

import { api, API_URL, unwrap, type ApiClient } from "@/lib/api";

export type EmployeeFilters = {
  q?: string;
  /** A department id. */
  departmentId?: string;
  status?: EmployeeStatus;
  /** Text filters in the grammar's `operator.value` form, by field. */
  name?: string;
  nik?: string;
  /** A date filter in the grammar's form: `expired`, `on.2027-01-15`… */
  simperExp?: string;
  /** A set filter, `any|all|none.<id>,<id>` or `empty`. */
  simperCode?: string;
  page?: number;
  pageSize?: number;
};

export const employeesKey = (filters: EmployeeFilters = {}) =>
  ["employees", filters] as const;

/**
 * One page of the register, served by the API (design D12).
 *
 * Search, the filters and the page are the server's work: the search has to
 * reach the *joined* catalogue names, which the client holds only as rendered
 * text, and the register is thousands of rows. The query's abort signal goes to
 * the request, so a superseded search is abandoned rather than awaited.
 *
 * `client` is the browser's by default; the route passes the server's, so the
 * prefetch and the screen share one key and one `queryFn`.
 */
export const employeesQueryOptions = (
  filters: EmployeeFilters = {},
  client: ApiClient = api
) =>
  queryOptions({
    queryKey: employeesKey(filters),
    queryFn: ({ signal }) =>
      unwrap(
        client.v1.employees.get({
          query: {
            ...(filters.q ? { q: filters.q } : {}),
            ...(filters.departmentId
              ? { departmentId: filters.departmentId }
              : {}),
            ...(filters.status ? { status: filters.status } : {}),
            ...(filters.name ? { name: filters.name } : {}),
            ...(filters.nik ? { nik: filters.nik } : {}),
            ...(filters.simperExp ? { simperExp: filters.simperExp } : {}),
            ...(filters.simperCode ? { simperCode: filters.simperCode } : {}),
            ...(filters.page ? { page: filters.page } : {}),
            ...(filters.pageSize ? { pageSize: filters.pageSize } : {}),
          },
          fetch: { signal },
        })
      ),
  });

export const employeeKey = (nik: string) => ["employee", nik] as const;

export const employeeQueryOptions = (nik: string) =>
  queryOptions({
    queryKey: employeeKey(nik),
    queryFn: () => unwrap(api.v1.employees({ nik }).get()),
  });

/** The full record, as the detail and the form read it. */
export type EmployeeRow = Awaited<
  ReturnType<NonNullable<ReturnType<typeof employeeQueryOptions>["queryFn"]>>
>;

/** One row of the register's table: the slim shape, not the full record. */
export type EmployeeListRow = Awaited<
  ReturnType<NonNullable<ReturnType<typeof employeesQueryOptions>["queryFn"]>>
>["rows"][number];

/**
 * Where an employee's photo is served from, or `null` when there is none.
 *
 * A plain URL for an `<img>` rather than a fetched blob: the browser caches it,
 * revalidates it, and streams it, and the endpoint already answers 404 for a
 * row whose file is missing. `photoFileName` is in the query string only to
 * bust that cache when the photo is replaced — the server ignores it, and the
 * name is generated so it changes on every upload.
 */
export function photoUrl(row: {
  nik: string;
  photoFileName: string | null;
}): string | null {
  if (!row.photoFileName) return null;
  return `${API_URL}/v1/employees/${encodeURIComponent(row.nik)}/photo?v=${row.photoFileName}`;
}
