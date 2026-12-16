"use client";

import * as React from "react";
import { notFound, useSearchParams } from "next/navigation";
import {
  keepPreviousData,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import {
  Check,
  ChevronDown,
  Download,
  FileSpreadsheet,
  Search,
  SearchX,
  TriangleAlert,
} from "lucide-react";

import {
  draftRaw,
  PAGE_SIZES,
  parseFilter,
  REPORT_COLUMNS,
  REPORT_KINDS,
  REPORT_LISTS_PEOPLE,
  REPORT_NEEDS_BOARD,
  REPORT_TODAY_ONLY,
  reportFilterSpec,
  type PageSize,
  type ReportKind,
} from "@universe/contracts";

import { errorMessage, fetchFile } from "@/lib/api";
import { localToday } from "@/lib/employees-filters";
import { menuSections, pillItems } from "@/lib/filters";
import { fmt, reportDescription, reportLabel, useI18n } from "@/lib/i18n";
import {
  reportDepartmentsQueryOptions,
  reportQueryOptions,
} from "@/lib/queries/reports";
import { reportFilterFields } from "@/lib/report-filters";
import {
  isNarrowed,
  reportHref,
  reportListState,
  reportQuery,
  type ReportListState,
} from "@/lib/report-url-state";
import { cn } from "@/lib/utils";
import { useRole } from "@/components/providers/role-context";
import { Button } from "@/components/ui/button";
import {
  DropMenu,
  DropMenuLink,
  DropMenuWrap,
} from "@/components/ui/drop-menu";
import { FilterBar } from "@/components/ui/filter-bar";
import { Pagination } from "@/components/ui/pagination";
import { FootSum, PageTitle, Panel, PanelFoot } from "@/components/ui/panel";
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

const SEARCH_DEBOUNCE_MS = 250;

/**
 * The six reports, each with what it is for, a pick away from the title of the
 * one on screen. Each is a link: a report is a page of its own, and the link
 * carries the day, shift and filters the carry rules allow.
 */
function ReportSwitch({
  kind,
  state,
}: {
  kind: ReportKind;
  state: ReportListState;
}) {
  const { t } = useI18n();
  const [open, setOpen] = React.useState(false);
  const close = React.useCallback(() => setOpen(false), []);
  return (
    <DropMenuWrap open={open} onClose={close}>
      <Button
        variant="secondary"
        size="sm"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        {t.rptSwitch}
        <ChevronDown />
      </Button>
      <DropMenu
        open={open}
        aria-label={t.rptPick}
        className="right-auto left-0 w-[min(26rem,calc(100vw-3rem))]"
      >
        {REPORT_KINDS.map((k) => (
          <DropMenuLink
            key={k}
            href={reportHref(k, state, kind)}
            aria-current={k === kind ? "page" : undefined}
            onClick={close}
            className="h-auto items-start py-2.5"
          >
            <span className="flex min-w-0 flex-col gap-0.5">
              <span className="text-(--text-primary)">{reportLabel(t, k)}</span>
              <span className="text-xs leading-relaxed font-normal text-(--text-secondary)">
                {reportDescription(t, k)}
              </span>
            </span>
            <Check
              aria-hidden
              strokeWidth={2.5}
              className={cn(
                "mt-0.5 ml-auto flex-none text-(--color-primary-bright)",
                k === kind ? "opacity-100" : "opacity-0"
              )}
            />
          </DropMenuLink>
        ))}
      </DropMenu>
    </DropMenuWrap>
  );
}

/**
 * One report: its title (and the pick of another), its filters, a page of its rows and its workbook
 * (spec #214). The URL is the one source of truth for what is shown, read
 * through the parser the route's prefetch uses so both build the same query
 * key (ADR-0012).
 */
function ReportSheet({ kind }: { kind: ReportKind }) {
  const { t } = useI18n();
  const { pushToast } = useToast();
  const queryClient = useQueryClient();
  const list = reportListState(kind);
  const searchParams = useSearchParams();
  const state = React.useMemo(
    () => list.parse(searchParams),
    [list, searchParams]
  );
  const { page, pageSize } = state;

  /* The native `history.replaceState`, which Next syncs into `useSearchParams`
     without a server round trip; `null` state, as Next skips the sync for one
     carrying its own marker. */
  const update = React.useCallback(
    (next: ReportListState) => {
      const qs = list.serialize(next);
      window.history.replaceState(
        null,
        "",
        qs ? `${window.location.pathname}?${qs}` : window.location.pathname
      );
    },
    [list]
  );

  /* A report about the whole day carries no date and no shift in its address:
     an old or hand-edited one that does opens today's sheet, then drops them. */
  React.useEffect(() => {
    if (
      REPORT_TODAY_ONLY[kind] &&
      (searchParams.has("date") || searchParams.has("shift"))
    )
      update(state);
  }, [kind, searchParams, state, update]);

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
  }, [qInput, list, state, update]);

  /* The box follows at once: waiting for the debounce would leave the old word
     in it over the new rows. */
  function setSearch(q: string, next: ReportListState) {
    lastQ.current = q;
    setQInput(q);
    update(next);
  }

  const listQ = useQuery({
    ...reportQueryOptions(kind, reportQuery(kind, state)),
    placeholderData: keepPreviousData,
  });
  const rows = listQ.data?.rows ?? [];
  const total = listQ.data?.total ?? 0;
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  /* The rows on screen number from the page they were read as, which during a
     page change is still the last one. */
  const shown = listQ.data ?? { page, pageSize };
  const first = (shown.page - 1) * shown.pageSize;
  const range = rows.length ? `${first + 1}–${first + rows.length}` : "0";

  /* A page past the end lands on the new last page; until it does, the
     skeleton stands in for the empty state. */
  const pastEnd =
    !!listQ.data && !listQ.isPlaceholderData && list.isPastEnd(state, total);
  React.useEffect(() => {
    if (pastEnd) update(list.clampPage(state, total));
  }, [pastEnd, list, state, total, update]);

  /* The next page is fetched ahead of the click that asks for it. */
  React.useEffect(() => {
    if (listQ.isPlaceholderData || page >= pageCount) return;
    void queryClient.prefetchQuery(
      reportQueryOptions(
        kind,
        reportQuery(kind, list.withPage(state, page + 1))
      )
    );
  }, [
    queryClient,
    kind,
    list,
    state,
    page,
    pageCount,
    listQ.isPlaceholderData,
  ]);

  const [exporting, setExporting] = React.useState(false);

  /** Every row of the report, not the page, from the API. */
  async function exportSheet() {
    setExporting(true);
    try {
      // fetchFile, not Eden: Treaty decodes an unrecognised body as text and
      // mangles the workbook past recovery (lib/api.ts).
      const qs = list.toExportQuery(state);
      const { blob, filename } = await fetchFile(
        `/v1/reports/${kind}/export${qs ? `?${qs}` : ""}`
      );
      const name = filename ?? `${kind}.xlsx`;
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = name;
      a.click();
      URL.revokeObjectURL(url);
      pushToast("success", t.toastExportT, `${name} · ${total} ${t.rptRows}`);
    } catch (error) {
      pushToast(
        "error",
        t.toastExportT,
        error instanceof Error ? error.message : t.rptLoadErr
      );
    } finally {
      setExporting(false);
    }
  }

  /* The browser's calendar only marks today; the API decides what "today" and
     "now" are for the report. */
  const today = localToday();
  /* A department-scoped caller is not offered Departemen; a link naming
     another department is still sent, and the API refuses it. */
  const scoped = useRole().scope !== "all";
  const departments = useQuery(reportDepartmentsQueryOptions()).data;
  const choices = {
    today,
    scoped,
    departments,
    positions: listQ.data?.positions,
    chosen: listQ.data?.chosenPositions,
  };
  const fields = reportFilterFields(t, kind, choices);
  /* The pills say which day and desk shift the answer on screen resolved to;
     one for another view would name the wrong ones. */
  const answer = listQ.isPlaceholderData ? undefined : listQ.data;
  const pillFields = reportFilterFields(t, kind, {
    ...choices,
    date: answer?.date,
    withNow: true,
    now: answer?.shift ?? undefined,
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

  const columns = REPORT_COLUMNS[kind];
  const noBoard =
    REPORT_NEEDS_BOARD[kind] && listQ.data?.boardGenerated === false;
  const searchLabel = !REPORT_LISTS_PEOPLE[kind]
    ? t.rptSearchUnit
    : kind === "final-validation"
      ? t.rptSearchFinal
      : t.searchEmp;

  const body = (() => {
    /* Rows of the view being left say nothing when there are none: its empty
       state would read as this one's. */
    if (listQ.isPending || pastEnd || (listQ.isPlaceholderData && !rows.length))
      return <TableSkeleton />;
    if (listQ.isError)
      return (
        <StateBox
          icon={<TriangleAlert />}
          title={t.rptLoadErr}
          body={errorMessage(listQ.error, t.rptLoadErr)}
        />
      );
    if (noBoard)
      return (
        <StateBox
          icon={<FileSpreadsheet />}
          title={t.rptNoBoardT}
          body={t.rptNoBoardB}
        />
      );
    if (!rows.length && isNarrowed(kind, state, scoped))
      return (
        <StateBox
          icon={<Search className="text-(--color-primary-bright)" />}
          title={t.noResTitle}
          body={t.rptNoMatchB}
        >
          <Button
            variant="secondary"
            className="mx-auto"
            onClick={() => setSearch("", list.resetView(state))}
          >
            {t.fltClearAll}
          </Button>
        </StateBox>
      );
    if (!rows.length)
      return (
        <StateBox icon={<SearchX />} title={t.rptEmptyT} body={t.rptEmptyB} />
      );
    return (
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="w-14 text-center">{t.cmNo}</TableHead>
            {columns.map((c) => (
              <TableHead key={c.key}>{c.header}</TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row, i) => (
            <TableRow key={`${row.nik ?? row.unit}-${first + i}`}>
              <TableCell className="text-center font-mono text-(--text-secondary)">
                {first + i + 1}
              </TableCell>
              {columns.map((c) => (
                <TableCell
                  key={c.key}
                  className={cn(
                    (c.key === "nik" || c.key === "jamIn") && "font-mono",
                    c.key === "unit" && "font-semibold"
                  )}
                >
                  {row[c.key] || "—"}
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    );
  })();

  return (
    <div className="flex flex-col gap-6">
      <PageTitle
        title={reportLabel(t, kind)}
        titleAction={<ReportSwitch kind={kind} state={state} />}
        sub={reportDescription(t, kind)}
      />

      <Panel>
        <FilterBar
          className="mb-3"
          fields={fields}
          menu={(q) => menuSections(fields, state.filters, q)}
          items={pillItems(
            pillFields.filter((f) => !f.hidden),
            state.filters
          )}
          labels={filterLabels}
          onApply={(key, draft) => {
            const field = fields.find((f) => f.key === key);
            if (!field) return;
            const next = parseFilter(
              field.type,
              draftRaw(draft.operator, draft.value),
              reportFilterSpec(kind)[key]
            );
            if (next) update(list.withFilter(state, key, next));
          }}
          onRemove={(key) => update(list.withoutFilter(state, key))}
          onClear={() => update(list.withoutFilters(state))}
          search={
            <SearchInput
              className="w-[280px] max-sm:w-full"
              placeholder={searchLabel}
              aria-label={searchLabel}
              value={qInput}
              onChange={(e) => setQInput(e.target.value)}
              onClear={() => setSearch("", list.withSearch(state, ""))}
              clearLabel={t.clearSearch}
            />
          }
          actions={
            <Button
              variant="secondary"
              onClick={exportSheet}
              disabled={
                exporting || !total || listQ.isError || listQ.isPlaceholderData
              }
            >
              <Download />
              {t.rptExport}
            </Button>
          }
        />

        {body}

        {total && !listQ.isError ? (
          <PanelFoot>
            <div className="flex min-w-0 flex-[1_1_22rem] flex-col gap-1">
              <FootSum>
                <b>{range}</b> / <b>{total}</b> {t.rptRows}
              </FootSum>
              {/* How the readiness columns are read: under the rows they
                  describe, not between the filters and the table. */}
              {REPORT_LISTS_PEOPLE[kind] ? (
                <p className="text-xs leading-relaxed text-(--text-tertiary)">
                  {REPORT_TODAY_ONLY[kind] ? t.rptTodayNote : t.rptNowNote}
                </p>
              ) : null}
            </div>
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

/**
 * A report's page. Guarded by the `report` grant like the menu itself; the API
 * refuses every request behind it on its own.
 */
export function ReportSheetMenu({ kind }: { kind: ReportKind }) {
  const { access } = useRole();
  if (!access("report")) notFound();
  return <ReportSheet kind={kind} />;
}
