"use client";

import * as React from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { ArrowLeft, Download, Search } from "lucide-react";

import { ROSTER_CODE_KIND, type RosterCode } from "@universe/contracts";

import { errorMessage, fetchBlob } from "@/lib/api";
import { fmt, useI18n } from "@/lib/i18n";
import {
  rosterDaysQueryOptions,
  rosterDocumentQueryOptions,
} from "@/lib/queries/roster";
import { rosterCodeColor, rosterCodeLabel } from "@/lib/roster-data";
import { siteDay } from "@/lib/site-clock";
import type { Filter, FilterField } from "@/lib/table-filter";
import { filtersToQuery, type QuerySpecs } from "@/lib/table-filter-query";
import { useUrlFilters } from "@/lib/use-url-filters";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Pagination } from "@/components/ui/pagination";
import { FootSum, PageTitle, Panel, PanelFoot } from "@/components/ui/panel";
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
import {
  TableToolbar,
  ToolbarActions,
  ToolbarFilters,
} from "@/components/ui/table-toolbar";
import { useToast } from "@/components/ui/toast";

import { RosterLegend } from "./roster-legend";

/**
 * Which API parameter each toolbar field speaks. The search reaches NIK and
 * name on the server; the date is a span inside the document's month, either
 * end optional.
 */
const ROSTER_DAYS_QUERY: QuerySpecs = {
  q: { kind: "search" },
  date: { kind: "range", from: "from", to: "to" },
};

/** The filter params `rosterDaysQueryOptions` takes. */
type GridFilters = { q?: string; qNot?: string; from?: string; to?: string };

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

/**
 * One document's grid (?p= is the document id).
 *
 * Paged by the API rather than by slicing a loaded month (API design D8): a
 * month for a large department is tens of thousands of cells, so `page`,
 * `pageSize`, and the search are query-key members and every move is a request.
 * `keepPreviousData` is what stops the table blanking between pages.
 */
export function RosterDetail() {
  const { t, lang } = useI18n();
  const { pushToast } = useToast();
  const router = useRouter();
  const listHref = `/roster-data`;

  const id = useSearchParams().get("p") ?? "";

  const [page, setPage] = React.useState(1);
  const [per, setPer] = React.useState("25");

  const documentQ = useQuery({
    ...rosterDocumentQueryOptions(id),
    enabled: Boolean(id),
  });
  const doc = documentQ.data;
  const days = React.useMemo(() => (doc ? monthDays(doc.month) : []), [doc]);
  const first = days[0];
  const last = days[days.length - 1];

  /*
   * Search and the span, in the URL beside `?p=` so a narrowed grid can be
   * shared. The span is the document's own month: the calendar cannot leave
   * it, either end may stay open (one alone runs to the month's edge), and
   * the field waits for the document, since until then there is no month.
   */
  const fields = React.useMemo<FilterField[]>(
    () => [
      {
        key: "q",
        label: t.ttSearchField,
        type: "text",
        ops: ["contains", "ncontains"],
        placeholder: t.searchEmp,
      },
      {
        key: "date",
        label: t.lblDate,
        type: "date",
        openEnded: true,
        min: first,
        max: last,
        hidden: !first,
      },
    ],
    [t, first, last]
  );
  const [filters, setUrlFilters] = useUrlFilters(fields);
  const gridFilters = (filtersToQuery(filters, ROSTER_DAYS_QUERY) ??
    {}) as GridFilters;

  /* The calendar opens on the month holding `today`; an archived month's
     calendar should open on that month, not on one where every day is off. */
  const now = siteDay();
  const calendarToday =
    first && last ? (now < first ? first : now > last ? last : now) : now;

  /* A new filter set or a new page size is a new result set, so the page
     resets with them — done here rather than in an effect, which would render
     the old page once before correcting itself. Page 4 of a month is rarely a
     page of one of its weeks. */
  function setFilters(next: readonly Filter[]) {
    setUrlFilters(next);
    setPage(1);
  }
  const resize = (next: string) => {
    setPer(next);
    setPage(1);
  };

  const gridQ = useQuery({
    ...rosterDaysQueryOptions(id, {
      page,
      pageSize: Number(per),
      ...gridFilters,
    }),
    enabled: Boolean(id),
    placeholderData: keepPreviousData,
  });

  const grid = gridQ.data;
  const total = grid?.total ?? 0;
  const pageCount = Math.max(1, Math.ceil(total / Number(per)));
  const range = total
    ? `${(page - 1) * Number(per) + 1}–${Math.min(total, page * Number(per))}`
    : "0";

  const totals = shiftTotals(grid?.summary ?? []);
  const dayLabel = (d: string) =>
    new Date(`${d}T00:00:00Z`).toLocaleDateString(
      lang === "en" ? "en-GB" : "id-ID",
      { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }
    );

  /*
   * What the tally is about, said the way the reader chose it.
   *
   * Read off `grid.days` rather than off the date filter: the server clamps
   * the bounds to the month, so the columns are the truth about what was
   * answered and the filter is only the request.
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
        <div className="flex gap-2">
          <Button variant="ghost" onClick={() => router.push(listHref)}>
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

      <Panel>
        <TableToolbar>
          <ToolbarFilters
            fields={fields}
            value={filters}
            onChange={setFilters}
            today={calendarToday}
          />
          {doc ? (
            <ToolbarActions>
              <span
                className="max-w-[360px] truncate text-xs text-(--text-tertiary)"
                title={doc.fileName}
              >
                {doc.fileName} · {doc.employeeCount} {t.thEmpN.toLowerCase()} ·{" "}
                {doc.dayCount} {t.thRows.toLowerCase()} ·{" "}
                {doc.uploadedByName ?? t.rdSourceMirror}
              </span>
              <Badge
                variant={doc.status === "aktif" ? "success" : "neutral"}
                dot
              >
                {doc.status === "aktif" ? t.stAktif : t.stArsip}
              </Badge>
            </ToolbarActions>
          ) : null}
        </TableToolbar>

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

        {gridQ.isPending ? (
          <TableSkeleton rows={8} />
        ) : grid && grid.rows.length ? (
          <div className="overflow-x-auto pb-2">
            {/* A month needs the scroller; one day does not, and a table
                stretched to 1600px for a single column reads as broken. */}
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
            onPage={setPage}
            per={per}
            perOptions={["10", "25", "50"]}
            onPer={resize}
          />
        </PanelFoot>
      </Panel>

      <RosterLegend />
    </div>
  );
}
