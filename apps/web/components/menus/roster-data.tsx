"use client";

import * as React from "react";
import { useSearchParams } from "next/navigation";
import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { Download, Eye, RefreshCw, Search } from "lucide-react";

import {
  draftRaw,
  PAGE_SIZES,
  parseFilter,
  ROSTER_FILTER_SPEC,
  type PageSize,
  type RosterFilterField,
} from "@universe/contracts";

import type { AccessMode } from "@/lib/access";
import { api, API_URL, errorMessage, fetchBlob, unwrap } from "@/lib/api";
import { menuSections, pillItems } from "@/lib/filters";
import { fmt, useI18n } from "@/lib/i18n";
import { masterOptionsQueryOptions } from "@/lib/queries/master";
import {
  rosterDocumentsKey,
  rosterDocumentsQueryOptions,
  rosterPeriodsKey,
  rosterPeriodsQueryOptions,
  type RosterDocumentRow,
} from "@/lib/queries/roster";
import {
  rosterDataFilterFields,
  rosterMonthLabel,
} from "@/lib/roster-data-filters";
import {
  rosterDataListState as list,
  ROSTER_DATA_PATH,
  rosterDataQuery,
  rosterDetailHref,
  type RosterDataListState,
} from "@/lib/roster-data-url-state";
import { useNavigation } from "@/lib/use-navigation";
import { useRole } from "@/components/providers/role-context";
import { Badge } from "@/components/ui/badge";
import { Button, IconButton } from "@/components/ui/button";
import { FilterBar } from "@/components/ui/filter-bar";
import { Pagination } from "@/components/ui/pagination";
import { FootSum, PageTitle, Panel, PanelFoot } from "@/components/ui/panel";
import { StateBox } from "@/components/ui/state-box";
import {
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

/** An upload's timestamp as a plain date, in the reader's locale. */
function dateLabel(iso: string, lang: string): string {
  return new Date(iso).toLocaleDateString(lang === "en" ? "en-GB" : "id-ID", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

export function RosterDataMenu({ mode }: { mode: AccessMode }) {
  const { t, lang } = useI18n();
  const { pushToast } = useToast();
  const nav = useNavigation();
  const queryClient = useQueryClient();
  const canW = mode === "manage";
  /*
   * The escape hatch beside the scheduled pull, the same one the readiness
   * screens have. unggul_att owns the roster; there is nothing to upload here
   * and nothing to edit — the only action left is "fetch it again now".
   */
  const sync = useMutation({
    mutationFn: () => unwrap(api.v1.roster.sync.post()),
    onSuccess: (result) => {
      pushToast("success", t.rdSyncT, `${result.upserted} ${t.rdSyncD}`);
      void queryClient.invalidateQueries({ queryKey: rosterDocumentsKey });
      void queryClient.invalidateQueries({ queryKey: rosterPeriodsKey });
    },
    onError: (error) =>
      pushToast("error", t.rdSyncErrT, errorMessage(error, t.rdLoadErr)),
  });

  /* The URL is the one source of truth for what the screen shows, read through
     the parser the route's prefetch uses so both build the same query key
     (ADR-0012). */
  const searchParams = useSearchParams();
  const state = React.useMemo(() => list.parse(searchParams), [searchParams]);
  const { page, pageSize } = state;

  /* The grid remembers the list it was opened from (Kembali). */
  const detailHref = (id: string) => {
    const qs = list.serialize(state);
    return rosterDetailHref(
      id,
      qs ? `${ROSTER_DATA_PATH}?${qs}` : ROSTER_DATA_PATH
    );
  };

  /* The native `history.replaceState`, which Next syncs into `useSearchParams`
     without a server round trip; `null` state, as Next skips the sync for one
     carrying its own marker. */
  const update = React.useCallback((next: RosterDataListState) => {
    const qs = list.serialize(next);
    window.history.replaceState(
      null,
      "",
      qs ? `${window.location.pathname}?${qs}` : window.location.pathname
    );
  }, []);

  const documentsQ = useQuery({
    ...rosterDocumentsQueryOptions(rosterDataQuery(state)),
    placeholderData: keepPreviousData,
  });
  const rows: RosterDocumentRow[] = React.useMemo(
    () => documentsQ.data?.rows ?? [],
    [documentsQ.data]
  );
  const total = documentsQ.data?.total ?? 0;
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const range = total
    ? `${(page - 1) * pageSize + 1}–${Math.min(total, page * pageSize)}`
    : "0";

  /* A page past the end lands on the new last page; until it does, the
     skeleton stands in for the empty state. */
  const pastEnd =
    !!documentsQ.data &&
    !documentsQ.isPlaceholderData &&
    list.isPastEnd(state, total);
  React.useEffect(() => {
    if (pastEnd) update(list.clampPage(state, total));
  }, [pastEnd, state, total, update]);

  /* The next page is fetched ahead of the click that asks for it. */
  React.useEffect(() => {
    if (documentsQ.isPlaceholderData || page >= pageCount) return;
    void queryClient.prefetchQuery(
      rosterDocumentsQueryOptions(
        rosterDataQuery(list.withPage(state, page + 1))
      )
    );
  }, [queryClient, state, page, pageCount, documentsQ.isPlaceholderData]);

  /* The filters' choices: the catalogue's selection list (a `roster-data` view
     read) and the months that have a document in scope. A department-scoped
     caller is not offered Departemen. */
  const { scope } = useRole();
  const departmentsQ = useQuery(masterOptionsQueryOptions("departemen"));
  const periodsQ = useQuery(rosterPeriodsQueryOptions());
  const filterFields = React.useMemo(
    () =>
      rosterDataFilterFields(t, lang, {
        scoped: scope !== "all",
        departments: (departmentsQ.data ?? []).map((d) => ({
          value: d.id,
          label: d.name,
        })),
        periods: (periodsQ.data ?? []).map((p) => p.month),
      }),
    [t, lang, scope, departmentsQ.data, periodsQ.data]
  );
  const shownFilters =
    scope !== "all"
      ? Object.fromEntries(
          Object.entries(state.filters).filter(([k]) => k !== "department")
        )
      : state.filters;
  const filterItems = pillItems(filterFields, shownFilters);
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
  /* Status is always on; only what the reader added counts as narrowing. */
  const narrowed =
    page > 1 ||
    Object.keys(state.filters).some((k) => k !== "status") ||
    !(
      state.filters.status?.type === "choice" &&
      state.filters.status.operator === "in" &&
      state.filters.status.values.join() === "aktif"
    );

  /**
   * The document as a spreadsheet, generated from the stored days.
   *
   * `fetchBlob` rather than Eden: Treaty decodes an unrecognised body as text,
   * and a workbook that survives that downloads and then refuses to open.
   */
  async function download(row: RosterDocumentRow) {
    try {
      const blob = await fetchBlob(`/v1/roster/${row.id}/export`);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = row.fileName || `roster_${row.month.slice(0, 7)}.xlsx`;
      a.click();
      URL.revokeObjectURL(url);
      pushToast("success", t.rdDlT, row.fileName);
    } catch (error) {
      pushToast("error", t.rdDlErrT, errorMessage(error, t.rdLoadErr));
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <PageTitle title={t.navRD} sub={t.rdSub}>
        {canW ? (
          <Button onClick={() => sync.mutate()} disabled={sync.isPending}>
            <RefreshCw
              className={sync.isPending ? "animate-spin" : undefined}
            />
            {t.rdSync}
          </Button>
        ) : null}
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
            const raw = draftRaw(draft.operator, draft.value);
            const next = parseFilter(
              field.type,
              raw,
              ROSTER_FILTER_SPEC[key as RosterFilterField]
            );
            if (next) update(list.withFilter(state, key, next));
          }}
          onRemove={(key) => update(list.withoutFilter(state, key))}
          onClear={() => update(list.withoutFilters(state))}
        />

        {documentsQ.isPending || pastEnd ? (
          <TableSkeleton rows={6} />
        ) : rows.length ? (
          <Table>
            <TableHeader>
              <tr>
                <TableHead>{t.thPeriod}</TableHead>
                <TableHead>{t.thDept}</TableHead>
                <TableHead className="max-xl:hidden">{t.thUploaded}</TableHead>
                <TableHead>{t.thEmpN}</TableHead>
                <TableHead>{t.thRows}</TableHead>
                <TableHead>{t.thStatus}</TableHead>
                <TableHead>{t.thAct}</TableHead>
              </tr>
            </TableHeader>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.id}>
                  <TableCell>
                    <NameCell
                      name={rosterMonthLabel(r.month, lang)}
                      sub={r.fileName}
                    />
                  </TableCell>
                  <TableCell>{r.departmentName}</TableCell>
                  <TableCell className="max-xl:hidden">
                    <NameCell
                      name={
                        <span className="font-medium">
                          {r.uploadedByName ?? t.rdSourceMirror}
                        </span>
                      }
                      sub={dateLabel(r.createdAt, lang)}
                    />
                  </TableCell>
                  <TableCell className="font-mono">{r.employeeCount}</TableCell>
                  <TableCell className="font-mono">{r.dayCount}</TableCell>
                  <TableCell>
                    <Badge
                      variant={r.status === "aktif" ? "success" : "neutral"}
                      dot
                    >
                      {r.status === "aktif" ? t.stAktif : t.stArsip}
                    </Badge>
                  </TableCell>
                  <TableCell>
                    <div className="flex items-center gap-2">
                      <IconButton
                        aria-label={t.rdDetail}
                        pending={nav.isPending(detailHref(r.id))}
                        onClick={() => nav.push(detailHref(r.id))}
                      >
                        <Eye />
                      </IconButton>
                      <IconButton
                        aria-label={t.rdDl}
                        onClick={() => void download(r)}
                      >
                        <Download />
                      </IconButton>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        ) : (
          <StateBox
            icon={<Search className="text-(--color-primary-bright)" />}
            title={documentsQ.isError ? t.rdLoadErr : t.noResTitle}
            body={
              documentsQ.isError
                ? errorMessage(documentsQ.error, t.rdLoadErr)
                : narrowed
                  ? t.rdEmptyB
                  : t.rdEmptyNone
            }
          >
            {documentsQ.isError ? (
              <Button
                variant="secondary"
                className="mx-auto"
                onClick={() => void documentsQ.refetch()}
              >
                {t.rdRetry}
              </Button>
            ) : narrowed ? (
              <Button
                variant="secondary"
                className="mx-auto"
                onClick={() => update(list.resetView(state))}
              >
                {t.empResetF}
              </Button>
            ) : null}
          </StateBox>
        )}

        <PanelFoot>
          <FootSum>
            {t.attSumA} <b>{range}</b> {t.attSumB} <b>{total}</b> {t.rdSumB}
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

export { API_URL };
