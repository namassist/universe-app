"use client";

import * as React from "react";
import { useSearchParams } from "next/navigation";
import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { Clock, Download, RefreshCcw, Search } from "lucide-react";

import {
  ATTENDANCE_FILTER_SPEC,
  draftRaw,
  PAGE_SIZES,
  parseFilter,
  type AttendanceFilterField,
  type AttendanceStatus,
  type PageSize,
} from "@universe/contracts";

import type { AccessMode } from "@/lib/access";
import { errorMessage, fetchFile } from "@/lib/api";
import {
  attendanceFilterFields,
  attendanceStatusLabels,
  rosterRaw,
  rosterShownCode,
} from "@/lib/attendance-filters";
import {
  attendanceQuery,
  attendanceListState as list,
  type AttendanceListState,
} from "@/lib/attendance-url-state";
import { localToday } from "@/lib/employees-filters";
import { menuSections, pillItems } from "@/lib/filters";
import { fmt, useI18n } from "@/lib/i18n";
import { fingerprintMachineOptionsQueryOptions } from "@/lib/queries/fingerprint-machines";
import { masterOptionsQueryOptions } from "@/lib/queries/master";
import {
  attendanceKey,
  attendanceQueryOptions,
  syncAttendance,
  type AttendanceRow,
} from "@/lib/queries/readiness";
import { cn } from "@/lib/utils";
import { useRole } from "@/components/providers/role-context";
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
import { SortHead } from "@/components/ui/sort-head";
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
import { useToast } from "@/components/ui/toast";

/**
 * One row per shift the morning is accountable for: every IN tap, plus every
 * rostered `D`/`N` that nobody tapped for, paged by the server (ADR-0012) with
 * its state in the URL (ADR-0013).
 *
 * The second half is the point. Driven by taps alone, a scheduled operator who
 * never tapped had no row at all, invisible on the one screen whose job is to
 * notice them. Check-out is not shown: it was only ever here because a reading
 * is keyed by (nik, date), so a night shift's 06:00 checkout arrived as a row
 * with no arrival and needed explaining away.
 *
 * What a tap *means* against a shift (unfit, spare, replaced) still needs the
 * allocation engine and arrives with the Actual tab: this screen does not
 * guess. It reports two contradictions and stops there: scheduled and absent
 * (a No-show), or present and not scheduled (an Off-roster tap).
 */

/** Long enough not to fire on every keystroke, short enough to feel live. */
const SEARCH_DEBOUNCE_MS = 250;

/** "YYYY-MM-DD HH:MM:SS" → "HH:MM", for the in/out cells. */
const clock = (at: string | null) => (at ? at.slice(11, 16) : undefined);

/** The badge colour of each status: red for the one that can leave a unit empty, amber for the contradictions. */
const STATUS_BADGE: Record<AttendanceStatus, BadgeVariant> = {
  "no-show": "danger",
  late: "warning",
  "off-roster": "warning",
  unknown: "neutral",
  "on-time": "success",
};

export function AttendanceMenu({ mode }: { mode: AccessMode }) {
  const { t, lang } = useI18n();
  const { pushToast } = useToast();
  const queryClient = useQueryClient();
  const { scope } = useRole();
  const statusLabel = attendanceStatusLabels(t);

  /* The URL is the one source of truth for what the screen shows, read through
     the parser the route's prefetch uses so both build the same query key
     (ADR-0012). */
  const searchParams = useSearchParams();
  const state = React.useMemo(() => list.parse(searchParams), [searchParams]);
  const { page, pageSize } = state;

  /* The native `history.replaceState`, which Next syncs into `useSearchParams`
     without a server round trip; `null` state, as Next skips the sync for one
     carrying its own marker. */
  const update = React.useCallback((next: AttendanceListState) => {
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

  /* No automatic refetch: the list does not reshuffle while it is read, and a
     list left open across noon keeps the shift it opened on. The app-wide
     refetch on returning to the tab stays. */
  const listQ = useQuery({
    ...attendanceQueryOptions(attendanceQuery(state)),
    placeholderData: keepPreviousData,
  });
  const rows = React.useMemo(() => listQ.data?.rows ?? [], [listQ.data]);
  const total = listQ.data?.total ?? 0;
  const present = listQ.data?.present ?? 0;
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
      attendanceQueryOptions(attendanceQuery(list.withPage(state, page + 1)))
    );
  }, [queryClient, state, page, pageCount, listQ.isPlaceholderData]);

  const sync = useMutation({
    mutationFn: syncAttendance,
    onSuccess: (result) => {
      void queryClient.invalidateQueries({ queryKey: attendanceKey });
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

  const [exporting, setExporting] = React.useState(false);

  /** Every row the search and filters match, in the list's order, from the API. */
  async function exportSheet() {
    setExporting(true);
    try {
      // fetchFile, not Eden: Treaty decodes an unrecognised body as text and
      // mangles the workbook past recovery (lib/api.ts).
      const qs = list.toExportQuery(state);
      const { blob, filename } = await fetchFile(
        `/v1/attendance/export${qs ? `?${qs}` : ""}`
      );
      const name = filename ?? "absensi.xlsx";
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = name;
      a.click();
      URL.revokeObjectURL(url);
      pushToast(
        "success",
        t.toastExportT,
        `${name} · ${total} ${t.attExportRows}`
      );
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
  /* The registers the pills choose from: the catalogues' selection lists and
     the machines', all readable with the `attendance` grant. */
  const departments = useQuery(masterOptionsQueryOptions("departemen"));
  const positions = useQuery(masterOptionsQueryOptions("jabatan"));
  const companies = useQuery(masterOptionsQueryOptions("perusahaan"));
  const machines = useQuery(fingerprintMachineOptionsQueryOptions());
  const choices = React.useMemo(() => {
    const opts = (data?: readonly { id: string; name: string }[]) =>
      (data ?? []).map((o) => ({ value: o.id, label: o.name }));
    return {
      department: opts(departments.data),
      position: opts(positions.data),
      company: opts(companies.data),
      machine: opts(machines.data),
    };
  }, [departments.data, positions.data, companies.data, machines.data]);
  /* A department-scoped caller is not offered Departemen. */
  const scoped = scope !== "all";
  const filterFields = React.useMemo(
    () => attendanceFilterFields(t, { today, scoped, choices }),
    [t, today, scoped, choices]
  );
  /* The pills name Roster's default as the shift now: the site's clock, which
     the API answers as `deskShift`, not the browser's (the two can sit in
     different zones). */
  const deskShift = listQ.data?.deskShift;
  const pillFields = React.useMemo(
    () =>
      attendanceFilterFields(t, {
        today,
        scoped,
        choices,
        withNow: true,
        now: deskShift,
      }),
    [t, today, scoped, choices, deskShift]
  );
  const shownFilters = scoped
    ? Object.fromEntries(
        Object.entries(state.filters).filter(([k]) => k !== "department")
      )
    : state.filters;
  const filterItems = pillItems(pillFields, shownFilters);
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

  /* Roster narrows the empty list on its own: the clock chose it, not the
     reader. The API says what every shift would show. */
  const allShifts = listQ.data?.totalAllShifts ?? 0;
  const rosterOnly = rows.length === 0 && allShifts > 0;
  const rosterFilter = state.filters.roster;
  /* The shifts the filter leaves in the list, by its operator: `notin.D`
     leaves N. The default is the API's desk shift. */
  const rosterCode = rosterShownCode(rosterFilter, deskShift ?? "D");
  const narrowed =
    state.q !== "" ||
    state.page > 1 ||
    Object.keys(state.filters).some((k) => k !== "roster" && k !== "date") ||
    (rosterFilter?.type === "choice" && rosterFilter.values[0] !== "now") ||
    rosterFilter?.type === "all";

  const isOff = (r: AttendanceRow) => r.status === "off-roster";

  return (
    <div className="flex flex-col gap-6">
      {/* The sync sits above the freshness line it governs: pressing it is
          what moves that clock. Export sits at the right end of the search row,
          with the other actions over the rows. */}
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
              key === "roster"
                ? rosterRaw(draft.operator, draft.value)
                : draftRaw(draft.operator, draft.value);
            const next =
              raw === "all"
                ? ({ type: "all" } as const)
                : parseFilter(
                    field.type,
                    raw,
                    ATTENDANCE_FILTER_SPEC[key as AttendanceFilterField]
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
            title={t.attLoadErr}
            body={errorMessage(listQ.error, t.attLoadErr)}
          />
        ) : rows.length ? (
          <Table>
            <TableHeader>
              <tr>
                <TableHead>{t.thEmp}</TableHead>
                <SortHead
                  label={t.lblDate}
                  column="date"
                  sort={state.sort}
                  onSort={(column) => update(list.withSort(state, column))}
                />
                <TableHead className="max-xl:hidden">{t.thDept}</TableHead>
                <TableHead className="max-lg:hidden">{t.thPos}</TableHead>
                <TableHead>{t.thRoster}</TableHead>
                <SortHead
                  label={t.thIn}
                  column="in"
                  sort={state.sort}
                  onSort={(column) => update(list.withSort(state, column))}
                />
                <TableHead>{t.thStatus}</TableHead>
              </tr>
            </TableHeader>
            <TableBody>
              {rows.map((r) => (
                <TableRow
                  key={`${r.nik}-${r.date}`}
                  /* The contradiction is between two cells, so the tint sits on
                     the row that holds both rather than on either one. Faint:
                     it marks the row for a second look, and the badges say
                     which way to look. */
                  className={cn(isOff(r) && "bg-[rgba(255,159,10,.07)]")}
                >
                  {/* Name over NIK in one cell, as everywhere else a person is
                      listed: the NIK is how you confirm you have the right
                      person, not a column anybody scans on its own. It carries
                      the row when the name does not: an unknown NIK still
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
                    {/* Amber on an off-roster tap, and only when we actually
                        hold a roster for them: a dash means we have nothing to
                        contradict, which is our gap, not their anomaly. */}
                    <Badge
                      variant={isOff(r) ? "warning" : "info"}
                      dot={isOff(r)}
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
                      "—"
                    )}
                  </TableCell>
                  <TableCell>
                    {/* A no-show is red: this is the row that can leave a unit
                        without an operator. */}
                    <Badge variant={STATUS_BADGE[r.status]} dot>
                      {statusLabel[r.status]}
                    </Badge>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        ) : rosterOnly ? (
          /* The shift the clock chose is what emptied the list, so the screen
             says so and offers the way out, instead of looking like missing
             data. */
          <StateBox
            icon={<Clock className="text-primary-bright" />}
            title={fmt(t.attNoRosterT, { code: rosterCode })}
            body={t.attNoRosterB}
          >
            <Button
              variant="secondary"
              onClick={() =>
                update(list.withFilter(state, "roster", { type: "all" }))
              }
            >
              {t.attShowAll} ({allShifts})
            </Button>
          </StateBox>
        ) : (
          <StateBox
            icon={<Search className="text-primary-bright" />}
            title={t.noResTitle}
            body={t.attEmptyB}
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
            {t.attSumA} <b>{range}</b> {t.attSumB} <b>{total}</b> {t.attSumLog}{" "}
            · <b>{present}</b> {t.attSumD}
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
