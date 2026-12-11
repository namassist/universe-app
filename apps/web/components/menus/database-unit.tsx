"use client";

import * as React from "react";
import { useSearchParams } from "next/navigation";
import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { Download, Pencil, Plus, Search, Trash2, Upload } from "lucide-react";

import {
  draftRaw,
  filterValueText,
  parseFilter,
  UNIT_PAGE_SIZES,
} from "@universe/contracts";

import type { AccessMode } from "@/lib/access";
import { api, errorMessage, fetchBlob } from "@/lib/api";
import { menuSections, pillParts, pillText } from "@/lib/filters";
import { useI18n } from "@/lib/i18n";
import { fmt } from "@/lib/i18n/fmt";
import { masterOptionsQueryOptions } from "@/lib/queries/master";
import { unitsQueryOptions, type UnitRow } from "@/lib/queries/units";
import { unitFilterFields } from "@/lib/units-filters";
import { addUnitHref, editUnitHref } from "@/lib/units-form-rules";
import {
  clampPage,
  isPastEnd,
  parseUnitState,
  resetView,
  serializeUnitState,
  toExportQuery,
  toFilters,
  UNIT_REGISTER_PATH,
  withFilter,
  withoutFilter,
  withoutFilters,
  withPage,
  withPageSize,
  withSearch,
  type UnitPageSize,
  type UnitRegisterState,
} from "@/lib/units-url-state";
import { useNavigation } from "@/lib/use-navigation";
import { Badge } from "@/components/ui/badge";
import { Button, IconButton } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogActions,
  DialogBody,
  DialogIcon,
  DialogTitle,
} from "@/components/ui/dialog";
import { FilterBar, type FilterItem } from "@/components/ui/filter-bar";
import { Pagination } from "@/components/ui/pagination";
import { FootSum, PageTitle, Panel, PanelFoot } from "@/components/ui/panel";
import { SearchInput } from "@/components/ui/search-input";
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

import {
  afterBulkDelete,
  EMPTY_SELECTION,
  headerState,
  removeEntry,
  selectedIds,
  selectedNames,
  toggleEntry,
  togglePage,
  type Selection,
} from "./master-selection";

/** Long enough not to fire on every keystroke, short enough to feel live. */
const SEARCH_DEBOUNCE_MS = 250;

/** Matches `maxItems` on the bulk-delete route. */
const BULK_CHUNK = 200;

/**
 * The unit registry.
 *
 * The server pages, searches (code and serial) and filters it; the URL holds
 * the view, so Back, a refresh and a shared link return to it. It is written
 * with the native `history.replaceState`, which Next syncs into
 * `useSearchParams` without re-running the route's prefetch.
 */
export function DatabaseUnitMenu({ mode }: { mode: AccessMode }) {
  const { t } = useI18n();
  const { pushToast } = useToast();
  const queryClient = useQueryClient();
  const nav = useNavigation();
  const base = UNIT_REGISTER_PATH;
  const canW = mode === "manage";

  const searchParams = useSearchParams();
  const state = React.useMemo(
    () => parseUnitState(searchParams),
    [searchParams]
  );
  const { page, pageSize } = state;

  const update = React.useCallback((next: UnitRegisterState) => {
    const qs = serializeUnitState(next);
    // `null`, not `window.history.state`: Next's patched `replaceState` skips
    // the sync into `useSearchParams` for a state carrying its own marker.
    window.history.replaceState(
      null,
      "",
      qs ? `${window.location.pathname}?${qs}` : window.location.pathname
    );
  }, []);

  // The search box keeps what is typed; only the debounced value reaches the
  // URL. `lastQ` tells our own write apart from Back or a link changing `q`.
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
      update(withSearch(state, next));
    }, SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [qInput, state, update]);

  const unitsQ = useQuery({
    ...unitsQueryOptions(toFilters(state)),
    placeholderData: keepPreviousData,
  });
  const rows = React.useMemo(() => unitsQ.data?.rows ?? [], [unitsQ.data]);
  const total = unitsQ.data?.total ?? 0;
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const range = total
    ? `${(page - 1) * pageSize + 1}–${Math.min(total, page * pageSize)}`
    : "0";

  // A page past the end (a stale link, or a delete that emptied the last page)
  // lands on the new last page; until it does, the skeleton stands in for the
  // empty state.
  const pastEnd =
    !!unitsQ.data && !unitsQ.isPlaceholderData && isPastEnd(state, total);
  React.useEffect(() => {
    if (pastEnd) update(clampPage(state, total));
  }, [pastEnd, state, total, update]);

  // The next page is fetched ahead of the click that asks for it.
  React.useEffect(() => {
    if (unitsQ.isPlaceholderData || page >= pageCount) return;
    void queryClient.prefetchQuery(
      unitsQueryOptions(toFilters(withPage(state, page + 1)))
    );
  }, [queryClient, state, page, pageCount, unitsQ.isPlaceholderData]);

  // The filter choices read the catalogues' selection lists (active entries).
  const classes = useQuery(masterOptionsQueryOptions("kelas-unit"));
  const types = useQuery(masterOptionsQueryOptions("jenis-unit"));
  const models = useQuery(masterOptionsQueryOptions("model-unit"));
  const brands = useQuery(masterOptionsQueryOptions("merk-unit"));
  const simperCodes = useQuery(masterOptionsQueryOptions("kode-simper"));
  const departments = useQuery(masterOptionsQueryOptions("departemen"));
  const filterFields = React.useMemo(() => {
    const opts = (data?: readonly { id: string; name: string }[]) =>
      (data ?? []).map((o) => ({ value: o.id, label: o.name }));
    return unitFilterFields(t, {
      class: opts(classes.data),
      type: opts(types.data),
      model: opts(models.data),
      brand: opts(brands.data),
      simperCode: opts(simperCodes.data),
      department: opts(departments.data),
    });
  }, [
    t,
    classes.data,
    types.data,
    models.data,
    brands.data,
    simperCodes.data,
    departments.data,
  ]);
  const filterItems = filterFields.flatMap((field): FilterItem[] => {
    const f = state.filters[field.key];
    return f
      ? [
          {
            key: field.key,
            operator: f.operator,
            value: filterValueText(f),
            text: pillText(field, f, Infinity),
            parts: pillParts(field, f),
          },
        ]
      : [];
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
    editOne: (field: string) => fmt(t.fltEditOne, { field }),
    choice: {
      searchLabel: t.udbFilterSearch,
      clearLabel: t.faSkillClear,
      noMatchLabel: t.faSkillNoMatch,
      closeLabel: t.btnClose,
    },
  };

  const [delTarget, setDelTarget] = React.useState<UnitRow | null>(null);

  /**
   * Selection accumulates across pages, held as unit code to unit code: codes
   * are what the unit API addresses a unit by, and the confirmation counts and
   * names units whose rows are not on screen (`master-selection.ts`).
   */
  const [sel, setSel] = React.useState<Selection>(EMPTY_SELECTION);
  const [bulkOpen, setBulkOpen] = React.useState(false);

  /** The list, the selection list and the single-unit entries all read units. */
  const invalidate = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: ["units"] }),
      queryClient.invalidateQueries({ queryKey: ["unit"] }),
    ]);

  const del = useMutation({
    mutationFn: async (unit: UnitRow) => {
      const { error } = await api.v1.units({ code: unit.code }).delete();
      if (error) throw error;
    },
    onSuccess: async (_d, unit) => {
      await invalidate();
      pushToast("success", t.mdDelToastT, unit.code);
      setDelTarget(null);
      setSel((prev) => removeEntry(prev, unit.code));
    },
    // A unit with a bus schedule is refused with 409 and the API's wording.
    onError: (error) =>
      pushToast("error", t.udbDelT, errorMessage(error, t.loginErr)),
  });

  const bulkDel = useMutation({
    /** Chunked to the endpoint's own `maxItems`, as the master lists are. */
    mutationFn: async (codes: string[]) => {
      let deleted = 0;
      const blocked: { code: string; reason: string }[] = [];
      for (let i = 0; i < codes.length; i += BULK_CHUNK) {
        const result = await api.v1.units["bulk-delete"].post({
          codes: codes.slice(i, i + BULK_CHUNK),
        });
        if (result.error) throw result.error;
        deleted += result.data.deleted;
        blocked.push(...result.data.blocked);
      }
      return { deleted, blocked };
    },
    onSuccess: (result) => {
      setBulkOpen(false);
      // Only the refused units stay ticked: that shows *which* ones need their
      // bus schedule removed first.
      setSel((prev) =>
        afterBulkDelete(
          prev,
          result.blocked.map((b) => ({ id: b.code }))
        )
      );

      const shown = result.blocked.slice(0, 5).map((b) => b.code);
      const held = `${result.blocked.length} ${t.udbBulkHeld} ${shown.join(", ")}${
        result.blocked.length > shown.length ? ", …" : ""
      }`;

      if (!result.blocked.length)
        pushToast("success", t.mdDelToastT, `${result.deleted} ${t.udbSumB}`);
      else if (result.deleted)
        pushToast(
          "info",
          t.mdBulkPartT,
          fmt(t.udbBulkPartB, { n: result.deleted, held })
        );
      else pushToast("error", t.mdBulkNoneT, held);
    },
    onError: (error) =>
      pushToast("error", t.mdBulkDel, errorMessage(error, t.loginErr)),
    // A chunk that throws may have been preceded by chunks that landed.
    onSettled: () => invalidate(),
  });

  async function exportSheet() {
    try {
      // fetchBlob, not Eden: Treaty decodes an unrecognised body as text and
      // mangles the workbook past recovery (lib/api.ts). What is on screen:
      // the search and the filters, never the page.
      const qs = toExportQuery(state);
      const blob = await fetchBlob(
        qs ? `/v1/units/export?${qs}` : "/v1/units/export"
      );
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "database_unit.xlsx";
      a.click();
      URL.revokeObjectURL(url);
      pushToast("success", t.toastExportT, "database_unit.xlsx");
    } catch (error) {
      pushToast(
        "error",
        t.toastExportT,
        error instanceof Error ? error.message : t.loginErr
      );
    }
  }

  // The header checkbox governs the page, not the whole filtered set.
  const pageRows = rows.map((r) => ({
    id: r.code,
    name: r.code,
    writable: canW,
  }));
  const header = headerState(sel, pageRows);

  /** The register as it stands, for the pages that hand the admin back to it. */
  const viewQs = serializeUnitState(state);
  const here = viewQs ? `${base}?${viewQs}` : base;
  const importHref = `${base}/import?returnTo=${encodeURIComponent(here)}`;
  const addHref = addUnitHref(here);

  function resetAll() {
    lastQ.current = "";
    setQInput("");
    update(resetView(state));
  }

  const heads: { label: string; style?: React.CSSProperties }[] = [
    { label: t.thUnitCode },
    { label: t.unClass },
    { label: t.unType },
    { label: t.unModel },
    { label: t.unBrand },
    { label: t.unSimperCode },
    { label: t.thDept },
    { label: t.unSerial },
    { label: t.unEngine },
    { label: t.unDesc },
    { label: t.thStatus },
    { label: t.cmFtw },
    { label: t.thAct, style: { width: 110 } },
  ];

  return (
    <div className="flex flex-col gap-6">
      <PageTitle title={t.navUnitDb} sub={t.udbSub}>
        {canW ? (
          <div className="flex flex-wrap gap-2">
            {/* A page of its own, as the account import is: the flow carries
                two tables and should not push this list off the screen. */}
            <Button
              variant="secondary"
              pending={nav.isPending(importHref)}
              onClick={() => nav.push(importHref)}
            >
              <Upload />
              {t.udbImport}
            </Button>
            <Button
              pending={nav.isPending(addHref)}
              onClick={() => nav.push(addHref)}
            >
              <Plus />
              {t.udbAdd}
            </Button>
          </div>
        ) : null}
      </PageTitle>

      <Panel>
        <FilterBar
          fields={filterFields}
          menu={(query) => menuSections(filterFields, state.filters, query)}
          items={filterItems}
          labels={filterLabels}
          onApply={(key, draft) => {
            const field = filterFields.find((f) => f.key === key);
            const next =
              field &&
              parseFilter(field.type, draftRaw(draft.operator, draft.value));
            if (next) update(withFilter(state, key, next));
          }}
          onRemove={(key) => update(withoutFilter(state, key))}
          onClear={() => update(withoutFilters(state))}
          search={
            <SearchInput
              className="w-[280px] max-sm:w-full"
              placeholder={t.searchUnit}
              aria-label={t.searchUnit}
              value={qInput}
              onChange={(e) => setQInput(e.target.value)}
              onClear={() => {
                lastQ.current = "";
                setQInput("");
                update(withSearch(state, ""));
              }}
              clearLabel={t.clearSearch}
            />
          }
          actions={
            <>
              <Button variant="secondary" onClick={exportSheet}>
                <Download />
                {t.export}
              </Button>
              {/* Appended so the controls either side keep their position when
                  a selection appears and disappears. */}
              {canW && sel.size ? (
                <Button variant="destructive" onClick={() => setBulkOpen(true)}>
                  <Trash2 />
                  {t.mdBulkDel} ({sel.size})
                </Button>
              ) : null}
            </>
          }
        />

        {unitsQ.isPending || pastEnd ? (
          <TableSkeleton rows={8} />
        ) : rows.length ? (
          <div className="overflow-x-auto">
            <Table className="min-w-[1500px]">
              <TableHeader>
                <tr>
                  {canW ? (
                    <TableHead style={{ width: 44 }}>
                      <Checkbox
                        ref={(el) => {
                          // Indeterminate is a DOM property, not an attribute —
                          // there is no way to express it in JSX.
                          if (el) el.indeterminate = header.some && !header.all;
                        }}
                        checked={header.all}
                        onChange={() => setSel(togglePage(sel, pageRows))}
                        aria-label={t.mdSelAll}
                      />
                    </TableHead>
                  ) : null}
                  {heads.map((h) => (
                    <TableHead key={h.label} style={h.style}>
                      {h.label}
                    </TableHead>
                  ))}
                </tr>
              </TableHeader>
              <TableBody>
                {rows.map((u) => (
                  <TableRow key={u.id} selected={sel.has(u.code)}>
                    {canW ? (
                      <TableCell>
                        <Checkbox
                          checked={sel.has(u.code)}
                          onChange={() =>
                            setSel(toggleEntry(sel, u.code, u.code))
                          }
                          aria-label={fmt(t.udbSelRow, { code: u.code })}
                        />
                      </TableCell>
                    ) : null}
                    <TableCell>
                      <NameCell name={u.code} />
                    </TableCell>
                    {/* Names come resolved from the API, so renaming a class
                        shows here immediately with no per-unit update. */}
                    <TableCell>
                      <Badge variant="info">{u.className}</Badge>
                    </TableCell>
                    <TableCell className="text-(--text-secondary)">
                      {u.typeName}
                    </TableCell>
                    <TableCell>{u.modelName}</TableCell>
                    <TableCell>{u.brandName}</TableCell>
                    <TableCell className="text-(--text-secondary)">
                      {u.simperCodeName ?? "—"}
                    </TableCell>
                    {/* Named rather than dashed: no department is a category
                        here — a company-wide asset — not a blank to be filled. */}
                    <TableCell className="text-(--text-secondary)">
                      {u.departmentName ?? (
                        <span className="text-(--text-tertiary) italic">
                          {t.udbGlobal}
                        </span>
                      )}
                    </TableCell>
                    <TableCell className="font-mono text-(--text-secondary)">
                      {u.serial}
                    </TableCell>
                    <TableCell className="text-(--text-secondary)">
                      {u.engineBrand}
                    </TableCell>
                    <TableCell className="text-(--text-secondary)">
                      {u.description}
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-wrap gap-2">
                        {u.active ? (
                          <Badge variant="success" dot>
                            {t.stAktif}
                          </Badge>
                        ) : (
                          <Badge variant="danger" dot>
                            {t.stNonaktif}
                          </Badge>
                        )}
                        {u.standby ? (
                          <Badge variant="warning" dot>
                            {t.cmStandby}
                          </Badge>
                        ) : null}
                        {u.breakdown ? (
                          <Badge variant="danger" dot>
                            {t.cmBreakdown}
                          </Badge>
                        ) : null}
                      </div>
                    </TableCell>
                    <TableCell>
                      {/* Both states get a badge. A dash reads as "not
                          recorded", and not being fit to work is a fact about
                          the unit rather than a field nobody filled in. */}
                      <Badge variant={u.ftw ? "success" : "danger"} dot>
                        {u.ftw ? t.cmFtw : t.cmNonFtw}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      <div className="flex gap-2">
                        {canW ? (
                          <>
                            <IconButton
                              aria-label={t.udbEditT}
                              pending={nav.isPending(
                                editUnitHref(u.code, here)
                              )}
                              onClick={() =>
                                nav.push(editUnitHref(u.code, here))
                              }
                            >
                              <Pencil />
                            </IconButton>
                            <IconButton
                              danger
                              aria-label={t.udbDelAria}
                              onClick={() => setDelTarget(u)}
                            >
                              <Trash2 />
                            </IconButton>
                          </>
                        ) : null}
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        ) : (
          <StateBox
            icon={<Search className="text-(--color-primary-bright)" />}
            title={t.noResTitle}
            body={t.udbEmptyB}
          >
            <Button variant="secondary" className="mx-auto" onClick={resetAll}>
              {t.udbResetFilters}
            </Button>
          </StateBox>
        )}

        <PanelFoot>
          <FootSum>
            {t.attSumA} <b>{range}</b> {t.attSumB} <b>{total}</b> {t.udbSumB}
          </FootSum>
          <Pagination
            page={page}
            pageCount={pageCount}
            onPage={(next) => update(withPage(state, next))}
            per={String(pageSize)}
            perOptions={UNIT_PAGE_SIZES.map(String)}
            onPer={(next) =>
              update(withPageSize(state, Number(next) as UnitPageSize))
            }
          />
        </PanelFoot>
      </Panel>

      <Dialog
        open={!!delTarget}
        onClose={() => setDelTarget(null)}
        labelledBy="udbd-t"
      >
        <DialogIcon variant="danger">
          <Trash2 />
        </DialogIcon>
        {/* Unit wording throughout. This dialog was reading from the master
            catalogue's strings, so it offered to delete an *entry* and its
            button said "Hapus karyawan". */}
        <DialogTitle id="udbd-t">
          {t.udbDelT} &ldquo;{delTarget?.code}&rdquo;?
        </DialogTitle>
        <DialogBody>{t.udbDelB}</DialogBody>
        <DialogActions>
          <Button variant="ghost" onClick={() => setDelTarget(null)}>
            {t.btnCancel}
          </Button>
          <Button
            variant="destructive"
            disabled={del.isPending}
            onClick={() => delTarget && del.mutate(delTarget)}
          >
            {t.udbDelDo}
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog
        open={bulkOpen}
        onClose={() => setBulkOpen(false)}
        labelledBy="udbb-t"
      >
        <DialogIcon variant="danger">
          <Trash2 />
        </DialogIcon>
        <DialogTitle id="udbb-t">{t.udbBulkDelT}</DialogTitle>
        <DialogBody>
          <b>{sel.size}</b> {t.udbSumB}: {t.udbBulkDelB}
          {/* Every selected unit, including those ticked on other pages. */}
          <ul className="mt-3 max-h-48 list-disc overflow-y-auto pl-5 text-left">
            {selectedNames(sel).map((code) => (
              <li key={code}>{code}</li>
            ))}
          </ul>
        </DialogBody>
        <DialogActions>
          <Button variant="ghost" onClick={() => setBulkOpen(false)}>
            {t.btnCancel}
          </Button>
          <Button
            variant="destructive"
            disabled={bulkDel.isPending || !sel.size}
            onClick={() => bulkDel.mutate(selectedIds(sel))}
          >
            {t.mdBulkDel}
          </Button>
        </DialogActions>
      </Dialog>
    </div>
  );
}
