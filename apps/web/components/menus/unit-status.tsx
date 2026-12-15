"use client";

import * as React from "react";
import { useSearchParams } from "next/navigation";
import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { Search, Wrench } from "lucide-react";

import {
  draftRaw,
  PAGE_SIZES,
  parseFilter,
  UNIT_STATUS_FILTER_SPEC,
  type PageSize,
  type UnitStatus,
  type UnitStatusFilterField,
} from "@universe/contracts";

import type { AccessMode } from "@/lib/access";
import { api, errorMessage, isStatus } from "@/lib/api";
import { menuSections, pillItems } from "@/lib/filters";
import { useI18n } from "@/lib/i18n";
import { fmt } from "@/lib/i18n/fmt";
import { masterOptionsQueryOptions } from "@/lib/queries/master";
import {
  unitStatusHistoryQueryOptions,
  unitStatusKey,
  unitStatusListQueryOptions,
  unitStatusUnitQueryOptions,
  type UnitStatusRow,
} from "@/lib/queries/unit-status";
import { siteClock } from "@/lib/site-clock";
import {
  UNIT_STATUS_LABEL,
  unitStatusFilterFields,
} from "@/lib/unit-status-filters";
import {
  unitStatusListState as list,
  unitStatusQuery,
  type UnitStatusListState,
} from "@/lib/unit-status-url-state";
import { cn } from "@/lib/utils";
import { Badge, type BadgeVariant } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogActions,
  DialogBody,
  DialogIcon,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Drawer,
  DrawerClose,
  Timeline,
  TimelineItem,
} from "@/components/ui/drawer";
import { Field } from "@/components/ui/field";
import { FilterBar } from "@/components/ui/filter-bar";
import { Textarea } from "@/components/ui/input";
import { Pagination } from "@/components/ui/pagination";
import {
  FootSum,
  Fresh,
  PageTitle,
  Panel,
  PanelFoot,
} from "@/components/ui/panel";
import { SearchInput } from "@/components/ui/search-input";
import { Select } from "@/components/ui/select";
import { SortHead } from "@/components/ui/sort-head";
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

/** Long enough not to fire on every keystroke, short enough to feel live. */
const SEARCH_DEBOUNCE_MS = 250;

const statusVariant: Record<UnitStatus, BadgeVariant> = {
  ready: "success",
  breakdown: "danger",
  standby: "warning",
};

const statusDotColor: Record<UnitStatus, string> = {
  ready: "var(--color-success)",
  breakdown: "var(--color-danger)",
  standby: "var(--color-warning)",
};

function pad(n: number) {
  return n < 10 ? `0${n}` : `${n}`;
}

/** "2026-07-21T08:12:00.000Z" → "21 Jul 08:12", in local time. */
function whenOf(iso: string) {
  const d = new Date(iso);
  const date = d.toLocaleDateString("id-ID", {
    day: "numeric",
    month: "short",
  });
  return `${date} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** The label pieces the table shows: "model · brand", location or a dash. */
const typeOf = (u: UnitStatusRow) => `${u.modelName} · ${u.brandName}`;
const locOf = (u: UnitStatusRow) => u.location ?? "—";

/**
 * Every active unit and its status: which are broken down or standing by, why,
 * and since when.
 *
 * The URL is the one source of truth for what the screen shows (ADR-0012,
 * ADR-0013): the server pages, searches, filters and sorts the list, and every
 * state change replaces the history entry.
 */
export function UnitStatusMenu({ mode }: { mode: AccessMode }) {
  const { t } = useI18n();
  const { pushToast } = useToast();
  const queryClient = useQueryClient();
  const canW = mode === "manage";

  /* Read through the parser the route's prefetch uses, so both build the same
     query key. */
  const searchParams = useSearchParams();
  const state = React.useMemo(() => list.parse(searchParams), [searchParams]);
  const { page, pageSize } = state;

  /* The native `history.replaceState`, which Next syncs into `useSearchParams`
     without a server round trip; `null` state, as Next skips the sync for one
     carrying its own marker. */
  const update = React.useCallback((next: UnitStatusListState) => {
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
    ...unitStatusListQueryOptions(unitStatusQuery(state)),
    placeholderData: keepPreviousData,
  });
  const data = listQ.data;
  const rows = data?.rows ?? [];
  const total = data?.total ?? 0;
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const range = total
    ? `${(page - 1) * pageSize + 1}–${Math.min(total, page * pageSize)}`
    : "0";

  /* A page past the end (a stale link, or a change that emptied the last page)
     lands on the new last page; until it does, the skeleton stands in for the
     empty state. */
  const pastEnd =
    !!data && !listQ.isPlaceholderData && list.isPastEnd(state, total);
  React.useEffect(() => {
    if (pastEnd) update(list.clampPage(state, total));
  }, [pastEnd, state, total, update]);

  /* The next page is fetched ahead of the click that asks for it. */
  React.useEffect(() => {
    if (listQ.isPlaceholderData || page >= pageCount) return;
    void queryClient.prefetchQuery(
      unitStatusListQueryOptions(
        unitStatusQuery(list.withPage(state, page + 1))
      )
    );
  }, [queryClient, state, page, pageCount, listQ.isPlaceholderData]);

  /* The catalogues Jenis and Kelas choose from, readable with the
     `unit-status` grant. */
  const types = useQuery(masterOptionsQueryOptions("jenis-unit"));
  const classes = useQuery(masterOptionsQueryOptions("kelas-unit"));
  const filterFields = React.useMemo(() => {
    const opts = (data?: readonly { id: string; name: string }[]) =>
      (data ?? []).map((o) => ({ value: o.id, label: o.name }));
    return unitStatusFilterFields(t, {
      type: opts(types.data),
      class: opts(classes.data),
    });
  }, [t, types.data, classes.data]);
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
    editOne: (field: string) => fmt(t.fltEditOne, { field }),
    choice: {
      searchLabel: t.udbFilterSearch,
      clearLabel: t.faSkillClear,
      noMatchLabel: t.faSkillNoMatch,
      closeLabel: t.btnClose,
    },
  };

  const narrowed = state.q !== "" || Object.keys(state.filters).length > 0;

  function resetAll() {
    lastQ.current = "";
    setQInput("");
    update(list.resetView(state));
  }

  const [dlg, setDlg] = React.useState<UnitStatusRow | null>(null);
  const [newSt, setNewSt] = React.useState<UnitStatus>("ready");
  const [reason, setReason] = React.useState("");

  /* The drawer's unit is the URL's, read on its own: a link may name one that
     is not on this page. A row that is stands in until the read answers. */
  const { unit } = state;
  const unitQ = useQuery({
    ...unitStatusUnitQueryOptions(unit ?? ""),
    enabled: !!unit,
    placeholderData: () => rows.find((r) => r.code === unit),
  });
  const historyQ = useQuery({
    ...unitStatusHistoryQueryOptions(unit ?? ""),
    enabled: !!unit,
  });

  /* An unknown or inactive code leaves the URL, and no drawer opens. */
  const unknownUnit = !!unit && isStatus(unitQ.error, 404);
  React.useEffect(() => {
    if (unknownUnit) update(list.withUnit(state, undefined));
  }, [unknownUnit, state, update]);
  const drawerOpen = !!unit && !unknownUnit && (!!unitQ.data || unitQ.isError);
  const closeDrawer = () => update(list.withUnit(state, undefined));

  const save = useMutation({
    mutationFn: async (input: {
      code: string;
      status: UnitStatus;
      reason: string;
    }) => {
      const result = await api.v1["unit-status"]({ code: input.code }).post({
        status: input.status,
        reason: input.reason,
      });
      if (result.error) throw result.error;
      return result.data;
    },
    onSuccess: async (_d, input) => {
      // The list, its counts and every history sit under one root.
      await queryClient.invalidateQueries({ queryKey: unitStatusKey });
      pushToast(
        "success",
        `${input.code} → ${t[UNIT_STATUS_LABEL[input.status]]}`,
        t.toastStD
      );
      setDlg(null);
    },
    onError: (error) =>
      pushToast("error", t.usDlgT, errorMessage(error, t.loginErr)),
  });

  function openDialog(row: UnitStatusRow) {
    setNewSt(row.status);
    setReason("");
    setDlg(row);
  }

  function saveStatus() {
    if (!dlg || !reason.trim()) return;
    save.mutate({ code: dlg.code, status: newSt, reason: reason.trim() });
  }

  return (
    /* Room beside the open drawer, so the list and its pages stay in reach. */
    <div className={cn("flex flex-col gap-6", drawerOpen && "lg:pr-[432px]")}>
      <PageTitle title={t.navUnitStatus} sub={t.usSub}>
        {/* When the server read what is on screen, not the laptop's clock. */}
        <Fresh>
          {t.dataAsOf}&nbsp;
          <b className="font-mono text-(--text-secondary)">
            {data ? `${siteClock(data.readAt)} WITA` : "—"}
          </b>
        </Fresh>
      </PageTitle>

      <Panel>
        <FilterBar
          fields={filterFields}
          menu={(query) => menuSections(filterFields, state.filters, query)}
          items={filterItems}
          labels={filterLabels}
          onApply={(key, draft) => {
            const field = filterFields.find((f) => f.key === key);
            if (!field) return;
            const next = parseFilter(
              field.type,
              draftRaw(draft.operator, draft.value),
              UNIT_STATUS_FILTER_SPEC[key as UnitStatusFilterField]
            );
            if (next) update(list.withFilter(state, key, next));
          }}
          onRemove={(key) => update(list.withoutFilter(state, key))}
          onClear={() => update(list.withoutFilters(state))}
          search={
            <SearchInput
              className="w-[280px] max-sm:w-full"
              placeholder={t.usSearch}
              aria-label={t.usSearch}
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
        ) : !data ? (
          <StateBox
            icon={<Search className="text-(--color-primary-bright)" />}
            title={t.usLoadFail}
            body={errorMessage(listQ.error, t.loginErr)}
          />
        ) : rows.length ? (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <tr>
                  <TableHead>{t.thUnitCode}</TableHead>
                  <TableHead>{t.thType}</TableHead>
                  <TableHead>{t.thStatus}</TableHead>
                  <TableHead className="max-xl:hidden">{t.thLoc}</TableHead>
                  <SortHead
                    label={t.thLastUpd}
                    column="updated"
                    sort={state.sort}
                    onSort={(column) => update(list.withSort(state, column))}
                  />
                  <TableHead style={{ width: 220 }}>{t.thAct}</TableHead>
                </tr>
              </TableHeader>
              <TableBody>
                {rows.map((u) => (
                  <TableRow key={u.id}>
                    <TableCell>
                      <NameCell name={u.code} />
                    </TableCell>
                    <TableCell>{typeOf(u)}</TableCell>
                    <TableCell>
                      <Badge variant={statusVariant[u.status]} dot>
                        {t[UNIT_STATUS_LABEL[u.status]]}
                      </Badge>
                    </TableCell>
                    <TableCell className="max-xl:hidden">{locOf(u)}</TableCell>
                    <TableCell className="text-[13px] text-(--text-secondary)">
                      {u.updatedAt ? u.updatedAt.slice(0, 10) : "—"}
                    </TableCell>
                    <TableCell>
                      <div className="flex gap-2">
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => update(list.withUnit(state, u.code))}
                        >
                          {t.btnHist}
                        </Button>
                        {canW ? (
                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={() => openDialog(u)}
                          >
                            {t.btnChangeSt}
                          </Button>
                        ) : null}
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        ) : narrowed ? (
          <StateBox
            icon={<Search className="text-(--color-primary-bright)" />}
            title={t.noResTitle}
            body={t.usEmptyB}
          >
            <Button variant="secondary" className="mx-auto" onClick={resetAll}>
              {t.udbResetFilters}
            </Button>
          </StateBox>
        ) : (
          <StateBox
            icon={<Wrench className="text-(--text-tertiary)" />}
            title={t.usEmptyT}
            body={t.usNoneB}
          />
        )}

        <PanelFoot>
          <FootSum>
            {t.attSumA} <b>{range}</b> {t.attSumB} <b>{total}</b> {t.udbSumB}
            {data ? (
              <>
                {" · "}
                <b>{data.ready}</b> {t.cmReady} · <b>{data.breakdown}</b>{" "}
                {t.cmBreakdown} · <b>{data.standby}</b> {t.cmStandby}
              </>
            ) : null}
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

      {/* Drawer riwayat status. Escape belongs to the dialog while one is open
          over it. */}
      <Drawer
        open={drawerOpen}
        modal={false}
        onClose={() => {
          if (!dlg) closeDrawer();
        }}
        labelledBy="us-dw-t"
      >
        <div className="mb-5 flex items-start justify-between gap-3">
          <div>
            <h3 id="us-dw-t" className="text-xl font-semibold">
              {unit}
            </h3>
            {unitQ.data ? (
              <span className="font-mono text-xs text-(--text-tertiary)">
                {typeOf(unitQ.data)} · {locOf(unitQ.data)}
              </span>
            ) : null}
          </div>
          <DrawerClose onClick={closeDrawer} aria-label={t.btnClose} />
        </div>
        {unitQ.data ? (
          <div className="mb-5">
            <Badge variant={statusVariant[unitQ.data.status]} dot>
              {t[UNIT_STATUS_LABEL[unitQ.data.status]]}
            </Badge>
          </div>
        ) : null}
        <h4 className="mb-4 text-xs font-semibold tracking-[.05em] text-(--text-tertiary) uppercase">
          {t.histTitle}
        </h4>
        {historyQ.data?.length ? (
          <Timeline>
            {historyQ.data.map((h) => (
              <TimelineItem
                key={h.id}
                dotColor={statusDotColor[h.status]}
                when={whenOf(h.createdAt)}
                what={t[UNIT_STATUS_LABEL[h.status]]}
                why={h.reason}
              />
            ))}
          </Timeline>
        ) : historyQ.isPending ? null : (
          <p className="text-sm text-(--text-tertiary)">
            {historyQ.isError
              ? errorMessage(historyQ.error, t.loginErr)
              : t.usEmptyB}
          </p>
        )}
      </Drawer>

      {/* Dialog ubah status */}
      <Dialog open={!!dlg} onClose={() => setDlg(null)} labelledBy="us-st-t">
        <DialogIcon variant="warning">
          <Wrench />
        </DialogIcon>
        <DialogTitle id="us-st-t">
          {t.usDlgT} {dlg?.code}
        </DialogTitle>
        <DialogBody>{t.usDlgB}</DialogBody>
        <Field label={t.lblNewSt} htmlFor="st-new" required className="mt-4">
          <Select
            id="st-new"
            value={newSt}
            onChange={(e) => setNewSt(e.target.value as UnitStatus)}
          >
            <option value="ready">{t.cmReady}</option>
            <option value="breakdown">{t.cmBreakdown}</option>
            <option value="standby">{t.cmStandby}</option>
          </Select>
        </Field>
        <Field
          label={t.lblReason2}
          htmlFor="st-reason"
          required
          helper={t.helpReasonSt}
          className="mt-4"
        >
          <Textarea
            id="st-reason"
            placeholder={t.phReasonSt}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </Field>
        <DialogActions>
          <Button variant="ghost" onClick={() => setDlg(null)}>
            {t.btnCancel}
          </Button>
          <Button
            onClick={saveStatus}
            disabled={!reason.trim() || save.isPending}
          >
            {t.btnSaveSt}
          </Button>
        </DialogActions>
      </Dialog>
    </div>
  );
}
