"use client";

import * as React from "react";
import { useSearchParams } from "next/navigation";
import {
  keepPreviousData,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { ArrowLeft, Download, Search } from "lucide-react";

import {
  draftRaw,
  PAGE_SIZES,
  parseFilter,
  ROSTER_CODE_KIND,
  ROSTER_DETAIL_FILTER_SPEC,
  type PageSize,
  type RosterCode,
  type RosterDetailFilterField,
} from "@universe/contracts";

import { errorMessage, fetchBlob } from "@/lib/api";
import { menuSections, pillItems } from "@/lib/filters";
import { fmt, useI18n } from "@/lib/i18n";
import { masterOptionsQueryOptions } from "@/lib/queries/master";
import {
  rosterDaysQueryOptions,
  rosterDocumentQueryOptions,
} from "@/lib/queries/roster";
import { rosterCodeColor, rosterCodeLabel } from "@/lib/roster-data";
import { rosterDetailFilterFields } from "@/lib/roster-detail-filters";
import {
  forDocument,
  rosterDetailList as list,
  parseRosterDetail,
  rosterDetailQuery,
  serializeRosterDetail,
  type RosterDetailState,
} from "@/lib/roster-detail-url-state";
import { useNavigation } from "@/lib/use-navigation";
import { Badge } from "@/components/ui/badge";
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

import { RosterLegend } from "./roster-legend";

/** Every day of the month a `YYYY-MM-01` names, as `YYYY-MM-DD`. */
function monthDays(month: string): string[] {
  const start = new Date(`${month}T00:00:00Z`);
  const last = new Date(
    Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 0)
  ).getUTCDate();
  return Array.from(
    { length: last },
    (_, i) => `${month.slice(0, 8)}${String(i + 1).padStart(2, "0")}`
  );
}

/**
 * The four figures a supervisor actually asks for, folded out of the tally.
 *
 * Folded here rather than sent as four more fields: `kind` is resolved from the
 * code and never stored (contracts D2), so deriving it on the way out is the
 * one way the grouping cannot disagree with the codes it groups. "Away" is
 * everything that is not a shift — off, leave, sick, training, assignment —
 * because to whoever is counting a morning, they are one thing: not here.
 */
function shiftTotals(summary: { code: string; count: number }[]) {
  let day = 0;
  let night = 0;
  let away = 0;
  for (const { code, count } of summary) {
    const kind = ROSTER_CODE_KIND[code as RosterCode];
    if (kind === "day") day += count;
    else if (kind === "night") night += count;
    else away += count;
  }
  return { day, night, away, scheduled: day + night };
}

/** One number and what it counts — the summary strip's unit. */
function Figure({ label, value }: { label: string; value: number }) {
  return (
    <span className="flex items-baseline gap-1.5">
      <b className="text-lg font-bold tabular-nums">{value}</b>
      <span className="text-xs text-(--text-secondary)">{label}</span>
    </span>
  );
}

/** Long enough not to fire on every keystroke, short enough to feel live. */
const SEARCH_DEBOUNCE_MS = 250;

/**
 * One document's grid (?p= is the document id).
 *
 * Paged by the API rather than by slicing a loaded month (API design D8): a
 * month for a large department is tens of thousands of cells. The URL is the
 * one source of truth for the search, Tanggal, page and page size beside `p`
 * (ADR-0012), read through the parser the route's prefetch uses so both build
 * the same query key. `keepPreviousData` is what stops the table blanking
 * between pages.
 */
export function RosterDetail({ today }: { today: string }) {
  const { t, lang } = useI18n();
  const { pushToast } = useToast();
  const nav = useNavigation();
  const queryClient = useQueryClient();

  const searchParams = useSearchParams();
  const place = React.useMemo(
    () => parseRosterDetail(searchParams),
    [searchParams]
  );
  const { id, returnTo } = place;

  const documentQ = useQuery({
    ...rosterDocumentQueryOptions(id),
    enabled: Boolean(id),
  });
  const doc = documentQ.data;

  /* Dikoreksi is the active document's filter: a hand-edited `corrected` on an
     archived one is dropped here, so it is neither queried (the key matches the
     bare grid's), shown as a pill, nor written back to the URL. */
  const state = React.useMemo(
    () =>
      doc && doc.status !== "aktif"
        ? forDocument(place.state, false)
        : place.state,
    [doc, place.state]
  );
  const { page, pageSize } = state;

  /* Roster Data as it was left, or the bare list. */
  const listHref = returnTo;

  /* The native `history.replaceState`, which Next syncs into `useSearchParams`
     without a server round trip; `null` state, as Next skips the sync for one
     carrying its own marker. `p` and the way back stay in the URL. */
  const update = React.useCallback(
    (next: RosterDetailState) => {
      const qs = serializeRosterDetail({ id, returnTo }, next);
      window.history.replaceState(
        null,
        "",
        qs ? `${window.location.pathname}?${qs}` : window.location.pathname
      );
    },
    [id, returnTo]
  );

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

  const gridQ = useQuery({
    ...rosterDaysQueryOptions(id, rosterDetailQuery(state)),
    enabled: Boolean(id),
    placeholderData: keepPreviousData,
  });

  const grid = gridQ.data;
  const total = grid?.total ?? 0;
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const range = total
    ? `${(page - 1) * pageSize + 1}–${Math.min(total, page * pageSize)}`
    : "0";

  /* A page past the end lands on the new last page; until it does, the
     skeleton stands in for the empty state. */
  const pastEnd =
    !!grid && !gridQ.isPlaceholderData && list.isPastEnd(state, total);
  React.useEffect(() => {
    if (pastEnd) update(list.clampPage(state, total));
  }, [pastEnd, state, total, update]);

  /* The next page is fetched ahead of the click that asks for it. */
  React.useEffect(() => {
    if (!id || gridQ.isPlaceholderData || page >= pageCount) return;
    void queryClient.prefetchQuery(
      rosterDaysQueryOptions(
        id,
        rosterDetailQuery(list.withPage(state, page + 1))
      )
    );
  }, [queryClient, id, state, page, pageCount, gridQ.isPlaceholderData]);

  /* Jabatan chooses among the positions of the document's department; the
     `roster-data` view grant reads the list. */
  const positionsQ = useQuery(masterOptionsQueryOptions("jabatan"));
  const positions = React.useMemo(
    () =>
      (positionsQ.data ?? [])
        .filter((p) => p.departmentId === doc?.departmentId)
        .map((p) => ({ value: p.id, label: p.name })),
    [positionsQ.data, doc?.departmentId]
  );

  /* Tanggal's calendar offers only the document's month; Dikoreksi only the
     document in force. */
  const filterFields = React.useMemo(
    () =>
      rosterDetailFilterFields(t, {
        month: doc?.month,
        today,
        positions,
        active: doc?.status === "aktif",
      }),
    [t, today, doc?.month, doc?.status, positions]
  );
  const filterItems = pillItems(filterFields, state.filters);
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
  const narrowed =
    state.q !== "" || state.page > 1 || Object.keys(state.filters).length > 0;

  const days = doc ? monthDays(doc.month) : [];
  const totals = shiftTotals(grid?.summary ?? []);
  const dayLabel = (d: string) =>
    new Date(`${d}T00:00:00Z`).toLocaleDateString(
      lang === "en" ? "en-GB" : "id-ID",
      { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }
    );

  /*
   * What the tally is about, said the way the reader chose it.
   *
   * Read off `grid.days` rather than off the two selects: the server clamps
   * the bounds to the month, so the columns are the truth about what was
   * answered and the selects are only the request.
   */
  const shown = grid?.days ?? [];
  const spanLabel = !shown.length
    ? t.rdSumNone
    : shown.length === days.length
      ? t.rdSumMonth
      : shown.length === 1
        ? dayLabel(shown[0]!)
        : `${dayLabel(shown[0]!)} – ${dayLabel(shown[shown.length - 1]!)}`;

  const monthLabel = doc
    ? new Date(`${doc.month}T00:00:00Z`).toLocaleDateString(
        lang === "en" ? "en-GB" : "id-ID",
        { month: "long", year: "numeric", timeZone: "UTC" }
      )
    : "";

  async function download() {
    if (!doc) return;
    try {
      const blob = await fetchBlob(`/v1/roster/${doc.id}/export`);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = doc.fileName || `roster_${doc.month.slice(0, 7)}.xlsx`;
      a.click();
      URL.revokeObjectURL(url);
      pushToast("success", t.rdDlT, doc.fileName);
    } catch (error) {
      pushToast("error", t.rdDlErrT, errorMessage(error, t.rdLoadErr));
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <PageTitle
        title={
          doc
            ? `${t.rdDetailTitle} — ${monthLabel} · ${doc.departmentName}`
            : t.rdDetailTitle
        }
        sub={t.rdDetailSub}
      >
        <div className="flex flex-wrap gap-2">
          <Button
            variant="ghost"
            pending={nav.isPending(listHref)}
            onClick={() => nav.push(listHref)}
          >
            <ArrowLeft />
            {t.upBack}
          </Button>
          <Button
            variant="secondary"
            disabled={!doc}
            onClick={() => void download()}
          >
            <Download />
            {t.rdDl}
          </Button>
        </div>
      </PageTitle>

      {/* Above the legend below it: a filter's editor is taller than a grid
          narrowed to one person, and would otherwise be cut by the legend. */}
      <Panel className="z-30">
        <Toolbar className="mb-4">
          <ToolbarTitle>{doc?.fileName ?? "—"}</ToolbarTitle>
          <ToolbarGroup>
            {doc ? (
              <span className="text-xs text-(--text-tertiary)">
                {doc.employeeCount} {t.thEmpN.toLowerCase()} · {doc.dayCount}{" "}
                {t.thRows.toLowerCase()} ·{" "}
                {doc.uploadedByName ?? t.rdSourceMirror}
              </span>
            ) : null}
            {doc ? (
              <Badge
                variant={doc.status === "aktif" ? "success" : "neutral"}
                dot
              >
                {doc.status === "aktif" ? t.stAktif : t.stArsip}
              </Badge>
            ) : null}
          </ToolbarGroup>
        </Toolbar>

        {/* Tanggal is a day or a span of the document's own month, so a
            picker that cannot leave the month cannot come back empty by
            accident; Jabatan, Kode roster and Dikoreksi narrow the people. */}
        <FilterBar
          fields={filterFields}
          menu={(q) => menuSections(filterFields, state.filters, q)}
          items={filterItems}
          labels={filterLabels}
          onApply={(key, draft) => {
            const field = filterFields.find((f) => f.key === key);
            if (!field) return;
            const next = parseFilter(
              field.type,
              draftRaw(draft.operator, draft.value),
              ROSTER_DETAIL_FILTER_SPEC[key as RosterDetailFilterField]
            );
            if (next) update(list.withFilter(state, key, next));
          }}
          onRemove={(key) => update(list.withoutFilter(state, key))}
          onClear={() => update(list.withoutFilters(state))}
          search={
            <SearchInput
              className="w-[280px] max-sm:w-full"
              placeholder={t.searchEmp}
              aria-label={t.searchEmp}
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
        />

        {/*
          The tally, over the whole filtered set rather than the page below it.
          Four figures first because they are the question — how many are on
          today, how many on each shift, how many are not coming — then the raw
          codes, because "away" collapses seven different reasons and sometimes
          the reason is the point.
        */}
        {grid ? (
          <div className="mb-4 flex flex-wrap items-center gap-x-6 gap-y-3 rounded-card border border-(--divider) bg-(--fill-subtle) px-4 py-3">
            <span className="text-xs font-semibold tracking-[.05em] text-(--text-tertiary) uppercase">
              {t.rdSumTitle}
              {` · ${spanLabel}`}
            </span>
            <Figure label={t.rdSumScheduled} value={totals.scheduled} />
            <Figure label={t.rdSumDay} value={totals.day} />
            <Figure label={t.rdSumNight} value={totals.night} />
            <Figure label={t.rdSumAway} value={totals.away} />
            <div className="flex flex-wrap gap-1.5">
              {grid.summary.map((entry) => (
                <span
                  key={entry.code}
                  className="rounded-md border border-(--divider) bg-(--overlay-fill) px-2 py-1 font-mono text-[11px]"
                  style={{ color: rosterCodeColor(entry.code) }}
                  title={rosterCodeLabel(t, entry.code)}
                >
                  {entry.code}
                  <b className="ml-1.5 font-semibold text-(--text-primary) tabular-nums">
                    {entry.count}
                  </b>
                </span>
              ))}
            </div>
          </div>
        ) : null}

        {id && (gridQ.isPending || pastEnd) ? (
          <TableSkeleton rows={8} />
        ) : grid && grid.rows.length ? (
          <div className="pb-2">
            {/* A month needs the width (the table scrolls sideways inside
                the panel); one day does not, and a table stretched to 1600px
                for a single column reads as broken. */}
            <Table
              className={grid.days.length > 3 ? "min-w-[1600px]" : undefined}
            >
              <TableHeader>
                <tr>
                  <TableHead className="w-[110px]">{t.cmNik}</TableHead>
                  <TableHead className="w-[190px]">{t.thNama}</TableHead>
                  {grid.days.map((d) => (
                    <TableHead
                      key={d}
                      className="px-1.5 py-3 text-center font-mono"
                    >
                      {/* A month's header is a row of day numbers; a single
                          day gets the date it actually is. */}
                      {grid.days.length > 1 ? d.slice(8) : dayLabel(d)}
                    </TableHead>
                  ))}
                </tr>
              </TableHeader>
              <TableBody>
                {grid.rows.map((r) => (
                  <TableRow key={r.employeeId}>
                    <TableCell className="font-mono whitespace-nowrap">
                      {r.nik}
                    </TableCell>
                    <TableCell className="font-semibold whitespace-nowrap">
                      {r.name}
                    </TableCell>
                    {r.codes.map((c, i) => {
                      /* Set by hand above unggul_att (Koreksi Roster): marked
                         so nobody reads it as the source's word. */
                      const fix = r.corrections.find(
                        (k) => k.date === grid.days[i]
                      );
                      return (
                        <TableCell
                          key={i}
                          className="px-1.5 py-3 text-center font-mono text-xs"
                          style={{ color: rosterCodeColor(c ?? "") }}
                          title={
                            fix
                              ? fmt(t.rdCorrected, {
                                  from: fix.fromCode ?? "—",
                                  to: fix.toCode,
                                  by: fix.createdByName,
                                  reason: fix.reason,
                                })
                              : undefined
                          }
                        >
                          {fix ? (
                            <span className="border-b-2 border-dashed border-(--color-warning) px-0.5 font-bold">
                              {c ?? "—"}
                            </span>
                          ) : (
                            (c ?? "—")
                          )}
                        </TableCell>
                      );
                    })}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        ) : (
          <StateBox
            icon={<Search className="text-(--color-primary-bright)" />}
            title={gridQ.isError ? t.rdLoadErr : t.noResTitle}
            body={
              gridQ.isError
                ? errorMessage(gridQ.error, t.rdLoadErr)
                : t.rdEmptyB
            }
          >
            {gridQ.isError ? (
              <Button
                variant="secondary"
                className="mx-auto"
                onClick={() => void gridQ.refetch()}
              >
                {t.rdRetry}
              </Button>
            ) : narrowed ? (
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
            {t.rdSumA} <b>{range}</b> {t.rdOf} <b>{total}</b> {t.rdDetailFoot}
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

      <RosterLegend />
    </div>
  );
}
