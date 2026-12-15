import {
  nextSort,
  parseFilters,
  parseSort,
  serializeFilters,
  serializeSort,
  type Filter,
  type Filters,
  type FilterSpec,
  type Sort,
  type SortSpec,
} from "@universe/contracts";

/** What `useSearchParams` and the server's `searchParams` each hand over. */
export type SearchParamsInput =
  URLSearchParams | Record<string, string | string[] | undefined>;

/** A list screen's URL state: search, ADR-0013 filters, page and page size. */
export type ListState<P extends number = number> = {
  q: string;
  /** The field filters, by field; the grammar is the contracts'. */
  filters: Filters;
  page: number;
  pageSize: P;
  /**
   * The column sort (ADR-0012), `null` for the list's default order. Only a
   * list that declares sortable columns carries the key at all.
   */
  sort?: Sort | null;
};

/** The list query's filters: search, one `field=operator.value` per filter, paging. */
export type ListQuery = {
  q?: string;
  page: number;
  pageSize: number;
  [field: string]: string | number | undefined;
};

export type ListStateConfig<P extends number> = {
  /** The list's declared filter fields. */
  spec: FilterSpec;
  defaultPageSize: P;
  /** The page sizes the UI offers (the API accepts more). */
  pageSizes: readonly P[];
  /** The sortable columns, each with its first-click direction (ADR-0012). */
  sorts?: SortSpec;
};

/** A parameter's first value, from either shape of a URL's search params. */
export function firstParam(
  input: SearchParamsInput,
  name: string
): string | undefined {
  if (input instanceof URLSearchParams) return input.get(name) ?? undefined;
  const v = input[name];
  return Array.isArray(v) ? v[0] : v;
}

const positiveInt = (raw: string | undefined): number | null =>
  raw !== undefined && /^[1-9]\d*$/.test(raw) ? Number(raw) : null;

/**
 * The pure URL-state seam of a list screen, configured by its filter spec and
 * page sizes. The server and the client both read the URL through `parse`,
 * which is what keeps their query keys equal. Anything malformed reads as its
 * default; values at their default are not written.
 */
export function createListState<P extends number>(config: ListStateConfig<P>) {
  type State = ListState<P>;
  const { spec, defaultPageSize, pageSizes, sorts } = config;

  const defaults: State = {
    q: "",
    filters: {},
    page: 1,
    pageSize: defaultPageSize,
    ...(sorts ? { sort: null } : {}),
  };

  const parse = (input: SearchParamsInput): State => {
    const pageSize = positiveInt(firstParam(input, "pageSize"));
    return {
      q: (firstParam(input, "q") ?? "").trim(),
      filters: parseFilters(spec, (name) => firstParam(input, name)),
      page: positiveInt(firstParam(input, "page")) ?? defaults.page,
      pageSize: pageSizes.find((n) => n === pageSize) ?? defaults.pageSize,
      ...(sorts ? { sort: parseSort(sorts, firstParam(input, "sort")) } : {}),
    };
  };

  /** State to a query string (no leading `?`), defaults omitted. */
  const serialize = (state: State): string => {
    const p = new URLSearchParams();
    if (state.q) p.set("q", state.q);
    for (const [name, value] of serializeFilters(spec, state.filters))
      p.set(name, value);
    const sort = serializeSort(state.sort ?? null);
    if (sort) p.set("sort", sort);
    if (state.page !== defaults.page) p.set("page", String(state.page));
    if (state.pageSize !== defaults.pageSize)
      p.set("pageSize", String(state.pageSize));
    return p.toString();
  };

  // A change to what is asked for is a new result set, so it starts at page 1.
  const withSearch = (s: State, q: string): State => ({
    ...s,
    q: q.trim(),
    page: 1,
  });
  /** Applies (adds or replaces) one field's filter. */
  const withFilter = (s: State, field: string, filter: Filter): State => ({
    ...s,
    filters: { ...s.filters, [field]: filter },
    page: 1,
  });
  /** Removes one field's filter. */
  const withoutFilter = (s: State, field: string): State => {
    const rest = { ...s.filters };
    delete rest[field];
    return { ...s, filters: rest, page: 1 };
  };
  /** Hapus semua: the pills go; the search and the page size stay. */
  const withoutFilters = (s: State): State => ({ ...s, filters: {}, page: 1 });
  /** The empty state's reset: search and every filter go, the page size stays. */
  const resetView = (s: State): State => ({
    ...defaults,
    pageSize: s.pageSize,
    // The order is not what emptied the list, so it stays.
    ...(sorts ? { sort: s.sort ?? null } : {}),
  });
  /** A click on a column header: its first direction, the reverse, then the default. */
  const withSort = (s: State, column: string): State => ({
    ...s,
    sort: nextSort(sorts ?? {}, s.sort ?? null, column),
    page: 1,
  });
  const withPageSize = (s: State, pageSize: P): State => ({
    ...s,
    pageSize,
    page: 1,
  });
  const withPage = (s: State, page: number): State => ({ ...s, page });

  const pageCountOf = (s: State, total: number) =>
    Math.max(1, Math.ceil(total / s.pageSize));

  /**
   * Whether `page` lies past the last page of `total` rows. The result for such
   * a page is empty by construction, not because nobody matches, so the screen
   * must not present it as "no results" while it clamps.
   */
  const isPastEnd = (s: State, total: number): boolean =>
    s.page > pageCountOf(s, total);

  /** A page past the last becomes the last; an empty result is page 1. */
  const clampPage = (s: State, total: number): State =>
    isPastEnd(s, total) ? { ...s, page: pageCountOf(s, total) } : s;

  /** The list query's filters. Both sides build their key from this. */
  const toFilters = (s: State): ListQuery => ({
    ...(s.q ? { q: s.q } : {}),
    ...Object.fromEntries(serializeFilters(spec, s.filters)),
    ...(s.sort ? { sort: serializeSort(s.sort)! } : {}),
    page: s.page,
    pageSize: s.pageSize,
  });

  /**
   * The export's query string: the list's query without its paging, because
   * the sheet holds every matching row. Built from `toFilters` so a filter
   * added to the list reaches the export with no further work.
   */
  const toExportQuery = (s: State): string =>
    new URLSearchParams(
      Object.entries(toFilters(s))
        .filter(([k]) => k !== "page" && k !== "pageSize")
        .map(([k, v]) => [k, String(v)])
    ).toString();

  return {
    defaults,
    parse,
    serialize,
    withSearch,
    withFilter,
    withoutFilter,
    withoutFilters,
    resetView,
    withSort,
    withPageSize,
    withPage,
    isPastEnd,
    clampPage,
    toFilters,
    toExportQuery,
  };
}
