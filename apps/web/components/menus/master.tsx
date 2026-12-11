"use client";

import * as React from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import {
  Download,
  Pencil,
  Plus,
  Rows3,
  Search,
  Trash2,
  Upload,
} from "lucide-react";

import {
  CATALOGUE_PAGE_SIZES,
  draftRaw,
  filterValueText,
  parseFilter,
  UNIT_KIND_LABELS,
  UNIT_KINDS,
  type MasterKind,
  type UnitKind,
} from "@universe/contracts";

import type { AccessMode } from "@/lib/access";
import { api, errorMessage, fetchBlob } from "@/lib/api";
import { menuSections, pillParts, pillText } from "@/lib/filters";
import { menuLabel, useI18n } from "@/lib/i18n";
import { fmt } from "@/lib/i18n/fmt";
import { catalogueFilterFields } from "@/lib/master-filters";
import {
  catalogueListState,
  type CataloguePageSize,
  type CatalogueState,
} from "@/lib/master-url-state";
import { employeeQueryOptions } from "@/lib/queries/employees";
import {
  masterListQueryOptions,
  masterOptionsQueryOptions,
  recordCode,
  recordCompanyCode,
  recordCompanyName,
  recordDepartmentName,
  recordDescription,
  recordFleetAllocation,
  recordParentId,
  recordUnitKind,
  type CatalogueQuery,
  type MasterRecord,
} from "@/lib/queries/master";
import { useRole } from "@/components/providers/role-context";
import { Badge } from "@/components/ui/badge";
import { Button, IconButton } from "@/components/ui/button";
import { Checkbox, ToggleRow } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogActions,
  DialogBody,
  DialogIcon,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { FilterBar, type FilterItem } from "@/components/ui/filter-bar";
import { Input } from "@/components/ui/input";
import { Pagination } from "@/components/ui/pagination";
import { FootSum, PageTitle, Panel, PanelFoot } from "@/components/ui/panel";
import { SearchInput } from "@/components/ui/search-input";
import { Select } from "@/components/ui/select";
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

/**
 * The ten lookup catalogues, through one component and one route (design D3).
 *
 * The static port flattened every category into `{ name, a, b, c }`, where `a`
 * meant "description" here and "type" there. That is gone: `colsFor` names each
 * catalogue's real field, and a row is read by that name rather than by
 * position — which is also what lets the API describe each catalogue honestly
 * in its OpenAPI document.
 *
 * The four screens that used to ride this component and are not catalogues —
 * Bus, Running Text, Sound, Timeline — now have their own, because they never
 * shared a domain with these, only a table with a dialog.
 */

type Extra = "none" | "description";

const EXTRA_OF_KIND: Record<MasterKind, Extra> = {
  "jenis-unit": "none",
  "model-unit": "none",
  "merk-unit": "none",
  mess: "none",
  "kelas-unit": "description",
  simper: "description",
  "kode-simper": "description",
  departemen: "description",
  perusahaan: "description",
  jabatan: "description",
};

/**
 * Which catalogue owns which, mirroring the two foreign keys the API added.
 *
 * The owner is chosen when the record is created and never afterwards: moving
 * a department to another company would move every employee in it, so the
 * field is offered on add and disabled on edit. The API refuses the change
 * regardless — this only keeps the screen from suggesting it.
 */
const PARENT_OF_KIND: Partial<
  Record<MasterKind, { kind: MasterKind; field: "companyId" | "departmentId" }>
> = {
  departemen: { kind: "perusahaan", field: "companyId" },
  jabatan: { kind: "departemen", field: "departmentId" },
};

type Col = {
  key: "name" | "description" | "code" | "parent" | "fleet" | "unitKind";
  label: string;
  kind?: "text" | "select" | "bool";
  opts?: readonly string[];
};

function colsFor(kind: MasterKind, t: ReturnType<typeof useI18n>["t"]): Col[] {
  const name: Col = {
    key: "name",
    label:
      kind === "kelas-unit" || kind === "simper" || kind === "kode-simper"
        ? t.mdCode
        : kind === "departemen"
          ? t.thDept
          : kind === "perusahaan" || kind === "jabatan"
            ? menuLabel(t, kind)
            : t.mdNama,
  };
  // The owner leads, because it is what the row's identity starts with: two
  // departments may share a name and the company is what tells them apart.
  const parent = PARENT_OF_KIND[kind];
  const lead: Col[] = parent
    ? [{ key: "parent", label: menuLabel(t, parent.kind), kind: "select" }]
    : [];
  const code: Col[] =
    kind === "perusahaan" ? [{ key: "code", label: t.mdCode }] : [];
  const fleet: Col[] =
    kind === "jabatan"
      ? [{ key: "fleet", label: t.mdFleet, kind: "bool" }]
      : [];

  // Which silhouette the phone draws for units of this type (owner,
  // 2026-11-30): the admin's to set, so it is a column and a form field.
  if (kind === "jenis-unit")
    return [name, { key: "unitKind", label: t.mdUnitKind, kind: "select" }];

  switch (EXTRA_OF_KIND[kind]) {
    case "description":
      return [
        ...lead,
        name,
        ...code,
        { key: "description", label: t.mdDesc },
        ...fleet,
      ];
    default:
      return [name];
  }
}

/** Matches `maxItems` on the bulk-delete route; see the mutation for why. */
const BULK_CHUNK = 200;

/** A row's owner as the table writes it: the names carried on the paged row. */
const parentText = (cat: MasterKind, row: MasterRecord): string =>
  cat === "jabatan"
    ? `${recordCompanyCode(row)} / ${recordDepartmentName(row)}`
    : recordCompanyName(row);

const valueOf = (row: MasterRecord, key: Col["key"]): string =>
  key === "name"
    ? row.name
    : key === "description"
      ? recordDescription(row)
      : key === "code"
        ? recordCode(row)
        : key === "parent"
          ? recordParentId(row)
          : key === "unitKind"
            ? UNIT_KIND_LABELS[recordUnitKind(row)]
            : recordFleetAllocation(row)
              ? "1"
              : "0";

export function MasterMenu({
  mode,
  cat,
}: {
  mode: AccessMode;
  cat: MasterKind;
}) {
  const { t } = useI18n();
  const { pushToast } = useToast();
  const queryClient = useQueryClient();
  const router = useRouter();
  const canW = mode === "manage";
  /**
   * A `dept`-scoped caller who manages `jabatan` writes only their own
   * department's positions (the API answers 403 to anything else). The client
   * learns that department from the caller's own employee record, as the
   * employee form does, and offers nothing outside it.
   */
  const { scope, principal } = useRole();
  const ownDeptOnly = cat === "jabatan" && canW && scope !== "all";
  const ownNik = principal.kind === "user" ? principal.nik : null;
  const ownQ = useQuery({
    ...employeeQueryOptions(ownNik ?? ""),
    enabled: ownDeptOnly && Boolean(ownNik),
  });
  const ownDeptId = ownDeptOnly ? (ownQ.data?.departmentId ?? "") : "";
  const writable = (r: MasterRecord) =>
    canW && (!ownDeptOnly || (ownDeptId && recordParentId(r) === ownDeptId));
  const catLabel = menuLabel(t, cat);
  const cols = colsFor(cat, t);
  const extra = EXTRA_OF_KIND[cat];
  const parent = PARENT_OF_KIND[cat];

  /**
   * The owner catalogue, for the two kinds that have one, as the add dialog's
   * picker reads it: its selection list, active entries only, so a retired
   * company is not somewhere to file a new department.
   */
  const parentQ = useQuery({
    ...masterOptionsQueryOptions(parent?.kind ?? "perusahaan"),
    enabled: Boolean(parent),
  });
  /** A department's company, for the picker's label (the options carry the name). */
  const companiesQ = useQuery({
    ...masterOptionsQueryOptions("perusahaan"),
    enabled: cat === "jabatan",
  });

  const parentLabel = React.useCallback(
    (id: string) => {
      const row = (parentQ.data ?? []).find((r) => r.id === id);
      if (!row) return "—";
      if (cat !== "jabatan") return row.name;
      const company = (companiesQ.data ?? []).find(
        (c) => c.id === (row.companyId ?? "")
      );
      return company ? `${company.name} / ${row.name}` : row.name;
    },
    [parentQ.data, companiesQ.data, cat]
  );

  // The URL is the one source of truth for what the screen shows. It is read
  // through the same parser the route's prefetch uses, so both build the same
  // query key.
  const list = catalogueListState(cat);
  const searchParams = useSearchParams();
  const state = React.useMemo(
    () => list.parse(searchParams),
    [list, searchParams]
  );
  const { page, pageSize } = state;
  const query = list.toFilters(state) as CatalogueQuery;

  /* Written with the native `history.replaceState`, which Next syncs into
     `useSearchParams` without a server round trip; `router.replace` would
     re-run the route's prefetch on every change. `replace`, not `push`: Back
     leaves the screen, and coming back lands on the URL that holds the view. */
  const update = React.useCallback(
    (next: CatalogueState) => {
      const qs = list.serialize(next);
      // `null`, not `window.history.state`: Next's patched `replaceState`
      // skips the sync into `useSearchParams` for a state carrying its own
      // marker.
      window.history.replaceState(
        null,
        "",
        qs ? `${window.location.pathname}?${qs}` : window.location.pathname
      );
    },
    [list]
  );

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
      update(list.withSearch(state, next));
    }, SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [qInput, state, update, list]);

  // The management list: inactive entries belong here and nowhere a value is
  // being chosen. The previous page stays on screen while the next loads.
  const listQ = useQuery({
    ...masterListQueryOptions(cat, query),
    placeholderData: keepPreviousData,
  });
  const rows = React.useMemo(() => listQ.data?.rows ?? [], [listQ.data]);
  const total = listQ.data?.total ?? 0;
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const range = total
    ? `${(page - 1) * pageSize + 1}–${Math.min(total, page * pageSize)}`
    : "0";

  // A page past the end (a stale link, or a delete that emptied the last page)
  // lands on the new last page; until it does, the skeleton stands in for the
  // empty state.
  const pastEnd =
    !!listQ.data && !listQ.isPlaceholderData && list.isPastEnd(state, total);
  React.useEffect(() => {
    if (pastEnd) update(list.clampPage(state, total));
  }, [pastEnd, state, total, update, list]);

  // The next page is fetched ahead of the click that asks for it.
  React.useEffect(() => {
    if (listQ.isPlaceholderData || page >= pageCount) return;
    void queryClient.prefetchQuery(
      masterListQueryOptions(
        cat,
        list.toFilters(list.withPage(state, page + 1)) as CatalogueQuery
      )
    );
  }, [queryClient, cat, list, state, page, pageCount, listQ.isPlaceholderData]);

  const filterFields = React.useMemo(() => catalogueFilterFields(t), [t]);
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
      searchLabel: t.faSkillSearch,
      clearLabel: t.faSkillClear,
      noMatchLabel: t.faSkillNoMatch,
      closeLabel: t.btnClose,
    },
  };

  const [dlgOpen, setDlgOpen] = React.useState(false);
  const [editing, setEditing] = React.useState<MasterRecord | null>(null);
  const [fName, setFName] = React.useState("");
  const [fDesc, setFDesc] = React.useState("");
  const [fCode, setFCode] = React.useState("");
  const [fParent, setFParent] = React.useState("");
  const [fFleet, setFFleet] = React.useState(false);
  const [fKind, setFKind] = React.useState<UnitKind>("other");
  const [fActive, setFActive] = React.useState(true);
  const [errName, setErrName] = React.useState(false);
  const [errParent, setErrParent] = React.useState(false);
  const [delTarget, setDelTarget] = React.useState<MasterRecord | null>(null);

  /**
   * Selection accumulates across pages, held as id to display name so the
   * confirmation counts and names entries whose rows are not on screen
   * (`master-selection.ts`).
   */
  const [sel, setSel] = React.useState<Selection>(EMPTY_SELECTION);
  const [bulkOpen, setBulkOpen] = React.useState(false);

  /**
   * Invalidate rather than `router.refresh()`: the list is client state owned
   * by the query cache, and a route refresh would re-render the shell around it
   * without touching the data that changed.
   *
   * Both entries for this kind, not just the one this screen reads: the
   * management list and the active-only selection list are separate cache
   * entries, and a record deactivated here has to leave every dropdown too.
   */
  const invalidateAll = () =>
    queryClient.invalidateQueries({ queryKey: ["master", cat] });

  const save = useMutation({
    mutationFn: async (input: {
      id: string | null;
      name: string;
      description: string;
      code: string;
      parentId: string;
      fleetAllocation: boolean;
      unitKind: UnitKind;
      active: boolean;
    }) => {
      const body = {
        name: input.name,
        ...(extra === "description" ? { description: input.description } : {}),
        ...(cat === "perusahaan" ? { code: input.code } : {}),
        ...(cat === "jabatan"
          ? { fleetAllocation: input.fleetAllocation }
          : {}),
        ...(cat === "jenis-unit" ? { unitKind: input.unitKind } : {}),
        active: input.active,
      };
      const result = input.id
        ? await api.v1.master({ kind: cat })({ id: input.id }).patch(body)
        : // The owner is sent on create only. The API ignores it on an edit,
          // so sending it would be a promise this screen cannot keep.
          await api.v1
            .master({ kind: cat })
            .post(parent ? { ...body, [parent.field]: input.parentId } : body);
      if (result.error) throw result.error;
      return result.data;
    },
    onSuccess: async (_data, input) => {
      await invalidateAll();
      pushToast(
        "success",
        input.id ? t.mdEditToastT : t.mdAddToastT,
        input.name
      );
      setDlgOpen(false);
    },
    // The API's own message, not a generic one: a 409 here is a
    // case-insensitive duplicate, and saying so is the difference between the
    // operator fixing it and retyping the same name.
    onError: (error) =>
      pushToast("error", t.mdAdd, errorMessage(error, t.loginErr)),
  });

  const del = useMutation({
    mutationFn: async (row: MasterRecord) => {
      const { error } = await api.v1
        .master({ kind: cat })({ id: row.id })
        .delete();
      if (error) throw error;
    },
    onSuccess: async (_data, row) => {
      await invalidateAll();
      pushToast("success", t.mdDelToastT, row.name);
      setDelTarget(null);
      setSel((prev) => removeEntry(prev, row.id));
    },
    // A refused delete carries the referencing count, which is what tells the
    // operator to deactivate instead. The list is untouched either way.
    onError: (error) =>
      pushToast("error", t.mdDelT, errorMessage(error, t.loginErr)),
  });

  const bulkDel = useMutation({
    /**
     * Chunked to the endpoint's own `maxItems`, so a selection accumulated
     * across pages cannot fail as a whole on a cap the operator never sees.
     * The route deletes one row per statement and reports what it refused, so
     * merging chunk results loses nothing.
     */
    mutationFn: async (ids: string[]) => {
      let deleted = 0;
      const blocked: { id: string; name: string; references: number }[] = [];
      for (let i = 0; i < ids.length; i += BULK_CHUNK) {
        const result = await api.v1
          .master({ kind: cat })
          ["bulk-delete"].post({ ids: ids.slice(i, i + BULK_CHUNK) });
        if (result.error) throw result.error;
        deleted += result.data.deleted;
        blocked.push(...result.data.blocked);
      }
      return { deleted, blocked };
    },
    onSuccess: (result) => {
      setBulkOpen(false);
      // Only the refused entries stay ticked: leaving them selected shows
      // *which* ones need dealing with, rather than making the operator
      // re-find the names from a toast.
      setSel((prev) => afterBulkDelete(prev, result.blocked));

      const shown = result.blocked.slice(0, 5).map((b) => b.name);
      const used = `${result.blocked.length} ${t.mdBulkUsed} ${shown.join(", ")}${
        result.blocked.length > shown.length ? ", …" : ""
      }`;

      if (!result.blocked.length)
        pushToast("success", t.mdDelToastT, `${result.deleted} ${t.mdSumB}`);
      else if (result.deleted)
        pushToast(
          "info",
          t.mdBulkPartT,
          `${result.deleted} ${t.mdSumB} — ${used}`
        );
      else pushToast("error", t.mdBulkNoneT, used);
    },
    onError: (error) =>
      pushToast("error", t.mdBulkDel, errorMessage(error, t.loginErr)),
    // In `onSettled` rather than `onSuccess`: a chunk that throws may still
    // have been preceded by chunks that landed, and the list has to catch up
    // either way.
    onSettled: () => invalidateAll(),
  });

  async function exportSheet() {
    try {
      // fetchBlob, not Eden: Treaty decodes an unrecognised body as text and
      // mangles every invalid UTF-8 byte, so the workbook downloads and then
      // refuses to open (lib/api.ts).
      // What is on screen: the search and Status, never the page.
      const qs = list.toExportQuery(state);
      const blob = await fetchBlob(
        qs ? `/v1/master/${cat}/export?${qs}` : `/v1/master/${cat}/export`
      );
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${cat}.xlsx`;
      a.click();
      URL.revokeObjectURL(url);
      pushToast("success", t.toastExportT, `${cat}.xlsx`);
    } catch (error) {
      pushToast(
        "error",
        t.toastExportT,
        error instanceof Error ? error.message : t.loginErr
      );
    }
  }

  const pageRows = rows.map((r) => ({
    id: r.id,
    name: r.name,
    writable: Boolean(writable(r)),
  }));
  const header = headerState(sel, pageRows);

  function resetAll() {
    lastQ.current = "";
    setQInput("");
    update(list.resetView(state));
  }

  function openAdd() {
    setEditing(null);
    setFName("");
    setFDesc("");
    setFCode("");
    setFFleet(false);
    setFKind("other");
    // Pre-selected when there is exactly one to choose, which is the common
    // case for a single-company installation and saves a click that has no
    // decision in it.
    setFParent(
      ownDeptOnly
        ? ownDeptId
        : (parentQ.data ?? []).length === 1
          ? (parentQ.data![0]!.id ?? "")
          : ""
    );
    setFActive(true);
    setErrName(false);
    setErrParent(false);
    setDlgOpen(true);
  }
  function openEdit(r: MasterRecord) {
    setEditing(r);
    setFName(r.name);
    setFDesc(recordDescription(r));
    setFCode(recordCode(r));
    setFParent(recordParentId(r));
    setFFleet(recordFleetAllocation(r));
    setFKind(recordUnitKind(r));
    setFActive(r.active);
    setErrName(false);
    setErrParent(false);
    setDlgOpen(true);
  }
  function submit(e: React.FormEvent) {
    e.preventDefault();
    const name = fName.trim();
    // Only on create: the owner is not editable, so an edit cannot be missing
    // one it is not being asked for.
    const missingParent = Boolean(parent) && !editing && !fParent;
    setErrName(!name);
    setErrParent(missingParent);
    if (!name || missingParent) return;
    save.mutate({
      id: editing?.id ?? null,
      name,
      description: fDesc,
      code: fCode.trim(),
      parentId: fParent,
      fleetAllocation: fFleet,
      unitKind: fKind,
      active: fActive,
    });
  }

  const fieldValue = (key: Col["key"]) =>
    key === "name"
      ? fName
      : key === "description"
        ? fDesc
        : key === "code"
          ? fCode
          : fParent;
  const setFieldValue = (key: Col["key"], v: string) =>
    key === "name"
      ? setFName(v)
      : key === "description"
        ? setFDesc(v)
        : key === "code"
          ? setFCode(v)
          : setFParent(v);

  return (
    <div className="flex flex-col gap-6">
      <PageTitle title={catLabel} sub={t.mdSub}>
        {/* Presentation only — the API refuses every write without `manage` on
            this catalogue's own menu, regardless of what renders here. */}
        {canW ? (
          <div className="flex flex-wrap gap-2">
            {/* A page of its own, as the account import is: the flow carries
                two tables and should not push this list off the screen. */}
            <Button
              variant="secondary"
              onClick={() => router.push(`/${cat}/import`)}
            >
              <Upload />
              {t.udbImport}
            </Button>
            <Button onClick={openAdd}>
              <Plus />
              {t.mdAdd}
            </Button>
          </div>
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
            const next =
              field &&
              parseFilter(field.type, draftRaw(draft.operator, draft.value));
            if (next) update(list.withFilter(state, key, next));
          }}
          onRemove={(key) => update(list.withoutFilter(state, key))}
          onClear={() => update(list.withoutFilters(state))}
          search={
            <SearchInput
              className="w-[280px] max-sm:w-full"
              placeholder={t.mdSearchPh}
              aria-label={t.mdSearchPh}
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
            <>
              <Button variant="secondary" onClick={exportSheet}>
                <Download />
                {t.export}
              </Button>
              {/* Over the rows, so beside Export; it appears and disappears
                  with the selection, at the end so nothing else moves. */}
              {canW && sel.size ? (
                <Button variant="destructive" onClick={() => setBulkOpen(true)}>
                  <Trash2 />
                  {t.mdBulkDel} ({sel.size})
                </Button>
              ) : null}
            </>
          }
        />

        {listQ.isPending || pastEnd ? (
          <TableSkeleton rows={8} />
        ) : rows.length ? (
          <Table>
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
                {cols.map((c) => (
                  <TableHead key={c.key}>{c.label}</TableHead>
                ))}
                <TableHead>{t.thStatus}</TableHead>
                <TableHead style={{ width: 110 }}>{t.thAct}</TableHead>
              </tr>
            </TableHeader>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.id} selected={sel.has(r.id)}>
                  {canW ? (
                    <TableCell>
                      <Checkbox
                        disabled={!writable(r)}
                        checked={sel.has(r.id)}
                        onChange={() => setSel(toggleEntry(sel, r.id, r.name))}
                        aria-label={`${t.mdSelRow} — ${r.name}`}
                      />
                    </TableCell>
                  ) : null}
                  {cols.map((c) => (
                    <TableCell key={c.key} className="max-w-[420px]">
                      {c.key === "name" ? (
                        <span className="font-semibold">{r.name}</span>
                      ) : c.key === "fleet" ? (
                        <Badge
                          variant={
                            recordFleetAllocation(r) ? "success" : "neutral"
                          }
                          dot
                        >
                          {recordFleetAllocation(r)
                            ? t.mdFleetYes
                            : t.mdFleetNo}
                        </Badge>
                      ) : (
                        <span className="text-(--text-secondary)">
                          {/* The row carries the owner's name; the stored id
                              is not something anyone reads by. */}
                          {c.key === "parent"
                            ? parentText(cat, r)
                            : valueOf(r, c.key)}
                        </span>
                      )}
                    </TableCell>
                  ))}
                  <TableCell>
                    <Badge variant={r.active ? "success" : "danger"} dot>
                      {r.active ? t.stAktif : t.stNonaktif}
                    </Badge>
                  </TableCell>
                  <TableCell>
                    <div className="flex gap-2">
                      {writable(r) ? (
                        <>
                          <IconButton
                            aria-label={t.mdEditT}
                            onClick={() => openEdit(r)}
                          >
                            <Pencil />
                          </IconButton>
                          <IconButton
                            danger
                            aria-label={t.empDel}
                            onClick={() => setDelTarget(r)}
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
        ) : (
          <StateBox
            icon={<Search className="text-(--color-primary-bright)" />}
            title={t.noResTitle}
            body={t.mdEmptyB}
          >
            <Button variant="secondary" className="mx-auto" onClick={resetAll}>
              {t.empResetF}
            </Button>
          </StateBox>
        )}

        <PanelFoot>
          <FootSum>
            {t.attSumA} <b>{range}</b> {t.attSumB} <b>{total}</b> {t.mdSumB} —{" "}
            {catLabel}
          </FootSum>
          <Pagination
            page={page}
            pageCount={pageCount}
            onPage={(next) => update(list.withPage(state, next))}
            per={String(pageSize)}
            perOptions={CATALOGUE_PAGE_SIZES.map(String)}
            onPer={(next) =>
              update(
                list.withPageSize(state, Number(next) as CataloguePageSize)
              )
            }
          />
        </PanelFoot>
      </Panel>

      <Dialog
        open={dlgOpen}
        onClose={() => setDlgOpen(false)}
        labelledBy="md-t"
      >
        <DialogIcon variant="info">
          <Rows3 />
        </DialogIcon>
        <DialogTitle id="md-t">{editing ? t.mdEditT : t.mdAdd}</DialogTitle>
        <DialogBody>{t.mdDlgB}</DialogBody>
        <form onSubmit={submit} noValidate>
          {cols.map((c) => (
            <Field
              key={c.key}
              className="mt-4"
              label={c.label}
              htmlFor={`md-f-${c.key}`}
              required={
                c.key === "name" || c.key === "code" || c.key === "parent"
              }
              error={
                (c.key === "name" && errName) ||
                (c.key === "parent" && errParent)
              }
              errorMessage={
                c.key === "name"
                  ? t.mdErrName
                  : c.key === "parent"
                    ? t.mdErrParent
                    : undefined
              }
              helper={
                c.key === "parent" && editing ? t.mdParentLocked : undefined
              }
            >
              {c.key === "fleet" ? (
                <ToggleRow htmlFor="md-f-fleet">
                  <Checkbox
                    id="md-f-fleet"
                    checked={fFleet}
                    onChange={(e) => setFFleet(e.target.checked)}
                  />
                  {t.mdFleetHint}
                </ToggleRow>
              ) : c.key === "unitKind" ? (
                <Select
                  id="md-f-unitKind"
                  value={fKind}
                  onChange={(e) => setFKind(e.target.value as UnitKind)}
                >
                  {UNIT_KINDS.map((k) => (
                    <option key={k} value={k}>
                      {UNIT_KIND_LABELS[k]}
                    </option>
                  ))}
                </Select>
              ) : c.key === "parent" ? (
                <Select
                  id="md-f-parent"
                  value={fParent}
                  // Set once, at creation. Changing it would move every
                  // employee filed under this row to somewhere nobody chose,
                  // and the API refuses it regardless.
                  disabled={Boolean(editing)}
                  onChange={(e) => setFParent(e.target.value)}
                >
                  <option value="">{t.mdPickParent}</option>
                  {(parentQ.data ?? [])
                    .filter((o) => !ownDeptOnly || o.id === ownDeptId)
                    .map((o) => (
                      <option key={o.id} value={o.id}>
                        {parentLabel(o.id)}
                      </option>
                    ))}
                </Select>
              ) : c.kind === "select" ? (
                <Select
                  id={`md-f-${c.key}`}
                  value={fieldValue(c.key)}
                  onChange={(e) => setFieldValue(c.key, e.target.value)}
                >
                  {(c.opts ?? []).map((o) => (
                    <option key={o} value={o}>
                      {o}
                    </option>
                  ))}
                </Select>
              ) : (
                <Input
                  id={`md-f-${c.key}`}
                  value={fieldValue(c.key)}
                  onChange={(e) => setFieldValue(c.key, e.target.value)}
                />
              )}
            </Field>
          ))}
          <ToggleRow className="mt-4" htmlFor="md-active">
            <Checkbox
              id="md-active"
              checked={fActive}
              onChange={(e) => setFActive(e.target.checked)}
            />
            {t.stAktif}
          </ToggleRow>
          <DialogActions>
            <Button
              type="button"
              variant="ghost"
              onClick={() => setDlgOpen(false)}
            >
              {t.btnCancel}
            </Button>
            <Button type="submit" disabled={save.isPending}>
              {editing ? t.udbSaveEdit : t.mdSaveAdd}
            </Button>
          </DialogActions>
        </form>
      </Dialog>

      <Dialog
        open={!!delTarget}
        onClose={() => setDelTarget(null)}
        labelledBy="mdd-t"
      >
        <DialogIcon variant="danger">
          <Trash2 />
        </DialogIcon>
        <DialogTitle id="mdd-t">
          {t.mdDelT} &ldquo;{delTarget?.name}&rdquo;?
        </DialogTitle>
        <DialogBody>{t.mdDelB}</DialogBody>
        <DialogActions>
          <Button variant="ghost" onClick={() => setDelTarget(null)}>
            {t.btnCancel}
          </Button>
          <Button
            variant="destructive"
            disabled={del.isPending}
            onClick={() => delTarget && del.mutate(delTarget)}
          >
            {t.mdDelDo}
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog
        open={bulkOpen}
        onClose={() => setBulkOpen(false)}
        labelledBy="mdb-t"
      >
        <DialogIcon variant="danger">
          <Trash2 />
        </DialogIcon>
        <DialogTitle id="mdb-t">{t.mdBulkDelT}</DialogTitle>
        <DialogBody>
          <b>{sel.size}</b> {t.mdSumB} — {t.mdBulkDelB}
          {/* Every selected entry, including those ticked on other pages. */}
          <ul className="mt-3 max-h-48 list-disc overflow-y-auto pl-5 text-left">
            {selectedNames(sel).map((name, i) => (
              <li key={`${i}-${name}`}>{name}</li>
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
