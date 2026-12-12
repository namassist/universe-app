"use client";

import * as React from "react";
import { useSearchParams } from "next/navigation";
import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import {
  Download,
  Eye,
  Pencil,
  Plus,
  ScanFace,
  Search,
  Trash2,
  Upload,
} from "lucide-react";

import {
  draftRaw,
  EXPIRING_SIMPER_DAYS,
  filterValueText,
  PAGE_SIZES,
  parseFilter,
  type EmployeeStatus,
  type PageSize,
} from "@universe/contracts";

import type { AccessMode } from "@/lib/access";
import { api, errorMessage, fetchBlob } from "@/lib/api";
import { localToday, registerFilterFields } from "@/lib/employees-filters";
import { addEmployeeHref } from "@/lib/employees-form-rules";
import {
  positionOptions,
  reconcilePositions,
  type PositionOption,
} from "@/lib/employees-positions";
import {
  clampPage,
  isPastEnd,
  parseRegisterState,
  resetView,
  serializeRegisterState,
  toExportQuery,
  toFilters,
  withFilter,
  withoutFilter,
  withoutFilters,
  withPage,
  withPageSize,
  withSearch,
  type RegisterState,
} from "@/lib/employees-url-state";
import { menuSections, pillParts, pillText } from "@/lib/filters";
import { useI18n } from "@/lib/i18n";
import { fmt } from "@/lib/i18n/fmt";
import {
  employeeQueryOptions,
  employeesQueryOptions,
  photoUrl,
  type EmployeeListRow,
} from "@/lib/queries/employees";
import {
  masterOptionsQueryOptions,
  optionParentId,
} from "@/lib/queries/master";
import { photoSubmissionsQueryOptions } from "@/lib/queries/photo-submissions";
import { useNavigation } from "@/lib/use-navigation";
import { useRole } from "@/components/providers/role-context";
import { Avatar, initialsOf } from "@/components/ui/avatar";
import { Badge, type BadgeVariant } from "@/components/ui/badge";
import { Button, IconButton } from "@/components/ui/button";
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

function simperVariant(exp: string): BadgeVariant {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const d = new Date(`${exp}T00:00:00`);
  if (d.getTime() < today.getTime()) return "danger";
  const days = (d.getTime() - today.getTime()) / 86400000;
  return days <= EXPIRING_SIMPER_DAYS ? "warning" : "info";
}

/** How many code chips the SIMPER cell shows before folding into "+N". */
const SIMPER_CODES_SHOWN = 3;

/**
 * Category badge (coloured by expiry), up to three code chips, then a "+N"
 * chip whose tooltip lists every code. Codes show without a category; a dash
 * only when there is neither.
 */
function SimperCell({ row: r }: { row: EmployeeListRow }) {
  const codes = r.simperCodes;
  if (!r.simperTypeName && !codes.length)
    return <span className="text-(--text-tertiary)">—</span>;
  const rest = codes.length - SIMPER_CODES_SHOWN;
  return (
    <div className="flex flex-wrap items-center gap-1">
      {r.simperTypeName ? (
        <Badge
          variant={r.simperExp ? simperVariant(r.simperExp) : "info"}
          title={[r.simperNo, r.simperExp && `s/d ${r.simperExp}`]
            .filter(Boolean)
            .join(" · ")}
        >
          {r.simperTypeName}
        </Badge>
      ) : null}
      {codes.slice(0, SIMPER_CODES_SHOWN).map((code) => (
        <Badge key={code} className="px-1.5 py-0 font-medium">
          {code}
        </Badge>
      ))}
      {rest > 0 ? (
        <Badge className="px-1.5 py-0 font-medium" title={codes.join(", ")}>
          +{rest}
        </Badge>
      ) : null}
    </div>
  );
}

/**
 * The employee register.
 *
 * Search, the status filter, and the department filter are served by the API
 * rather than applied to a full list here (design D12): the search has to reach
 * the joined catalogue names, which the browser has no index for, and a real
 * site's register is hundreds to thousands of rows.
 *
 * There is no `cuti` option any more (design D7). Leave is dated and belongs to
 * the roster; an employment status has no date and cannot answer "until when",
 * so a filter for it here would have been filtering on a value nothing writes.
 */
export function EmployeesMenu({ mode }: { mode: AccessMode }) {
  const { t } = useI18n();
  const { pushToast } = useToast();
  const queryClient = useQueryClient();
  const nav = useNavigation();
  const base = `/employees`;
  const canW = mode === "manage";
  const { scope } = useRole();

  // The URL is the one source of truth for what the register shows. It is read
  // through the same parser the server prefetch uses, so both build the same
  // query key.
  const searchParams = useSearchParams();
  const state = React.useMemo(
    () => parseRegisterState(searchParams),
    [searchParams]
  );
  const { page, pageSize } = state;
  const filters = toFilters(state);
  // The add form carries the view the admin is leaving, so it can come back
  // to it. Built from the same state the URL is read into.
  const registerQs = serializeRegisterState(state);
  const addHref = addEmployeeHref(registerQs ? `${base}?${registerQs}` : base);

  /* Written with the native `history.replaceState`, which Next syncs into
     `useSearchParams` without a server round trip; `router.replace` would
     re-run the page's prefetch on every change. `replace`, not `push`: Back
     leaves the register, and coming back lands on the URL that holds the view. */
  const update = React.useCallback((next: RegisterState) => {
    const qs = serializeRegisterState(next);
    // `null`, not `window.history.state`: Next's patched `replaceState` treats
    // a state carrying its own `__NA` marker as an internal call and skips the
    // sync into `useSearchParams`, so the screen would never see the change.
    // Next copies its internals into the new entry itself.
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

  const [delTarget, setDelTarget] = React.useState<EmployeeListRow | null>(
    null
  );

  // The previous page stays on screen while the next one loads.
  const employeesQ = useQuery({
    ...employeesQueryOptions(filters),
    placeholderData: keepPreviousData,
  });
  const rows = React.useMemo(
    () => employeesQ.data?.rows ?? [],
    [employeesQ.data]
  );
  const total = employeesQ.data?.total ?? 0;
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const range = total
    ? `${(page - 1) * pageSize + 1}–${Math.min(total, page * pageSize)}`
    : "0";

  // A page past the end (a stale link, or a delete that emptied the last page)
  // lands on the new last page.
  // Until it lands, the skeleton stands in for the empty state: the page is
  // empty because it is past the end, not because nothing matches.
  const pastEnd =
    !!employeesQ.data &&
    !employeesQ.isPlaceholderData &&
    isPastEnd(state, total);
  React.useEffect(() => {
    if (pastEnd) update(clampPage(state, total));
  }, [pastEnd, state, total, update]);

  // The next page is fetched ahead of the click that asks for it.
  React.useEffect(() => {
    if (employeesQ.isPlaceholderData || page >= pageCount) return;
    void queryClient.prefetchQuery(
      employeesQueryOptions(toFilters(withPage(state, page + 1)))
    );
  }, [queryClient, state, page, pageCount, employeesQ.isPlaceholderData]);

  // Active rows only: a retired department is not something anyone filters for,
  // and the employees still in it keep showing its name in their own column.
  const departments = useQuery(masterOptionsQueryOptions("departemen"));
  // Active positions, each knowing its department, and the SIMPER categories.
  // Both come with the first page (lib/employees-prefetch.ts).
  const positionsQ = useQuery(masterOptionsQueryOptions("jabatan"));
  const categoriesQ = useQuery(masterOptionsQueryOptions("simper"));
  const positions = React.useMemo<PositionOption[]>(
    () =>
      (positionsQ.data ?? []).map((p) => ({
        id: p.id,
        name: p.name,
        departmentId: optionParentId(p),
      })),
    [positionsQ.data]
  );
  // A scoped caller's department comes from their own employee record; the
  // Jabatan options wait for it rather than offer other departments' positions.
  const { principal } = useRole();
  const ownNik = principal.kind === "user" ? principal.nik : null;
  const own = useQuery({
    ...employeeQueryOptions(ownNik ?? ""),
    enabled: scope !== "all" && scope !== null && !!ownNik,
  });
  const scopeDepartmentId =
    scope === "all" || scope === null
      ? undefined
      : (own.data?.departmentId ?? null);

  // Only an admin who can act on photos asks for the queue; the count is the
  // badge on the button that opens it.
  const waiting = useQuery(photoSubmissionsQueryOptions(canW)).data?.total ?? 0;

  const del = useMutation({
    mutationFn: async (row: EmployeeListRow) => {
      const { error } = await api.v1.employees({ nik: row.nik }).delete();
      if (error) throw error;
    },
    onSuccess: async (_d, row) => {
      await queryClient.invalidateQueries({ queryKey: ["employees"] });
      setDelTarget(null);
      pushToast("success", t.toastDelT, `${row.name} ${t.toastDelD}`);
    },
    // An employee whose NIK an account carries is refused with 409 and the
    // API's own wording, which names the account (design D10).
    onError: (error) =>
      pushToast("error", t.empDelT1, errorMessage(error, t.loginErr)),
  });

  async function exportSheet() {
    try {
      // fetchBlob, not Eden — Treaty decodes an unrecognised body as text and
      // mangles the workbook past recovery (lib/api.ts).
      // What is on screen: the search and filters, never the page.
      const qs = toExportQuery(state);
      const blob = await fetchBlob(
        qs ? `/v1/employees/export?${qs}` : "/v1/employees/export"
      );
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "karyawan.xlsx";
      a.click();
      URL.revokeObjectURL(url);
      pushToast("success", t.toastExportT, "karyawan.xlsx");
    } catch (error) {
      pushToast(
        "error",
        t.toastExportT,
        error instanceof Error ? error.message : t.loginErr
      );
    }
  }

  function resetAll() {
    lastQ.current = "";
    setQInput("");
    update(resetView(state));
  }

  // The filter menu is derived from the column definitions, in column order.
  const simperCodes = useQuery(masterOptionsQueryOptions("kode-simper"));
  const filterFields = React.useMemo(
    () =>
      registerFilterFields(t, localToday(), {
        scoped: scope !== "all",
        unavailable: [
          ...(departments.isError ? ["department"] : []),
          ...(positionsQ.isError ? ["position"] : []),
          ...(categoriesQ.isError ? ["simperCategory"] : []),
          ...(simperCodes.isError ? ["simperCode"] : []),
        ],
        simperCodes: (simperCodes.data ?? []).map((c) => ({
          value: c.id,
          label: c.name,
        })),
        departments: (departments.data ?? []).map((d) => ({
          value: d.id,
          label: d.name,
        })),
        positions: positionOptions(
          positions,
          state.filters,
          scopeDepartmentId
        ).map((p) => ({ value: p.id, label: p.name })),
        simperCategories: (categoriesQ.data ?? []).map((c) => ({
          value: c.id,
          label: c.name,
        })),
      }),
    [
      t,
      scope,
      departments.data,
      positions,
      state.filters,
      scopeDepartmentId,
      categoriesQ.data,
      simperCodes.data,
      departments.isError,
      positionsQ.isError,
      categoriesQ.isError,
      simperCodes.isError,
    ]
  );
  // A change to the Departemen filter can leave picked positions that no
  // longer belong to it; they go, and with them the Jabatan pill if empty.
  const narrow = (next: RegisterState): RegisterState => ({
    ...next,
    filters: reconcilePositions(next.filters, positions),
  });
  const filterItems = filterFields.flatMap((field): FilterItem[] => {
    const f = state.filters[field.key];
    return f
      ? [
          {
            key: field.key,
            operator: f.operator,
            value: filterValueText(f),
            // The whole sentence, every value: the pill itself shows two.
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

  function statusBadge(row: EmployeeListRow) {
    const map: Record<EmployeeStatus, { v: BadgeVariant; l: string }> = {
      aktif: { v: "success", l: t.stAktif },
      // Warning, not danger: standby is on the payroll, just not on a unit.
      standby: { v: "warning", l: t.stStandby },
      nonaktif: { v: "danger", l: t.stNonaktif },
    };
    /* Info, not warning: a standby the system set for today's induction ends
       by itself tomorrow, and the admin should not mistake it for theirs. */
    if (row.inductionHold)
      return (
        <Badge variant="info" dot title={t.stStandbyInductionHint}>
          {t.stStandbyInduction}
        </Badge>
      );
    const m = map[row.status];
    return (
      <Badge variant={m.v} dot>
        {m.l}
      </Badge>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <PageTitle title={t.navEmployees} sub={t.empSub}>
        {canW ? (
          <div className="flex flex-wrap gap-2">
            {/* A page of its own, as the import is: the queue and the two
                photos side by side need the room. The badge is the count of
                photos waiting. */}
            <Button
              variant="secondary"
              pending={nav.isPending(`${base}/photos`)}
              onClick={() => nav.push(`${base}/photos`)}
            >
              <ScanFace />
              {t.photoReviewBtn}
              {waiting > 0 ? <Badge variant="warning">{waiting}</Badge> : null}
            </Button>
            {/* A page of its own, as every other import is: the flow carries
                two tables and should not push this list off the screen. */}
            <Button
              variant="secondary"
              pending={nav.isPending(`${base}/import`)}
              onClick={() => nav.push(`${base}/import`)}
            >
              <Upload />
              {t.udbImport}
            </Button>
            <Button
              pending={nav.isPending(addHref)}
              onClick={() => nav.push(addHref)}
            >
              <Plus />
              {t.empAdd}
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
            if (next) update(narrow(withFilter(state, key, next)));
          }}
          onRemove={(key) => update(narrow(withoutFilter(state, key)))}
          onClear={() => update(withoutFilters(state))}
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
                update(withSearch(state, ""));
              }}
              clearLabel={t.clearSearch}
            />
          }
          actions={
            <Button variant="secondary" onClick={exportSheet}>
              <Download />
              {t.export}
            </Button>
          }
        />

        {employeesQ.isPending || pastEnd ? (
          <TableSkeleton rows={8} />
        ) : rows.length ? (
          <Table>
            <TableHeader>
              <tr>
                <TableHead>{t.thNama}</TableHead>
                <TableHead>{t.cmNik}</TableHead>
                <TableHead className="max-xl:hidden">{t.thDept}</TableHead>
                <TableHead>{t.thPos}</TableHead>
                <TableHead>{t.cmSimper}</TableHead>
                <TableHead>{t.thStatus}</TableHead>
                <TableHead className="w-[140px]">{t.thAct}</TableHead>
              </tr>
            </TableHeader>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.id}>
                  <TableCell>
                    <div className="flex items-center gap-3">
                      {/* The stored photo, with the initials underneath as the
                          fallback for a row whose file is gone. */}
                      <Avatar
                        src={photoUrl(r)}
                        alt={r.name}
                        className="shrink-0"
                      >
                        {initialsOf(r.name)}
                      </Avatar>
                      <button
                        type="button"
                        onClick={() => nav.push(`${base}/${r.nik}`)}
                        className="cursor-pointer text-left font-semibold text-inherit hover:underline"
                      >
                        {r.name}
                      </button>
                    </div>
                  </TableCell>
                  <TableCell className="font-mono text-(--text-secondary) tabular-nums">
                    {r.nik}
                  </TableCell>
                  <TableCell className="max-xl:hidden">
                    {r.departmentName}
                  </TableCell>
                  <TableCell>{r.positionName}</TableCell>
                  <TableCell>
                    <SimperCell row={r} />
                  </TableCell>
                  <TableCell>{statusBadge(r)}</TableCell>
                  <TableCell>
                    <div className="flex gap-1.5">
                      <IconButton
                        aria-label={t.empSee}
                        pending={nav.isPending(`${base}/${r.nik}`)}
                        onClick={() => nav.push(`${base}/${r.nik}`)}
                      >
                        <Eye />
                      </IconButton>
                      {canW ? (
                        <>
                          <IconButton
                            aria-label={t.empChange}
                            pending={nav.isPending(`${base}/${r.nik}/edit`)}
                            onClick={() => nav.push(`${base}/${r.nik}/edit`)}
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
            body={t.empEmptyB}
          >
            <Button variant="secondary" className="mx-auto" onClick={resetAll}>
              {t.empResetF}
            </Button>
          </StateBox>
        )}

        <PanelFoot>
          <FootSum>
            {t.attSumA} <b>{range}</b> {t.attSumB} <b>{total}</b> {t.empSumB}
          </FootSum>
          <Pagination
            page={page}
            pageCount={pageCount}
            onPage={(next) => update(withPage(state, next))}
            per={String(pageSize)}
            perOptions={PAGE_SIZES.map(String)}
            onPer={(next) =>
              update(withPageSize(state, Number(next) as PageSize))
            }
          />
        </PanelFoot>
      </Panel>

      <Dialog
        open={!!delTarget}
        onClose={() => setDelTarget(null)}
        labelledBy="del-t"
      >
        <DialogIcon variant="danger">
          <Trash2 />
        </DialogIcon>
        <DialogTitle id="del-t">{`${t.empDelT1} ${delTarget?.name}?`}</DialogTitle>
        <DialogBody>{t.empDelBody}</DialogBody>
        <DialogActions>
          <Button variant="ghost" onClick={() => setDelTarget(null)}>
            {t.btnCancel}
          </Button>
          <Button
            variant="destructive"
            disabled={del.isPending}
            onClick={() => delTarget && del.mutate(delTarget)}
          >
            {t.empDelDo}
          </Button>
        </DialogActions>
      </Dialog>
    </div>
  );
}
