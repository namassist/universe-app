"use client";

import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ChevronDown,
  ChevronsUpDown,
  ChevronUp,
  RefreshCcw,
  Search,
} from "lucide-react";

import type { AccessMode } from "@/lib/access";
import { errorMessage, fetchBlob } from "@/lib/api";
import { useI18n } from "@/lib/i18n";
import { masterQueryOptions } from "@/lib/queries/master";
import {
  attendanceQueryOptions,
  syncAttendance,
} from "@/lib/queries/readiness";
import { siteDay } from "@/lib/site-clock";
import {
  canClear,
  clearFilters,
  filterRows,
  type Filter,
} from "@/lib/table-filter";
import { useUrlFilters } from "@/lib/use-url-filters";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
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
  IOCell,
  NameCell,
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
  attendanceAccess,
  attendanceExportBody,
  attendanceFields,
  attendanceOpening,
  isAttendanceMismatch as isMismatch,
} from "./readiness-filters";

/**
 * One row per shift the morning is accountable for: every IN tap, plus every
 * rostered `D`/`N` that nobody tapped for.
 *
 * The second half is the point. Driven by taps alone, a scheduled operator who
 * never tapped had no row at all — invisible on the one screen whose job is to
 * notice them. Check-out is not shown: it was only ever here because a reading
 * is keyed by (nik, date), so a night shift's 06:00 checkout arrived as a row
 * with no arrival and needed explaining away.
 *
 * What a tap *means* against a shift (unfit, spare, replaced) still needs the
 * allocation engine and arrives with the Actual tab — this screen does not
 * guess. It reports two contradictions and stops there: scheduled and absent,
 * or present and not scheduled.
 */

/**
 * The shift the screen opens on, read off the wall clock at noon — the same
 * boundary the IN tap itself is split at. Open it in the morning and you are
 * looking at the day shift that has just started; open it in the afternoon and
 * you are looking at the night shift that is about to.
 *
 * Only the *starting* value. Nothing re-runs it, so a board left open across
 * noon keeps whatever the operator last chose instead of changing under them.
 */
const shiftNow = (): "D" | "N" => (new Date().getHours() < 12 ? "D" : "N");

/** "YYYY-MM-DD HH:MM:SS" → "HH:MM", for the in/out cells. */
const clock = (at: string | null) => (at ? at.slice(11, 16) : undefined);

type SortKey = "date" | "in";
type SortDir = "asc" | "desc";
type Sort = { key: SortKey; dir: SortDir } | null;

/** Latest first on every column here — a tap's interesting end is the late one. */
const FIRST_DIR: SortDir = "desc";

const nextSort = (current: Sort, key: SortKey): Sort => {
  if (!current || current.key !== key) return { key, dir: FIRST_DIR };
  if (current.dir === FIRST_DIR) return { key, dir: "asc" };
  return null;
};

type AttRow = {
  firstInAt: string | null;
  late: boolean | null;
  rosterCode: string | null;
};

/**
 * Reading order: worst first (owner, 2026-08-30).
 *
 *   no tap → late → roster mismatch → unknowable → on time
 *
 * A rostered shift with no tap leads, because it is the only row here that can
 * leave a unit without an operator at 05:30. That reverses the previous
 * ordering, which sorted every row without an IN tap to the bottom — correct
 * then, when 410 of them were the night shift going home and no fault of
 * anyone's. Those rows no longer exist, and what is left in that bucket is
 * exactly the fault the old one was hiding.
 *
 * "Unknowable" sits between the anomalies and a clean tap: the NIK matches no
 * employee here, so we cannot fault them — but nor have we cleared them, and
 * ranking it with "on time" would quietly assert we had.
 */
const severity = (r: AttRow): number =>
  !r.firstInAt
    ? 0
    : r.late === true
      ? 1
      : isMismatch(r)
        ? 2
        : r.late === null
          ? 3
          : 4;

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

export function AttendanceMenu({ mode }: { mode: AccessMode }) {
  const { t, lang } = useI18n();
  const { pushToast } = useToast();
  const queryClient = useQueryClient();

  /* The site's day, read once, so midnight does not move a list somebody is
     reading. Today only by default: the screen is read to act on this
     morning, and a wider range is a question you go and ask rather than the
     one you arrive with. */
  const [today] = React.useState(siteDay);
  /* Opens on the shift in progress rather than on everything: both shifts at
     once is a report, and this is a board. Removing the chip means both. */
  const [opening] = React.useState<Filter[]>(() =>
    attendanceOpening(shiftNow())
  );
  const [sort, setSort] = React.useState<Sort>(null);
  const [exporting, setExporting] = React.useState(false);

  const deptsQ = useQuery(masterQueryOptions("departemen", true));

  /* The URL is read against the fields without the options the rows supply
     (company, department): those are names, checked by matching, and a list
     still loading cannot vouch for them. The toolbar gets the full fields. */
  const urlFields = React.useMemo(
    () => attendanceFields(t, { today, departments: [], rows: [] }),
    [t, today]
  );
  const [filters, setFilters] = useUrlFilters(urlFields, { initial: opening });
  const date = filters.find((f) => f.key === "date");
  const from = date?.op === "range" ? (date.value.from ?? today) : today;
  const to = date?.op === "range" ? (date.value.to ?? from) : today;

  const listQ = useQuery(attendanceQueryOptions(from, to));

  const sync = useMutation({
    mutationFn: syncAttendance,
    onSuccess: (result) => {
      void queryClient.invalidateQueries({ queryKey: ["attendance"] });
      /* What the sync actually found. Every pass upserts the whole window, so
         `upserted` is near-constant and a pull that brought thirty new taps
         looked identical to one that brought none. */
      pushToast(
        "success",
        t.refreshDoneT,
        result.inserted
          ? `${result.inserted} ${t.ftwSyncNew} · ${result.upserted} ${t.ftwSyncSeen}`
          : `${t.ftwSyncNone} · ${result.upserted} ${t.ftwSyncSeen}`
      );
    },
    onError: (error) =>
      pushToast("error", t.navR4, errorMessage(error, t.attLoadErr)),
  });

  // Memoized because the toolbar's options are built from it.
  const all = React.useMemo(() => listQ.data?.rows ?? [], [listQ.data]);

  /* The department catalogue's names and the rows' own; the company only
     when the rows hold more than one. */
  const fields = React.useMemo(
    () =>
      attendanceFields(t, {
        today,
        departments: (deptsQ.data ?? []).map((d) => d.name),
        rows: all,
      }),
    [t, today, deptsQ.data, all]
  );

  /* Memoized: a 62-day range is thousands of rows, and the page re-renders
     on every sync and export toggle. */
  const rows = React.useMemo(
    () =>
      filterRows(all, filters, attendanceAccess)
        /* Newest day first, then worst first inside it — the same bargain the Fit
       To Work list strikes, for the same reason: a missed tap from six days
       ago must not sit above this morning's. A chosen column replaces that
       ordering rather than layering on top of it. */
        .sort((a, b) => {
          const byName = (a.name ?? "").localeCompare(b.name ?? "");
          if (!sort)
            return (
              b.date.localeCompare(a.date) ||
              severity(a) - severity(b) ||
              byName
            );
          const dir = sort.dir === "asc" ? 1 : -1;
          if (sort.key === "date")
            return a.date.localeCompare(b.date) * dir || byName;
          const av = a.firstInAt;
          const bv = b.firstInAt;
          // A row with no tap has nothing to sort by, so it sits at the end
          // whichever way the column points rather than crowding the top.
          if (!av || !bv) return av ? -1 : bv ? 1 : byName;
          return av.localeCompare(bv) * dir || byName;
        }),
    [all, filters, sort]
  );
  const pg = usePagination(rows);

  /**
   * Exports what is on screen, not what is in the table — every active filter
   * travels with the request, in its body (`readiness-filters.ts`).
   */
  async function exportSheet() {
    setExporting(true);
    try {
      const blob = await fetchBlob(
        "/v1/attendance/export",
        attendanceExportBody(filters)
      );
      const url = URL.createObjectURL(blob);
      const name = `absensi-${from}${from === to ? "" : `-sd-${to}`}.xlsx`;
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
        error instanceof Error ? error.message : t.attLoadErr
      );
    } finally {
      setExporting(false);
    }
  }
  const presentN = rows.filter((r) => r.firstInAt).length;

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

  return (
    <div className="flex flex-col gap-6">
      <PageTitle
        title={t.navR4}
        sub={
          <>
            {t.attSubA} {t.flowRevisi}
            {t.attSubB}
          </>
        }
      >
        <div className="flex flex-col items-end gap-2">
          {/* Sync acts on the data as a whole and moves the clock below it;
              the export sits with the filters, whose rows it writes. */}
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
          <ToolbarTitle>{t.attLog}</ToolbarTitle>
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
            icon={<Search className="text-(--color-primary-bright)" />}
            title={t.attLoadErr}
            body={errorMessage(listQ.error, t.attLoadErr)}
          />
        ) : pg.rows.length ? (
          <Table>
            <TableHeader>
              <tr>
                <TableHead>{t.thEmp}</TableHead>
                <SortHead
                  label={t.lblDate}
                  sortKey="date"
                  sort={sort}
                  onSort={(k) => setSort((cur) => nextSort(cur, k))}
                />
                <TableHead className="max-xl:hidden">{t.thDept}</TableHead>
                <TableHead className="max-lg:hidden">{t.thPos}</TableHead>
                <TableHead>{t.thRoster}</TableHead>
                <SortHead
                  label={t.thIn}
                  sortKey="in"
                  sort={sort}
                  onSort={(k) => setSort((cur) => nextSort(cur, k))}
                />
              </tr>
            </TableHeader>
            <TableBody>
              {pg.rows.map((r) => (
                <TableRow
                  key={`${r.nik}-${r.date}`}
                  /* The contradiction is between two cells, so the tint sits on
                     the row that holds both rather than on either one. Faint —
                     it marks the row for a second look, and the badges say
                     which way to look. */
                  className={cn(isMismatch(r) && "bg-[rgba(255,159,10,.07)]")}
                >
                  {/* Name over NIK in one cell, as everywhere else a person is
                      listed: the NIK is how you confirm you have the right
                      person, not a column anybody scans on its own. It carries
                      the row when the name does not — an unknown NIK still
                      identifies the tap. */}
                  <TableCell
                    className={cn(!r.name && "text-(--text-tertiary)")}
                  >
                    <NameCell name={r.name ?? "—"} sub={r.nik} />
                  </TableCell>
                  <TableCell className="font-mono whitespace-nowrap">
                    {dLabel(r.date)}
                  </TableCell>
                  <TableCell className="max-xl:hidden">
                    {r.department ?? "—"}
                  </TableCell>
                  <TableCell className="max-lg:hidden">
                    {r.position ?? "—"}
                  </TableCell>
                  <TableCell>
                    {/* Amber on a mismatch, and only when we actually hold a
                        roster for them: a dash means we have nothing to
                        contradict, which is our gap, not their anomaly. */}
                    <Badge
                      variant={isMismatch(r) ? "warning" : "info"}
                      dot={isMismatch(r)}
                    >
                      {r.rosterCode ?? "–"}
                    </Badge>
                  </TableCell>
                  <TableCell>
                    {/* The flag sits on the tap time, where lateness is
                        legible, rather than in a column of its own. Amber, not
                        red: it is a fact for a supervisor to weigh, and the
                        board has already acted on it. */}
                    {r.late ? (
                      <span>
                        <Badge variant="warning" dot>
                          {clock(r.firstInAt)}
                        </Badge>
                        {/* The machine matters most on a late tap: it is the
                            first thing anyone checks when the time is
                            disputed. */}
                        {r.firstInMachine ? (
                          <span className="mt-0.5 block text-xs text-(--text-tertiary)">
                            {r.firstInMachine}
                          </span>
                        ) : null}
                      </span>
                    ) : r.firstInAt ? (
                      <IOCell
                        time={clock(r.firstInAt)}
                        machine={r.firstInMachine ?? undefined}
                      />
                    ) : (
                      /* Rostered for a shift and never seen. Red, because this
                         is the row that can leave a unit without an operator. */
                      <Badge variant="danger" dot>
                        {t.attNoTap}
                      </Badge>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        ) : (
          <StateBox
            icon={<Search className="text-(--color-primary-bright)" />}
            title={t.noResTitle}
            body={t.attEmptyB}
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
            {t.attSumLog} · <b>{presentN}</b> {t.attSumD}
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
