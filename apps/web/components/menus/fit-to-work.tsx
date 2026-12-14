"use client";

import * as React from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import {
  ChevronDown,
  ChevronsUpDown,
  ChevronUp,
  Clock,
  Download,
  RefreshCcw,
  Search,
} from "lucide-react";

import {
  draftRaw,
  FTW_FILTER_SPEC,
  PAGE_SIZES,
  parseFilter,
  type EmployeeStatus,
  type FtwFilterField,
  type PageSize,
  type Sort,
} from "@universe/contracts";

import type { AccessMode } from "@/lib/access";
import { errorMessage, fetchFile } from "@/lib/api";
import { localToday } from "@/lib/employees-filters";
import { menuSections, pillItems } from "@/lib/filters";
import { ftwFilterFields, halfNow, shiftRaw } from "@/lib/ftw-filters";
import {
  ftwQuery,
  ftwListState as list,
  type FtwListState,
} from "@/lib/ftw-url-state";
import { fmt, useI18n } from "@/lib/i18n";
import { masterOptionsQueryOptions } from "@/lib/queries/master";
import {
  ftwKey,
  ftwQueryOptions,
  syncFtw,
  type FtwRow,
} from "@/lib/queries/readiness";
import { cn } from "@/lib/utils";
import { Badge, type BadgeVariant } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { FilterBar } from "@/components/ui/filter-bar";
import { Pagination } from "@/components/ui/pagination";
import {
  FootSum,
  Fresh,
  PageTitle,
  Panel,
  PanelFoot,
} from "@/components/ui/panel";
import { SearchInput } from "@/components/ui/search-input";
import { StateBox } from "@/components/ui/state-box";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { TableSkeleton } from "@/components/ui/table-skeleton";
import { useToast } from "@/components/ui/toast";

import {
  FTW_CAT_BADGE as CAT_BADGE,
  ftwCatOf as catOf,
  ftwDecisionBadge as decisionBadge,
  ftwShiftLabel as shiftLabel,
  ftwSleepClass as sleepClass,
  ftwSleepText as sleepText,
} from "./fit-to-work-shared";

type Strip = "ok" | "bad" | "na";

const STRIP_CLS: Record<Strip, string> = {
  ok: "bg-[rgba(23,206,100,.75)]",
  bad: "bg-[rgba(233,155,42,.85)]",
  na: "bg-(--fill-hover-strong)",
};

/**
 * A column header that sorts the whole result on the server (ADR-0012): the
 * click is first direction, reverse, default, and `aria-sort` says which.
 */
function SortHead({
  label,
  column,
  sort,
  onSort,
}: {
  label: React.ReactNode;
  column: string;
  sort: Sort | null | undefined;
  onSort: (column: string) => void;
}) {
  const active = sort?.column === column ? sort.direction : null;
  return (
    <TableHead
      aria-sort={
        active ? (active === "asc" ? "ascending" : "descending") : "none"
      }
    >
      <button
        type="button"
        onClick={() => onSort(column)}
        className="inline-flex cursor-pointer items-center gap-1.5 uppercase hover:text-(--color-primary-bright)"
      >
        {label}
        {active === "asc" ? (
          <ChevronUp className="size-3.5" />
        ) : active === "desc" ? (
          <ChevronDown className="size-3.5" />
        ) : (
          <ChevronsUpDown className="size-3.5 text-(--text-tertiary)" />
        )}
      </button>
    </TableHead>
  );
}

/** Long enough not to fire on every keystroke, short enough to feel live. */
const SEARCH_DEBOUNCE_MS = 250;

export function FitToWorkMenu({ mode }: { mode: AccessMode }) {
  const { t, lang } = useI18n();

  /* The Karyawan screen's badge, so a person reads the same colour on both. */
  function empStatusBadge(row: FtwRow) {
    if (!row.employeeStatus) return "—";
    if (row.inductionHold)
      return (
        <Badge variant="info" dot title={t.stStandbyInductionHint}>
          {t.stStandbyInduction}
        </Badge>
      );
    const map: Record<EmployeeStatus, { v: BadgeVariant; l: string }> = {
      aktif: { v: "success", l: t.stAktif },
      standby: { v: "warning", l: t.stStandby },
      nonaktif: { v: "danger", l: t.stNonaktif },
    };
    const m = map[row.employeeStatus];
    return (
      <Badge variant={m.v} dot>
        {m.l}
      </Badge>
    );
  }
  const { pushToast } = useToast();
  const queryClient = useQueryClient();

  /* The URL is the one source of truth for what the screen shows, read through
     the parser the route's prefetch uses so both build the same query key
     (ADR-0012). */
  const searchParams = useSearchParams();
  const state = React.useMemo(() => list.parse(searchParams), [searchParams]);
  const { page, pageSize } = state;

  /* The native `history.replaceState`, which Next syncs into `useSearchParams`
     without a server round trip; `null` state, as Next skips the sync for one
     carrying its own marker. */
  const update = React.useCallback((next: FtwListState) => {
    const qs = list.serialize(next);
    window.history.replaceState(
      null,
      "",
      qs ? `${window.location.pathname}?${qs}` : window.location.pathname
    );
  }, []);

  /* The search box keeps what is typed; only the debounced value reaches the
     URL. `lastQ` tells our own write apart from Back or a link changing `q`. */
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

  /* No automatic refetch: the list does not reshuffle while it is read. The
     app-wide refetch on returning to the tab stays. */
  const listQ = useQuery({
    ...ftwQueryOptions(ftwQuery(state)),
    placeholderData: keepPreviousData,
  });
  const rows = React.useMemo(() => listQ.data?.rows ?? [], [listQ.data]);
  const total = listQ.data?.total ?? 0;
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const range = total
    ? `${(page - 1) * pageSize + 1}–${Math.min(total, page * pageSize)}`
    : "0";

  /* A page past the end lands on the new last page; until it does, the
     skeleton stands in for the empty state. */
  const pastEnd =
    !!listQ.data && !listQ.isPlaceholderData && list.isPastEnd(state, total);
  React.useEffect(() => {
    if (pastEnd) update(list.clampPage(state, total));
  }, [pastEnd, state, total, update]);

  /* The next page is fetched ahead of the click that asks for it. */
  React.useEffect(() => {
    if (listQ.isPlaceholderData || page >= pageCount) return;
    void queryClient.prefetchQuery(
      ftwQueryOptions(ftwQuery(list.withPage(state, page + 1)))
    );
  }, [queryClient, state, page, pageCount, listQ.isPlaceholderData]);

  const sync = useMutation({
    mutationFn: syncFtw,
    onSuccess: (result) => {
      void queryClient.invalidateQueries({ queryKey: ftwKey });
      /* The count that answers "did my sync find anything": every pass
         upserts the whole window, so `upserted` is near-constant and a sync
         that pulled thirty late uploads used to look like one that pulled
         nothing. */
      pushToast(
        "success",
        t.refreshDoneT,
        result.inserted
          ? `${result.inserted} ${t.ftwSyncNew} · ${result.upserted} ${t.ftwSyncSeen}`
          : `${t.ftwSyncNone} · ${result.upserted} ${t.ftwSyncSeen}`
      );
    },
    onError: (error) =>
      pushToast("error", t.navFtw, errorMessage(error, t.ftwLoadErr)),
  });

  const [exporting, setExporting] = React.useState(false);

  /** Every row the search and filters match, in the list's order, from the API. */
  async function exportSheet() {
    setExporting(true);
    try {
      // fetchFile, not Eden: Treaty decodes an unrecognised body as text and
      // mangles the workbook past recovery (lib/api.ts).
      const qs = list.toExportQuery(state);
      const { blob, filename } = await fetchFile(
        `/v1/fit-to-work/export${qs ? `?${qs}` : ""}`
      );
      const name = filename ?? "ftw.xlsx";
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = name;
      a.click();
      URL.revokeObjectURL(url);
      pushToast(
        "success",
        t.toastExportT,
        fmt(t.ftwExportDone, { name, count: total })
      );
    } catch (error) {
      pushToast(
        "error",
        t.toastExportT,
        error instanceof Error ? error.message : t.ftwLoadErr
      );
    } finally {
      setExporting(false);
    }
  }

  const loc = lang === "en" ? "en-GB" : "id-ID";
  const dLabel = (iso: string) =>
    new Date(`${iso}T00:00:00`).toLocaleDateString(loc, {
      day: "2-digit",
      month: "short",
      year: "numeric",
    });

  const syncedLabel = listQ.data?.lastSyncedAt
    ? new Date(listQ.data.lastSyncedAt).toLocaleTimeString(loc, {
        hour: "2-digit",
        minute: "2-digit",
      })
    : "—";

  /* The browser's calendar marks today in the picker and bounds it; the API
     decides what "today" and "now" are for the list. */
  const today = localToday();
  /* The register's catalogues: selection lists the `fit-to-work` grant reads. */
  const departments = useQuery(masterOptionsQueryOptions("departemen"));
  const positions = useQuery(masterOptionsQueryOptions("jabatan"));
  const messes = useQuery(masterOptionsQueryOptions("mess"));
  const catalogues = React.useMemo(() => {
    const opts = (data?: readonly { id: string; name: string }[]) =>
      (data ?? []).map((o) => ({ value: o.id, label: o.name }));
    return {
      department: opts(departments.data),
      position: opts(positions.data),
      mess: opts(messes.data),
    };
  }, [departments.data, positions.data, messes.data]);
  const filterFields = React.useMemo(
    () => ftwFilterFields(t, { today, catalogues }),
    [t, today, catalogues]
  );
  /* The pills name Shift's default as the half now. */
  const pillFields = React.useMemo(
    () =>
      ftwFilterFields(t, { today, catalogues, withNow: true, now: halfNow() }),
    [t, today, catalogues]
  );
  const filterItems = pillItems(pillFields, state.filters);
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
    choice: {
      searchLabel: t.faSkillSearch,
      clearLabel: t.faSkillClear,
      noMatchLabel: t.faSkillNoMatch,
      closeLabel: t.btnClose,
    },
  };

  /* Shift narrows the empty list on its own: the clock chose it, not the
     reader. The API says what every half would show. */
  const allHalves = listQ.data?.totalAllHalves ?? 0;
  const shiftOnly = rows.length === 0 && allHalves > 0;
  const shiftHalf = state.filters.shift;
  const narrowed =
    state.q !== "" ||
    state.page > 1 ||
    Object.keys(state.filters).some((k) => k !== "shift" && k !== "date") ||
    (shiftHalf?.type === "choice" && !(shiftHalf.values[0] === "now"));

  return (
    <div className="flex flex-col gap-6">
      {/* The sync sits above the freshness line it governs: pressing it is
          what moves that clock. Export sits at the right end of the search row,
          with the other actions over the rows. */}
      <PageTitle title={t.navFtw} sub={t.ftwSub}>
        <div className="flex flex-col items-end gap-2">
          {mode === "manage" ? (
            <Button
              variant="secondary"
              onClick={() => sync.mutate()}
              disabled={sync.isPending}
            >
              <RefreshCcw className={cn(sync.isPending && "animate-spin")} />
              {t.ftwSync}
            </Button>
          ) : null}
          <Fresh>
            {t.dataAsOf}&nbsp;
            <b className="font-mono text-(--text-secondary)">{syncedLabel}</b>
          </Fresh>
        </div>
      </PageTitle>

      <Panel>
        <FilterBar
          fields={filterFields}
          menu={(q) => menuSections(filterFields, state.filters, q)}
          items={filterItems}
          labels={filterLabels}
          onApply={(key, draft) => {
            const field = filterFields.find((f) => f.key === key);
            if (!field) return;
            const raw =
              key === "shift"
                ? shiftRaw(draft.operator, draft.value)
                : draftRaw(draft.operator, draft.value);
            const next =
              raw === "all"
                ? ({ type: "all" } as const)
                : parseFilter(
                    field.type,
                    raw,
                    FTW_FILTER_SPEC[key as FtwFilterField]
                  );
            if (next) update(list.withFilter(state, key, next));
          }}
          onRemove={(key) => update(list.withoutFilter(state, key))}
          onClear={() => update(list.withoutFilters(state))}
          search={
            <SearchInput
              className="w-[280px] max-sm:w-full"
              placeholder={t.searchOp}
              aria-label={t.searchOp}
              value={qInput}
              onChange={(e) => setQInput(e.target.value)}
              onClear={() => {
                lastQ.current = "";
                setQInput("");
                update(list.withSearch(state, ""));
              }}
              clearLabel={t.clearSearch}
            />
          }
          actions={
            <Button
              variant="secondary"
              onClick={exportSheet}
              disabled={exporting || !total}
            >
              <Download />
              {t.export}
            </Button>
          }
        />

        {listQ.isPending || pastEnd ? (
          <TableSkeleton rows={8} />
        ) : listQ.isError ? (
          <StateBox
            icon={<Search className="text-primary-bright" />}
            title={t.ftwLoadErr}
            body={errorMessage(listQ.error, t.ftwLoadErr)}
          />
        ) : rows.length ? (
          <div className="overflow-x-auto">
            <Table className="min-w-360">
              <TableHeader>
                <tr>
                  <TableHead>{t.thOperator}</TableHead>
                  <TableHead>{t.thCompany}</TableHead>
                  <TableHead>{t.thDept}</TableHead>
                  <TableHead>{t.thPos}</TableHead>
                  <TableHead>{t.cmMess}</TableHead>
                  <TableHead>{t.thEmpStatus}</TableHead>
                  <TableHead>{t.thRoster}</TableHead>
                  <TableHead>{t.thShift}</TableHead>
                  <SortHead
                    label={t.thSleep}
                    column="sleep"
                    sort={state.sort}
                    onSort={(column) => update(list.withSort(state, column))}
                  />
                  <TableHead>{t.thStatus}</TableHead>
                  <TableHead>{t.cmFtw}</TableHead>
                  <SortHead
                    label={t.lblDate}
                    column="date"
                    sort={state.sort}
                    onSort={(column) => update(list.withSort(state, column))}
                  />
                  <SortHead
                    label={t.thSendTime}
                    column="sentAt"
                    sort={state.sort}
                    onSort={(column) => update(list.withSort(state, column))}
                  />
                  <TableHead>{t.thHist}</TableHead>
                </tr>
              </TableHeader>
              <TableBody>
                {rows.map((r) => {
                  const rowCat = catOf(r.sleepCategory);
                  const strip = r.strip as Strip[];
                  const bad = strip.filter((s) => s === "bad").length;
                  return (
                    <TableRow key={`${r.nik}-${r.date}`}>
                      {/* Name over NIK in one cell, as the allocation plan
                          shows its crew. */}
                      <TableCell>
                        <b
                          className="block truncate text-[13px] font-semibold"
                          title={r.name}
                        >
                          {r.name}
                        </b>
                        <span className="block font-mono text-xs text-(--text-tertiary) tabular-nums">
                          {r.nik}
                        </span>
                      </TableCell>
                      <TableCell>{r.company ?? "—"}</TableCell>
                      <TableCell>{r.department ?? "—"}</TableCell>
                      <TableCell>{r.position ?? "—"}</TableCell>
                      <TableCell>{r.mess ?? "—"}</TableCell>
                      {/* Whether this person is on a unit today at all. On
                          2026-10-03 two of the fifteen refusals here were
                          standby for induction — no unit, so not on the
                          dashboard's count — and nothing on the row said so. */}
                      <TableCell>{empStatusBadge(r)}</TableCell>
                      {/* The roster's own code, beside the upload's half of
                          the day, because the two answer different questions:
                          this one says which shift the person was on, and the
                          next says when they filed. Two operators filing at
                          04:26 look alike without it even when one is on days
                          and the other is filing early for tonight. */}
                      <TableCell className="font-mono">
                        {r.rosterCode ?? "—"}
                      </TableCell>
                      <TableCell>{shiftLabel(r, t)}</TableCell>
                      <TableCell className={sleepClass(rowCat)}>
                        {sleepText(r.sleepMinutes)}
                      </TableCell>
                      <TableCell>
                        <Badge variant={CAT_BADGE[rowCat]} dot>
                          {r.sleepCategory ?? t.ftwStatBelum}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        {r.ftwDecision ? (
                          <Badge variant={decisionBadge(r.ftwDecision)}>
                            {r.ftwDecision}
                          </Badge>
                        ) : (
                          "—"
                        )}
                      </TableCell>
                      <TableCell className="font-mono whitespace-nowrap">
                        {dLabel(r.date)}
                      </TableCell>
                      {/* The upload time is where lateness is legible, so the
                          flag sits on it rather than in a column of its own. */}
                      <TableCell className="font-mono whitespace-nowrap">
                        {r.sentAt ? (
                          r.late ? (
                            <Badge variant="warning" dot>
                              {r.sentAt.slice(11, 16)}
                            </Badge>
                          ) : (
                            r.sentAt.slice(11, 16)
                          )
                        ) : (
                          "—"
                        )}
                      </TableCell>
                      <TableCell>
                        <div className="flex items-center gap-1">
                          {strip.map((s, i) => (
                            <i
                              key={i}
                              className={cn(
                                "size-2.5 flex-none rounded-[3px]",
                                STRIP_CLS[s]
                              )}
                            />
                          ))}
                          <span className="ml-1.5 text-xs text-(--text-tertiary)">
                            {bad === 0 ? t.histStable : `${bad}${t.histBad}`}
                          </span>
                        </div>
                        <Link
                          href={`/fit-to-work?q=${encodeURIComponent(r.nik)}&date=last.30&shift=all`}
                          className="mt-1 inline-block text-xs"
                        >
                          {t.ftwSeeAll}
                        </Link>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        ) : shiftOnly ? (
          /* The shift the clock chose is what emptied the list, so the screen
             says so and offers the way out, instead of looking like missing
             data. */
          <StateBox
            icon={<Clock className="text-primary-bright" />}
            title={fmt(t.ftwNoShiftT, {
              n:
                shiftHalf?.type === "choice" && shiftHalf.values[0] !== "now"
                  ? shiftHalf.values[0]
                  : halfNow(),
            })}
            body={t.ftwNoShiftB}
          >
            <Button
              variant="secondary"
              onClick={() =>
                update(list.withFilter(state, "shift", { type: "all" }))
              }
            >
              {t.ftwShowAllShifts} ({allHalves})
            </Button>
          </StateBox>
        ) : (
          <StateBox
            icon={<Search className="text-primary-bright" />}
            title={t.noResTitle}
            body={t.ftwEmptyB}
          >
            {narrowed ? (
              <Button
                variant="secondary"
                className="mx-auto"
                onClick={() => {
                  lastQ.current = "";
                  setQInput("");
                  update(list.resetView(state));
                }}
              >
                {t.empResetF}
              </Button>
            ) : null}
          </StateBox>
        )}

        <PanelFoot>
          <FootSum>
            {t.attSumA} <b>{range}</b> {t.attSumB} <b>{total}</b> {t.ftwSumLogs}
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
      </Panel>
    </div>
  );
}
