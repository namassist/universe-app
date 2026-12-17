"use client";

import * as React from "react";
import { useSearchParams } from "next/navigation";
import {
  keepPreviousData,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { CalendarX, Search, SearchX, TriangleAlert } from "lucide-react";

import {
  draftRaw,
  LEADERBOARD_FILTER_SPEC,
  LEADERBOARD_MAX_DAYS,
  PAGE_SIZES,
  parseFilter,
  type PageSize,
} from "@universe/contracts";

import { errorMessage } from "@/lib/api";
import { menuSections, pillItems } from "@/lib/filters";
import { fmt, menuLabel, useI18n } from "@/lib/i18n";
import { leaderboardFilterFields } from "@/lib/leaderboard-filters";
import {
  pickerView,
  readPeriod,
  type Period,
  type PeriodKind,
  type PickedPeriod,
} from "@/lib/leaderboard-period";
import {
  leaderboardQuery,
  leaderboardListState as list,
  type LeaderboardListState,
} from "@/lib/leaderboard-url-state";
import {
  leaderboardDepartmentsQueryOptions,
  leaderboardQueryOptions,
} from "@/lib/queries/leaderboard";
import { useRole } from "@/components/providers/role-context";
import { Button } from "@/components/ui/button";
import { FilterBar } from "@/components/ui/filter-bar";
import { Pagination } from "@/components/ui/pagination";
import {
  FootSum,
  PageTitle,
  Panel,
  PanelFoot,
  Toolbar,
  ToolbarGroup,
  ToolbarTitle,
} from "@/components/ui/panel";
import { SearchInput } from "@/components/ui/search-input";
import { Segmented, SegmentedButton } from "@/components/ui/segmented";
import { StateBox } from "@/components/ui/state-box";
import { TableSkeleton } from "@/components/ui/table-skeleton";

import { PeriodControls } from "./leaderboard-period";
import { Podium } from "./leaderboard-podium";
import { boardTabs } from "./leaderboard-rows";
import { LeaderboardTable } from "./leaderboard-table";

const SEARCH_DEBOUNCE_MS = 250;

/**
 * Peringkat Operator: a week, a month or a custom range of settled points,
 * for one unit type or all of them — the top three on a podium, everyone in a
 * ranked table beneath, a page at a time.
 *
 * Read-only. Nothing here scores: the ledger is written by the API as each
 * shift closes, so a shift still running is not on the leaderboard yet. Departemen
 * defines the leaderboard: operators are ranked among the chosen departments.
 * A role scoped to one department is not offered it; the API applies theirs,
 * and refuses an address naming another.
 *
 * The URL is the one source of truth for what is shown, read through the
 * parser the route's prefetch uses so both build the same query key
 * (ADR-0012). The API ranks the whole leaderboard before it searches and
 * pages it, so the search and the pager move no rank and not the podium.
 */
export function LeaderboardMenu() {
  const { t } = useI18n();
  const { scope } = useRole();
  const queryClient = useQueryClient();
  const searchParams = useSearchParams();
  const state = React.useMemo(() => list.parse(searchParams), [searchParams]);
  const { from, to, unitType, page, pageSize } = state;

  /* The native `history.replaceState`, which Next syncs into `useSearchParams`
     without a server round trip; `null` state, as Next skips the sync for one
     carrying its own marker. */
  const update = React.useCallback((next: LeaderboardListState) => {
    window.history.replaceState(
      null,
      "",
      `${window.location.pathname}?${list.serialize(next)}`
    );
  }, []);

  /* The search box keeps what is typed; only the debounced value reaches the
     URL. `lastQ` tells our own write apart from a link changing `q`. */
  const [qInput, setQInput] = React.useState(state.q);
  const lastQ = React.useRef(state.q);
  React.useEffect(() => {
    if (state.q !== lastQ.current) {
      lastQ.current = state.q;
      setQInput(state.q);
    }
  }, [state.q]);
  React.useEffect(() => {
    const next = qInput.trim();
    if (next === lastQ.current) return;
    const timer = setTimeout(() => {
      lastQ.current = next;
      update(list.withSearch(state, next));
    }, SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [qInput, state, update]);

  /* The box follows at once, not after the debounce. */
  function clearSearch() {
    lastQ.current = "";
    setQInput("");
    update(list.withSearch(state, ""));
  }

  /* Hapus semua under an empty table: the departments go with the search. */
  function clearNarrowing() {
    lastQ.current = "";
    setQInput("");
    update(list.clearNarrowing(state));
  }

  const [picked, setPicked] = React.useState<PickedPeriod | null>(null);
  const written = { from, to };
  const picker = pickerView(written, picked);
  /* A range the API would refuse stays in the picker and is not written. */
  function changePeriod(kind: PeriodKind, next: Period) {
    const readable = readPeriod(next.from, next.to);
    setPicked({ kind, period: next, at: readable ?? written });
    if (readable) update(list.withPeriod(state, readable));
  }

  const deptQ = useQuery(leaderboardDepartmentsQueryOptions());
  /* The previous page stays up while the next loads: the tabs, title and
     podium would otherwise vanish under the click that asked for it. */
  const boardQ = useQuery({
    ...leaderboardQueryOptions(leaderboardQuery(state)),
    placeholderData: keepPreviousData,
  });
  const data = boardQ.data;
  const rows = data?.rows ?? [];
  const total = data?.total ?? 0;
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  /* The rows on screen number from the page they were read as, which during a
     page change is still the last one. */
  const shown = data ?? { page, pageSize };
  const first = (shown.page - 1) * shown.pageSize;
  const range = rows.length ? `${first + 1}–${first + rows.length}` : "0";

  /* A page past the end lands on the new last page; until it does, the
     skeleton stands in for the empty state. */
  const pastEnd =
    !!data && !boardQ.isPlaceholderData && list.isPastEnd(state, total);
  React.useEffect(() => {
    if (pastEnd) update(list.clampPage(state, total));
  }, [pastEnd, state, total, update]);

  /* The next page is fetched ahead of the click that asks for it. */
  React.useEffect(() => {
    if (boardQ.isPlaceholderData || page >= pageCount) return;
    void queryClient.prefetchQuery(
      leaderboardQueryOptions(leaderboardQuery(list.withPage(state, page + 1)))
    );
  }, [queryClient, state, page, pageCount, boardQ.isPlaceholderData]);

  const scoped = scope !== "all";
  const fields = leaderboardFilterFields(t, {
    scoped,
    departments: deptQ.data,
  });
  const filterLabels = {
    add: t.fltAdd,
    searchFields: t.fltSearchField,
    other: t.fltOther,
    noField: t.fltNoField,
    clearAll: t.fltClearAll,
    apply: t.fltApply,
    remove: t.fltRemove,
    operator: t.fltOperator,
    value: t.fltValue,
    activeFilters: t.fltActive,
    removeOne: (field: string) => fmt(t.fltRemoveOne, { field }),
    resetOne: (field: string) => fmt(t.fltResetOne, { field }),
    editOne: (field: string) => fmt(t.fltEditOne, { field }),
    locked: t.fltLocked,
    choice: {
      searchLabel: t.faSkillSearch,
      clearLabel: t.faSkillClear,
      noMatchLabel: t.faSkillNoMatch,
      closeLabel: t.btnClose,
    },
  };
  const perType = unitType !== "";
  /* A picked type with no points here keeps its tab, named by the answer. */
  const unitTypes = boardTabs(
    data?.unitTypes ?? [],
    data?.unitType?.id === unitType ? data.unitType : null
  );
  const title =
    unitTypes.find((u) => u.id === unitType)?.name ??
    /* An address naming a type nobody knows is not All units. */
    (perType ? t.lbTypes : t.lbAllTypes);

  const clearButton = (
    <Button variant="secondary" className="mx-auto" onClick={clearNarrowing}>
      {t.fltClearAll}
    </Button>
  );

  const body = (() => {
    if (picker.error)
      return (
        <StateBox
          icon={<CalendarX />}
          title={t.lbPeriod}
          body={
            picker.error === "reversed"
              ? t.lbReversed
              : fmt(t.lbTooLong, { days: LEADERBOARD_MAX_DAYS })
          }
        />
      );
    /* Rows of the view being left say nothing when there are none: its empty
       state would read as this one's. */
    if (
      boardQ.isPending ||
      pastEnd ||
      (boardQ.isPlaceholderData && !rows.length)
    )
      return <TableSkeleton />;
    if (boardQ.isError)
      return (
        <StateBox
          icon={<TriangleAlert />}
          title={t.lbLoadErr}
          body={errorMessage(boardQ.error, t.lbLoadErr)}
        />
      );
    /* Nobody on the leaderboard at all, which no search explains; a
       department choice may, and is offered to be cleared. */
    if (!boardQ.data.podium.length)
      return (
        <StateBox icon={<SearchX />} title={t.lbEmptyT} body={t.lbEmptyB}>
          {!scoped && state.filters.department ? clearButton : null}
        </StateBox>
      );
    if (!rows.length)
      return (
        <StateBox
          icon={<Search className="text-(--color-primary-bright)" />}
          title={t.noResTitle}
          body={t.lbNoMatchB}
        >
          {clearButton}
        </StateBox>
      );
    return <LeaderboardTable rows={rows} perType={perType} state={state} />;
  })();

  /* Three tiers, each beside what it acts on: the page header picks the
     board (period, department), the tabs pick a view of it (unit type), and
     the search sits on the table it narrows — so it visibly cannot reach the
     podium above it. */
  return (
    <div className="flex flex-col gap-6">
      <PageTitle title={menuLabel(t, "leaderboard")} sub={t.lbSub}>
        <ToolbarGroup className="w-full justify-start sm:w-auto sm:justify-end">
          <PeriodControls
            kind={picker.kind}
            period={picker.period}
            onChange={changePeriod}
          />
          {fields.some((f) => !f.hidden) ? (
            /* The shared pill builder, laid on the header's own row. */
            <FilterBar
              className="mb-0 w-full flex-row flex-wrap items-center gap-2 sm:w-auto"
              fields={fields}
              menu={(q) => menuSections(fields, state.filters, q)}
              items={pillItems(fields, state.filters)}
              labels={filterLabels}
              /* With no pill after it, the button is at the right edge. */
              addAlign={state.filters.department ? "start" : "end"}
              onApply={(key, draft) => {
                const next = parseFilter(
                  "choice",
                  draftRaw(draft.operator, draft.value),
                  LEADERBOARD_FILTER_SPEC.department
                );
                if (next) update(list.withFilter(state, key, next));
              }}
              onRemove={(key) => update(list.withoutFilter(state, key))}
              onClear={() => update(list.withoutFilters(state))}
            />
          ) : null}
        </ToolbarGroup>
      </PageTitle>

      <Panel>
        <Segmented
          variant="tabs"
          role="group"
          aria-label={t.lbTypes}
          className="-mt-2 mb-6"
        >
          {[{ id: "", name: t.lbAllTypes }, ...unitTypes].map((u) => (
            <SegmentedButton
              key={u.id || "all"}
              type="button"
              active={unitType === u.id}
              aria-pressed={unitType === u.id}
              onClick={() => update(list.withUnitType(state, u.id))}
            >
              {u.name}
            </SegmentedButton>
          ))}
        </Segmented>

        {picker.error || !data ? null : (
          <Podium rows={data.podium} perType={perType} />
        )}

        <Toolbar>
          <ToolbarTitle>{title}</ToolbarTitle>
          <SearchInput
            className="w-full sm:w-65"
            value={qInput}
            onChange={(e) => setQInput(e.target.value)}
            onClear={clearSearch}
            clearLabel={t.lbClear}
            placeholder={t.lbSearch}
            aria-label={t.lbSearch}
          />
        </Toolbar>

        {body}

        {total && !picker.error && !boardQ.isError ? (
          <PanelFoot>
            <FootSum>
              <b>{range}</b> / <b>{total}</b> {t.lbRows}
            </FootSum>
            <Pagination
              page={page}
              pageCount={pageCount}
              onPage={(next) => update(list.withPage(state, next))}
              per={String(pageSize)}
              perOptions={PAGE_SIZES.map(String)}
              onPer={(next) =>
                update(list.withPageSize(state, Number(next) as PageSize))
              }
            />
          </PanelFoot>
        ) : null}
      </Panel>
    </div>
  );
}
