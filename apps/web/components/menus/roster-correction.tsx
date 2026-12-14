"use client";

import * as React from "react";
import { useSearchParams } from "next/navigation";
import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { Plus, Search, Undo2 } from "lucide-react";

import {
  draftRaw,
  PAGE_SIZES,
  parseFilter,
  ROSTER_CORRECTION_FILTER_SPEC,
  type PageSize,
  type RosterCorrectionFilterField,
} from "@universe/contracts";

import type { AccessMode } from "@/lib/access";
import { api, errorMessage } from "@/lib/api";
import { localToday } from "@/lib/employees-filters";
import { menuSections, pillItems } from "@/lib/filters";
import { fmt, menuLabel, useI18n } from "@/lib/i18n";
import { masterOptionsQueryOptions } from "@/lib/queries/master";
import {
  rosterCorrectionCreatorsQueryOptions,
  rosterCorrectionsQueryOptions,
  rosterCorrectionsRoot,
  type RosterCorrectionRow,
} from "@/lib/queries/roster-corrections";
import {
  rosterCorrectionFilterFields,
  statusFilterRaw,
} from "@/lib/roster-correction-filters";
import {
  rosterCorrectionListState as list,
  rosterCorrectionNewHref,
  rosterCorrectionQuery,
  type RosterCorrectionListState,
} from "@/lib/roster-correction-url-state";
import { useNavigation } from "@/lib/use-navigation";
import { useRole } from "@/components/providers/role-context";
import { Badge } from "@/components/ui/badge";
import { Button, IconButton } from "@/components/ui/button";
import {
  Dialog,
  DialogActions,
  DialogBody,
  DialogIcon,
  DialogTitle,
} from "@/components/ui/dialog";
import { FilterBar } from "@/components/ui/filter-bar";
import { Pagination } from "@/components/ui/pagination";
import { FootSum, PageTitle, Panel, PanelFoot } from "@/components/ui/panel";
import { SearchInput } from "@/components/ui/search-input";
import { SortHead } from "@/components/ui/sort-head";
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

/** Long enough not to fire on every keystroke, short enough to feel live. */
const SEARCH_DEBOUNCE_MS = 250;

const stamp = (iso: string) =>
  new Date(iso).toLocaleString("id-ID", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });

/**
 * Koreksi Roster — a day set by hand above unggul_att.
 *
 * For the call-in that unggul_att learns of only after the shift has started:
 * rostered N, working the morning. The correction takes effect at once and
 * outlives every later pull; withdrawing it hands the day back to the source.
 * Corrections are added on their own page, several people for one date at a
 * time (`roster-correction-new.tsx`); this screen lists and withdraws them.
 * A board already generated is not rebuilt — a correction after the muster is
 * followed by a manual placement on Unit No-Operator.
 */
export function RosterCorrectionMenu({ mode }: { mode: AccessMode }) {
  const { t } = useI18n();
  const { pushToast } = useToast();
  const queryClient = useQueryClient();
  const canW = mode === "manage";
  const nav = useNavigation();

  /* The URL is the one source of truth for what the screen shows, read
     through the parser the route's prefetch uses so both build the same query
     key (ADR-0012). */
  const searchParams = useSearchParams();
  const state = React.useMemo(() => list.parse(searchParams), [searchParams]);
  const { page, pageSize } = state;

  /* The native `history.replaceState`, which Next syncs into
     `useSearchParams` without a server round trip; `null` state, as Next skips
     the sync for one carrying its own marker. */
  const update = React.useCallback((next: RosterCorrectionListState) => {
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

  const listQ = useQuery({
    ...rosterCorrectionsQueryOptions(rosterCorrectionQuery(state)),
    placeholderData: keepPreviousData,
  });
  const rows = React.useMemo(() => listQ.data?.rows ?? [], [listQ.data]);
  const total = listQ.data?.total ?? 0;
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const range = total
    ? `${(page - 1) * pageSize + 1}–${Math.min(total, page * pageSize)}`
    : "0";

  /* A page past the end lands on the new last page (a withdrawal can leave
     one); until it does, the skeleton stands in for the empty state. */
  const pastEnd =
    !!listQ.data && !listQ.isPlaceholderData && list.isPastEnd(state, total);
  React.useEffect(() => {
    if (pastEnd) update(list.clampPage(state, total));
  }, [pastEnd, state, total, update]);

  /* The next page is fetched ahead of the click that asks for it. */
  React.useEffect(() => {
    if (listQ.isPlaceholderData || page >= pageCount) return;
    void queryClient.prefetchQuery(
      rosterCorrectionsQueryOptions(
        rosterCorrectionQuery(list.withPage(state, page + 1))
      )
    );
  }, [queryClient, state, page, pageCount, listQ.isPlaceholderData]);

  /* The pills' choices: Departemen from the catalogue's selection list (the
     `roster-correction` grant opens it), Dibuat oleh from the accounts that
     made a correction in scope. A department-scoped caller is never offered
     Departemen. */
  const { scope } = useRole();
  const scoped = scope !== "all";
  const departments = useQuery(masterOptionsQueryOptions("departemen"));
  const creators = useQuery(rosterCorrectionCreatorsQueryOptions());
  const choices = React.useMemo(
    () => ({
      department: (departments.data ?? []).map((d) => ({
        value: d.id,
        label: d.name,
      })),
      createdBy: (creators.data ?? []).map((c) => ({
        value: c.id,
        label: c.name,
      })),
    }),
    [departments.data, creators.data]
  );
  const filterFields = React.useMemo(
    () =>
      rosterCorrectionFilterFields(t, {
        today: localToday(),
        scoped,
        choices,
      }),
    [t, scoped, choices]
  );
  const filterItems = pillItems(
    filterFields.filter((f) => !f.hidden),
    state.filters
  );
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
  /* Status at Aktif is how the list opens, not something the reader narrowed. */
  const narrowed =
    state.q !== "" ||
    state.page > 1 ||
    list.serialize({ ...list.defaults, filters: state.filters }) !== "";

  const [revokeTarget, setRevokeTarget] =
    React.useState<RosterCorrectionRow | null>(null);

  /* Every read of the corrections: the list leaves the withdrawn row behind
     (it is found under Dibatalkan) and Dibuat oleh's choices stay true. */
  const invalidate = () =>
    queryClient.invalidateQueries({ queryKey: rosterCorrectionsRoot });

  const revoke = useMutation({
    mutationFn: async (row: RosterCorrectionRow) => {
      const { data, error } = await api.v1["roster-corrections"]({
        id: row.id,
      }).revoke.post();
      if (error) throw error;
      return data;
    },
    onSuccess: async (row) => {
      await invalidate();
      pushToast(
        "success",
        t.rcRevoked,
        fmt(t.rcRevokedB, {
          name: row.name,
          date: row.date,
          code: row.fromCode ?? t.rcEmptyCode,
        })
      );
      setRevokeTarget(null);
    },
    onError: (error) =>
      pushToast("error", t.rcRevokeFail, errorMessage(error, t.loginErr)),
  });

  return (
    <div className="flex flex-col gap-6">
      <PageTitle title={menuLabel(t, "roster-correction")} sub={t.rcSub}>
        {canW ? (
          <Button
            pending={nav.isPending(rosterCorrectionNewHref(state))}
            onClick={() => nav.push(rosterCorrectionNewHref(state))}
          >
            <Plus />
            {t.rcAdd}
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
            const raw =
              key === "status"
                ? statusFilterRaw(draft.operator, draft.value)
                : draftRaw(draft.operator, draft.value);
            const next =
              raw === "all"
                ? ({ type: "all" } as const)
                : parseFilter(
                    field.type,
                    raw,
                    ROSTER_CORRECTION_FILTER_SPEC[
                      key as RosterCorrectionFilterField
                    ]
                  );
            if (next) update(list.withFilter(state, key, next));
          }}
          onRemove={(key) => update(list.withoutFilter(state, key))}
          onClear={() => update(list.withoutFilters(state))}
          search={
            <SearchInput
              className="w-[280px] max-sm:w-full"
              placeholder={t.rcSearch}
              aria-label={t.rcSearch}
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

        {listQ.isPending || pastEnd ? (
          <TableSkeleton rows={8} />
        ) : rows.length ? (
          <Table>
            <TableHeader>
              <tr>
                <SortHead
                  label={t.rcThDate}
                  column="date"
                  sort={state.sort}
                  onSort={(column) => update(list.withSort(state, column))}
                />
                <TableHead>{t.cmNik}</TableHead>
                <TableHead>{t.thNama}</TableHead>
                <TableHead>{t.thDept}</TableHead>
                <TableHead>{t.rcThRoster}</TableHead>
                <TableHead>{t.rcThReason}</TableHead>
                <SortHead
                  label={t.rcThCreated}
                  column="createdAt"
                  sort={state.sort}
                  onSort={(column) => update(list.withSort(state, column))}
                />
                <TableHead>{t.thStatus}</TableHead>
                {canW ? (
                  <TableHead style={{ width: 70 }}>{t.thAct}</TableHead>
                ) : null}
              </tr>
            </TableHeader>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.id}>
                  <TableCell className="font-mono whitespace-nowrap tabular-nums">
                    {r.date}
                  </TableCell>
                  <TableCell className="font-mono">{r.nik}</TableCell>
                  <TableCell className="font-semibold">{r.name}</TableCell>
                  <TableCell>{r.departmentName}</TableCell>
                  <TableCell className="font-mono whitespace-nowrap">
                    {r.fromCode ?? "—"} → <b>{r.toCode}</b>
                  </TableCell>
                  <TableCell className="max-w-[260px]">{r.reason}</TableCell>
                  <TableCell className="text-xs whitespace-nowrap">
                    {r.createdByName}
                    <div className="text-(--text-tertiary)">
                      {stamp(r.createdAt)}
                    </div>
                  </TableCell>
                  <TableCell>
                    {r.revokedAt ? (
                      <Badge
                        variant="neutral"
                        title={fmt(t.rcRevokedBy, {
                          name: r.revokedByName ?? "—",
                          at: stamp(r.revokedAt),
                        })}
                      >
                        {t.rcStRevoked}
                      </Badge>
                    ) : (
                      <Badge variant="success" dot>
                        {t.rcStActive}
                      </Badge>
                    )}
                  </TableCell>
                  {canW ? (
                    <TableCell>
                      {r.revokedAt ? null : (
                        <IconButton
                          danger
                          aria-label={t.rcRevokeAria}
                          onClick={() => setRevokeTarget(r)}
                        >
                          <Undo2 />
                        </IconButton>
                      )}
                    </TableCell>
                  ) : null}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        ) : (
          <StateBox
            icon={<Search className="text-(--color-primary-bright)" />}
            title={listQ.isError ? t.rcLoadFail : t.noResTitle}
            body={
              listQ.isError ? errorMessage(listQ.error, t.loginErr) : t.rcEmptyB
            }
          >
            {!listQ.isError && narrowed ? (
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
            {t.rcSumA} <b>{range}</b> {t.rcSumB} <b>{total}</b> {t.rcSumC}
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

      <Dialog
        open={!!revokeTarget}
        onClose={() => setRevokeTarget(null)}
        labelledBy="rcr-t"
      >
        <DialogIcon variant="danger">
          <Undo2 />
        </DialogIcon>
        <DialogTitle id="rcr-t">{t.rcRevokeT}</DialogTitle>
        <DialogBody>
          {fmt(t.rcRevokeB1, {
            name: revokeTarget?.name ?? "",
            date: revokeTarget?.date ?? "",
          })}{" "}
          <b>{revokeTarget?.fromCode ?? t.rcEmptyCode}</b>
          {t.rcRevokeB2}
        </DialogBody>
        <DialogActions>
          <Button variant="ghost" onClick={() => setRevokeTarget(null)}>
            {t.btnCancel}
          </Button>
          <Button
            variant="destructive"
            disabled={revoke.isPending}
            onClick={() => revokeTarget && revoke.mutate(revokeTarget)}
          >
            {t.rcRevokeBtn}
          </Button>
        </DialogActions>
      </Dialog>
    </div>
  );
}
