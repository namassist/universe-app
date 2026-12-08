import { isEmployeeStatus, type EmployeeStatus } from "@universe/contracts";

/** The page sizes the register offers. The API accepts 1-100; the UI does not. */
export const PAGE_SIZES = [5, 10, 25] as const;
export type PageSize = (typeof PAGE_SIZES)[number];

export type RegisterState = {
  q: string;
  /** A department id, or "" for all. */
  departmentId: string;
  status: EmployeeStatus | "";
  page: number;
  pageSize: PageSize;
};

export const DEFAULT_STATE: RegisterState = {
  q: "",
  departmentId: "",
  status: "",
  page: 1,
  pageSize: 10,
};

/** What `useSearchParams` and the server's `searchParams` each hand over. */
export type SearchParamsInput =
  URLSearchParams | Record<string, string | string[] | undefined>;

function first(input: SearchParamsInput, name: string): string | undefined {
  if (input instanceof URLSearchParams) return input.get(name) ?? undefined;
  const v = input[name];
  return Array.isArray(v) ? v[0] : v;
}

const positiveInt = (raw: string | undefined): number | null =>
  raw !== undefined && /^[1-9]\d*$/.test(raw) ? Number(raw) : null;

/**
 * Search parameters to register state. Anything malformed falls back to its
 * default, so a hand-edited link opens a sensible view instead of an error.
 * The server and the client both read the URL through this, which is what
 * keeps their query keys equal.
 */
export function parseRegisterState(input: SearchParamsInput): RegisterState {
  const status = first(input, "status") ?? "";
  const pageSize = positiveInt(first(input, "pageSize"));
  return {
    q: (first(input, "q") ?? "").trim(),
    departmentId: (first(input, "departmentId") ?? "").trim(),
    status: isEmployeeStatus(status) ? status : "",
    page: positiveInt(first(input, "page")) ?? DEFAULT_STATE.page,
    pageSize: PAGE_SIZES.find((n) => n === pageSize) ?? DEFAULT_STATE.pageSize,
  };
}

/** State to a query string (no leading `?`), defaults omitted. */
export function serializeRegisterState(state: RegisterState): string {
  const p = new URLSearchParams();
  if (state.q) p.set("q", state.q);
  if (state.departmentId) p.set("departmentId", state.departmentId);
  if (state.status) p.set("status", state.status);
  if (state.page !== DEFAULT_STATE.page) p.set("page", String(state.page));
  if (state.pageSize !== DEFAULT_STATE.pageSize)
    p.set("pageSize", String(state.pageSize));
  return p.toString();
}

// A change to what is asked for is a new result set, so it starts at page 1.
export const withSearch = (s: RegisterState, q: string): RegisterState => ({
  ...s,
  q: q.trim(),
  page: 1,
});
export const withDepartment = (
  s: RegisterState,
  departmentId: string
): RegisterState => ({ ...s, departmentId, page: 1 });
export const withStatus = (
  s: RegisterState,
  status: RegisterState["status"]
): RegisterState => ({ ...s, status, page: 1 });
export const withPageSize = (
  s: RegisterState,
  pageSize: PageSize
): RegisterState => ({ ...s, pageSize, page: 1 });
export const withPage = (s: RegisterState, page: number): RegisterState => ({
  ...s,
  page,
});

const pageCountOf = (s: RegisterState, total: number) =>
  Math.max(1, Math.ceil(total / s.pageSize));

/**
 * Whether `page` lies past the last page of `total` rows. The result for such a
 * page is empty by construction, not because nobody matches, so the screen must
 * not present it as "no results" while it clamps.
 */
export const isPastEnd = (s: RegisterState, total: number): boolean =>
  s.page > pageCountOf(s, total);

/** A page past the last becomes the last; an empty result is page 1. */
export function clampPage(s: RegisterState, total: number): RegisterState {
  return isPastEnd(s, total) ? { ...s, page: pageCountOf(s, total) } : s;
}

/** The list query's filters. Both sides build their key from this. */
export function toFilters(s: RegisterState) {
  return {
    ...(s.q ? { q: s.q } : {}),
    ...(s.departmentId ? { departmentId: s.departmentId } : {}),
    ...(s.status ? { status: s.status } : {}),
    page: s.page,
    pageSize: s.pageSize,
  };
}
