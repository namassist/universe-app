"use client";

import * as React from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ChevronDown,
  ChevronsUpDown,
  ChevronUp,
  Clock,
  RefreshCcw,
  Search,
} from "lucide-react";

import type { EmployeeStatus } from "@universe/contracts";

import type { AccessMode } from "@/lib/access";
import { errorMessage, fetchBlob } from "@/lib/api";
import { useI18n } from "@/lib/i18n";
import { ftwQueryOptions, syncFtw, type FtwRow } from "@/lib/queries/readiness";
import { siteDay } from "@/lib/site-clock";
import {
  canClear,
  clearFilters,
  filterRows,
  removeFilter,
  type Filter,
} from "@/lib/table-filter";
import { useUrlFilters } from "@/lib/use-url-filters";
import { cn } from "@/lib/utils";
import { Badge, type BadgeVariant } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Pagination, usePagination } from "@/components/ui/pagination";
import {
  FootSum,
  Fresh,
  PageTitle,
  Panel,
  PanelFoot,
  Toolbar,
  ToolbarTitle,
} from "@/components/ui/panel";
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
  ToolbarExport,
  ToolbarFilters,
} from "@/components/ui/table-toolbar";
import { useToast } from "@/components/ui/toast";

import {
  FTW_CAT_BADGE as CAT_BADGE,
  ftwCatOf as catOf,
  daysAgo,
  ftwDecisionBadge as decisionBadge,
  ftwSeverity as severity,
  ftwShiftLabel as shiftLabel,
  ftwSleepClass as sleepClass,
  ftwSleepText as sleepText,
  ftwUploadShiftNow as uploadShiftNow,
  type FtwCatKey as CatKey,
} from "./fit-to-work-shared";
import {
  ftwAccess,
  ftwExportBody,
  ftwFields,
  ftwOpening,
  withoutShift,
} from "./readiness-filters";

type Strip = "ok" | "bad" | "na";

const STRIP_CLS: Record<Strip, string> = {
  ok: "bg-[rgba(23,206,100,.75)]",
  bad: "bg-[rgba(233,155,42,.85)]",
  na: "bg-(--fill-hover-strong)",
};

const STRIP_DAYS = 7;

type SortKey = "date" | "sent" | "sleep";
type SortDir = "asc" | "desc";
type Sort = { key: SortKey; dir: SortDir } | null;

/**
 * Which way each column sorts on its first click.
 *
 * Not uniformly descending: for a date or an upload time the interesting end
 * is the latest, but for sleep it is the *shortest* — a column whose first
 * click showed the best-rested operators would need a second click every time
 * to answer the only question anyone asks of it.
 */
const FIRST_DIR: Record<SortKey, SortDir> = {
  date: "desc",
  sent: "desc",
  sleep: "asc",
};

/** Third click returns to the default order rather than sticking. */
const nextSort = (current: Sort, key: SortKey): Sort => {
  if (!current || current.key !== key) return { key, dir: FIRST_DIR[key] };
  if (current.dir === FIRST_DIR[key])
    return { key, dir: current.dir === "asc" ? "desc" : "asc" };
  return null;
};

/*
 * Default (owner, 2026-09-17): by the verdict's colour — red, yellow, green —
 * then those who have not filed, and inside each the newest upload first. The
 * newest upload is the one somebody at the muster can still act on. The
 * not-filed have no upload time and read by name.
 *
 * The day no longer leads. The screen opens on today, where it cannot matter,
 * and across a wider range the send time already puts this morning's refusals
 * above last week's.
 *
 * A chosen column replaces that ordering rather than layering on top of it: a
 * sort that silently kept severity above the column you clicked would look
 * broken. Name still breaks ties, so the order is total and a re-render never
 * reshuffles equal rows. Sorts the array it is given, which is always a fresh
 * one from `filterRows`.
 */
function sortFtwRows(rows: FtwRow[], sort: Sort): FtwRow[] {
  return rows.sort((a, b) => {
    if (!sort)
      return (
        severity(a.sleepCategory) - severity(b.sleepCategory) ||
        (a.sentAt && b.sentAt
          ? b.sentAt.localeCompare(a.sentAt)
          : a.sentAt
            ? -1
            : b.sentAt
              ? 1
              : 0) ||
        a.name.localeCompare(b.name)
      );
    const dir = sort.dir === "asc" ? 1 : -1;
    if (sort.key === "sleep")
      return (
        (a.sleepMinutes - b.sleepMinutes) * dir || a.name.localeCompare(b.name)
      );
    if (sort.key === "date")
      return a.date.localeCompare(b.date) * dir || a.name.localeCompare(b.name);
    // Rows with no upload time have nothing to sort by, so they sit at the
    // end whichever way the column points rather than crowding the top.
    if (!a.sentAt || !b.sentAt)
      return a.sentAt ? -1 : b.sentAt ? 1 : a.name.localeCompare(b.name);
    return (
      a.sentAt.localeCompare(b.sentAt) * dir || a.name.localeCompare(b.name)
    );
  });
}

function SortHead({
  label,
  sortKey,
  sort,
  onSort,
  className,
}: {
  label: React.ReactNode;
  sortKey: SortKey;
  sort: Sort;
  onSort: (key: SortKey) => void;
  className?: string;
}) {
  const active = sort?.key === sortKey ? sort.dir : null;
  return (
    <TableHead
      className={className}
      aria-sort={
        active ? (active === "asc" ? "ascending" : "descending") : "none"
      }
    >
      <button
        type="button"
        onClick={() => onSort(sortKey)}
        className="inline-flex cursor-pointer items-center gap-1.5 uppercase hover:text-primary-bright"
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

  /* The site's day, read once, so midnight does not move a list somebody is
     reading. Today only by default (owner, 2026-08-30): the screen is read to
     act on this morning; a week of history is a question you go and ask, not
     the one you arrive with. The history strip still reaches back a week,
     because it is fetched wider than the visible range. */
  const [today] = React.useState(siteDay);
  /* Opens on the half of the day it is opened in (owner, 2026-08-30) —
     before noon shows the morning's uploads, after noon the afternoon's.
     Read once: the filter is where you arrive, not something that should
     move under you while you read it. Removing the chip means both halves. */
  const [opening] = React.useState<Filter[]>(() =>
    ftwOpening(uploadShiftNow())
  );
  const [sort, setSort] = React.useState<Sort>(null);

  /* The URL is read against the fields without the options the rows supply
     (company, department): those are savera's names, checked by matching,
     and a list still loading cannot vouch for them. The toolbar gets the
     full fields. */
  const urlFields = React.useMemo(
    () => ftwFields(t, { today, rows: [] }),
    [t, today]
  );
  const [filters, setFilters] = useUrlFilters(urlFields, { initial: opening });
  const date = filters.find((f) => f.key === "date");
  const d1 = date?.op === "range" ? (date.value.from ?? today) : today;
  const d2 = date?.op === "range" ? (date.value.to ?? d1) : today;

  // Fetched wider than shown: the history strip needs the week before each
  // visible day, and one fetch answers both. The date filter drops the extra
  // days from the table.
  const fetchFrom = daysAgo(d1, STRIP_DAYS - 1);
  const listQ = useQuery(ftwQueryOptions(fetchFrom, d2));

  const sync = useMutation({
    mutationFn: syncFtw,
    onSuccess: (result) => {
      void queryClient.invalidateQueries({ queryKey: ["fit-to-work"] });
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

  const all = React.useMemo(() => listQ.data?.rows ?? [], [listQ.data]);

  // nik+date → group, for the strips.
  const catByNikDate = React.useMemo(() => {
    const map = new Map<string, CatKey>();
    for (const row of all)
      map.set(`${row.nik} ${row.date}`, catOf(row.sleepCategory));
    return map;
  }, [all]);

  /* Options come from the rows (`ftwFields`): these columns are savera's own
     text. The departments narrow to the chosen company. */
  const companyFilter = filters.find((f) => f.key === "company");
  /* The options are the visible days' rows, not the week fetched before them
     for the strip: a department only that week holds would match nothing. */
  const visible = React.useMemo(
    () => filterRows(all, date ? [date] : [], ftwAccess),
    [all, date]
  );
  const fields = React.useMemo(
    () => ftwFields(t, { today, rows: visible, company: companyFilter }),
    [t, today, visible, companyFilter]
  );

  /* Every filter but the shift one, so an empty table can tell the two
     emptinesses apart: "nothing matches what you asked for" and "this half of
     the day has no uploads yet" send a supervisor to different places. */
  /* Memoized: a 56-day range is thousands of rows, and the page re-renders
     on every sync and export toggle. */
  const exceptShift = React.useMemo(
    () => filterRows(all, withoutShift(filters), ftwAccess),
    [all, filters]
  );
  const shiftFilter = filters.find((f) => f.key === "shift");

  const rows = React.useMemo(
    () =>
      sortFtwRows(
        filterRows(
          exceptShift,
          filters.filter((f) => f.key === "shift"),
          ftwAccess
        ),
        sort
      ),
    [exceptShift, filters, sort]
  );
  const pg = usePagination(rows);

  /**
   * Exports what is on screen, not what is in the table.
   *
   * Every active filter travels with the request — an export that quietly
   * ignored them would hand someone the whole range when they had narrowed to
   * nine names, and they would not find out until they opened the file.
   */
  async function exportSheet() {
    setExporting(true);
    try {
      // fetchBlob, not Eden — Treaty decodes an unrecognised body as text and
      // mangles the workbook past recovery (lib/api.ts). The filters ride in
      // the body (`readiness-filters.ts`).
      const blob = await fetchBlob(
        "/v1/fit-to-work/export",
        ftwExportBody(filters)
      );
      const url = URL.createObjectURL(blob);
      const name = `ftw-${d1}${d1 === d2 ? "" : `-sd-${d2}`}.xlsx`;
      const a = document.createElement("a");
      a.href = url;
      a.download = name;
      a.click();
      URL.revokeObjectURL(url);
      pushToast("success", t.toastExportT, `${name} · ${rows.length} baris`);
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

  const stripOf = (row: FtwRow): Strip[] =>
    Array.from({ length: STRIP_DAYS }, (_, i) => {
      const day = daysAgo(row.date, STRIP_DAYS - 1 - i);
      const dayCat = catByNikDate.get(`${row.nik} ${day}`);
      return dayCat === undefined ? "na" : dayCat === "fit" ? "ok" : "bad";
    });

  /* The one half of the day the shift chip leaves, if it leaves one. */
  const shownHalf =
    shiftFilter?.op === "any" && shiftFilter.value.length === 1
      ? shiftFilter.value[0]
      : shiftFilter?.op === "none" && shiftFilter.value.length === 1
        ? shiftFilter.value[0] === "1"
          ? "2"
          : "1"
        : null;

  return (
    <div className="flex flex-col gap-6">
      {/* The sync sits above the freshness line it governs: pressing it is
          what moves that clock, and it belongs beside the number it changes
          rather than among the filters, which change nothing. The export
          sits with the filters, whose rows it writes. */}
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
        <Toolbar>
          <ToolbarTitle>{t.ftwLog}</ToolbarTitle>
        </Toolbar>
        <TableToolbar>
          <ToolbarFilters
            fields={fields}
            value={filters}
            onChange={setFilters}
            today={today}
          />
          <ToolbarActions>
            {/* Every filtered row, not the page on screen. */}
            <ToolbarExport
              rows={rows.length}
              formats={["xlsx"]}
              busy={exporting}
              onExport={exportSheet}
            />
          </ToolbarActions>
        </TableToolbar>

        {listQ.isPending ? (
          <TableSkeleton rows={8} />
        ) : listQ.isError ? (
          <StateBox
            icon={<Search className="text-primary-bright" />}
            title={t.ftwLoadErr}
            body={errorMessage(listQ.error, t.ftwLoadErr)}
          />
        ) : pg.rows.length ? (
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
                    sortKey="sleep"
                    sort={sort}
                    onSort={(k) => setSort((cur) => nextSort(cur, k))}
                  />
                  <TableHead>{t.thStatus}</TableHead>
                  <TableHead>{t.cmFtw}</TableHead>
                  <SortHead
                    label={t.lblDate}
                    sortKey="date"
                    sort={sort}
                    onSort={(k) => setSort((cur) => nextSort(cur, k))}
                  />
                  <SortHead
                    label={t.thSendTime}
                    sortKey="sent"
                    sort={sort}
                    onSort={(k) => setSort((cur) => nextSort(cur, k))}
                  />
                  <TableHead>{t.thHist}</TableHead>
                </tr>
              </TableHeader>
              <TableBody>
                {pg.rows.map((r) => {
                  const rowCat = catOf(r.sleepCategory);
                  const strip = stripOf(r);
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
                          href={`/fit-to-work/history?nik=${r.nik}`}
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
        ) : shiftFilter && exceptShift.length ? (
          /* The shift filter is what emptied the table, and it was chosen by
             the clock rather than by the reader — so the screen says so and
             offers the way out, instead of looking like missing data. */
          <StateBox
            icon={<Clock className="text-primary-bright" />}
            title={
              shownHalf === "1"
                ? t.ftwNoShift1T
                : shownHalf === "2"
                  ? t.ftwNoShift2T
                  : t.noResTitle
            }
            body={t.ftwNoShiftB}
          >
            <Button
              variant="secondary"
              onClick={() => setFilters(removeFilter(fields, filters, "shift"))}
            >
              {t.ftwShowAllShifts} ({exceptShift.length})
            </Button>
          </StateBox>
        ) : (
          <StateBox
            icon={<Search className="text-primary-bright" />}
            title={t.noResTitle}
            body={t.ftwEmptyB}
          >
            {canClear(fields, filters) ? (
              <Button
                variant="secondary"
                className="mx-auto"
                onClick={() => setFilters(clearFilters(fields))}
              >
                {t.ttClearAllFilters}
              </Button>
            ) : null}
          </StateBox>
        )}

        <PanelFoot>
          <FootSum>
            {t.attSumA} <b>{pg.range}</b> {t.attSumB} <b>{pg.total}</b>{" "}
            {t.ftwSumLogs}
          </FootSum>
          <Pagination
            page={pg.page}
            pageCount={pg.pageCount}
            onPage={pg.setPage}
            per={pg.per}
            perOptions={["10", "25", "50"]}
            onPer={pg.setPer}
          />
        </PanelFoot>
      </Panel>
    </div>
  );
}
