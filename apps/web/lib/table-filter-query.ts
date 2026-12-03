/**
 * The Table Toolbar's filters as an API list query, for the pages the API
 * filters (`apps/api/docs/table-filter-api.md` §1.1).
 *
 * The page names, per field, which parameters it speaks; the filter's
 * operator picks among them:
 *
 *   search  contains → q, does not contain → qNot
 *   list    any of → x[], none of → xNot[], empty / filled → xEmpty
 *   pair    a field with two values the API takes as one parameter
 *           (shift, active, …): one → that value, both → no filter, none of
 *           one → the other, none of both → nothing can match
 *   text    contains → x, is → xIs, empty / filled → xEmpty
 *   day · month · range   date, month (`YYYY-MM`), from + to
 *
 * Pure, so `table-filter-query.test.ts` covers it. The values are the
 * options' own (ids, enum literals), which is what the API filters on.
 */

import type { Filter } from "./table-filter";

type Sent = string | boolean;

export type QuerySpec =
  | { kind: "search" }
  | {
      kind: "list";
      param: string;
      emptyParam?: string;
      /**
       * The values are ids the API checks as uuids: one that is not shaped
       * like one (a hand-edited link) is left out rather than sent, since the
       * API would refuse the whole list for it.
       */
      uuid?: boolean;
    }
  | {
      kind: "pair";
      param: string;
      /** Each of the two options, and what the API is sent for it. */
      values: Readonly<Record<string, Sent>>;
    }
  | { kind: "text"; param: string; isParam?: string; emptyParam?: string }
  | { kind: "day"; param: string }
  | { kind: "month"; param: string }
  | { kind: "range"; from: string; to: string };

export type QuerySpecs = Readonly<Record<string, QuerySpec>>;

export type ApiQuery = Record<string, Sent | string[]>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** "Nothing can match": the one answer the API has no parameter for. */
const IMPOSSIBLE = Symbol("impossible");

function pairQuery(
  spec: Extract<QuerySpec, { kind: "pair" }>,
  filter: Filter
): ApiQuery | typeof IMPOSSIBLE {
  if (filter.op !== "any" && filter.op !== "none") return {};
  const all = Object.keys(spec.values);
  const chosen = new Set(filter.value);
  const kept =
    filter.op === "any"
      ? all.filter((v) => chosen.has(v))
      : all.filter((v) => !chosen.has(v));
  if (kept.length === all.length) return {};
  if (!kept.length) return filter.op === "none" ? IMPOSSIBLE : {};
  return { [spec.param]: spec.values[kept[0]!]! };
}

function emptiness(
  param: string | undefined,
  filter: Filter
): ApiQuery | undefined {
  if (!param || (filter.op !== "empty" && filter.op !== "filled"))
    return undefined;
  return { [param]: filter.op === "empty" };
}

function oneQuery(
  spec: QuerySpec,
  filter: Filter
): ApiQuery | typeof IMPOSSIBLE {
  switch (spec.kind) {
    case "search":
      if (filter.op === "contains") return { q: filter.value };
      if (filter.op === "ncontains") return { qNot: filter.value };
      return {};
    case "list": {
      if (filter.op !== "any" && filter.op !== "none")
        return emptiness(spec.emptyParam, filter) ?? {};
      const values = spec.uuid
        ? filter.value.filter((v) => UUID.test(v))
        : [...filter.value];
      return values.length
        ? { [filter.op === "any" ? spec.param : `${spec.param}Not`]: values }
        : {};
    }
    case "pair":
      return pairQuery(spec, filter);
    case "text":
      if (filter.op === "contains") return { [spec.param]: filter.value };
      if (filter.op === "is" && spec.isParam)
        return { [spec.isParam]: filter.value };
      return emptiness(spec.emptyParam, filter) ?? {};
    case "day":
      return filter.op === "range" && filter.value.from
        ? { [spec.param]: filter.value.from }
        : {};
    case "month":
      return filter.op === "range" && filter.value.from
        ? { [spec.param]: filter.value.from.slice(0, 7) }
        : {};
    case "range":
      if (filter.op !== "range") return {};
      return {
        ...(filter.value.from ? { [spec.from]: filter.value.from } : {}),
        ...(filter.value.to ? { [spec.to]: filter.value.to } : {}),
      };
  }
}

/**
 * The query `filters` ask the API for, or `null` when no row can match (none
 * of both values of a two-valued field): the caller shows an empty list
 * rather than asking. Filters with no spec, and operators a spec does not
 * speak, add nothing.
 */
export function filtersToQuery(
  filters: readonly Filter[],
  specs: QuerySpecs
): ApiQuery | null {
  const query: ApiQuery = {};
  for (const filter of filters) {
    const spec = specs[filter.key];
    if (!spec) continue;
    const part = oneQuery(spec, filter);
    if (part === IMPOSSIBLE) return null;
    Object.assign(query, part);
  }
  return query;
}

/** The same query as URL parameters, for an export fetched by hand. */
export function queryToParams(query: ApiQuery): URLSearchParams {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query))
    for (const v of Array.isArray(value) ? value : [value])
      params.append(key, String(v));
  return params;
}
