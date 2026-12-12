"use client";

import * as React from "react";
import { useSearchParams } from "next/navigation";
import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { Download, Lock, Pencil, Plus, Search, Trash2 } from "lucide-react";

import {
  draftRaw,
  filterValueText,
  parseFilter,
  ROLE_PAGE_SIZES,
} from "@universe/contracts";

import type { AccessMode } from "@/lib/access";
import { api, errorMessage, fetchBlob } from "@/lib/api";
import { menuSections, pillParts, pillText } from "@/lib/filters";
import { fmt, useI18n } from "@/lib/i18n";
import {
  roleMatrixQueryOptions,
  rolesKey,
  rolesQueryOptions,
  type RoleRow,
} from "@/lib/queries/roles";
import { roleFilterFields, scopeLabel } from "@/lib/roles-filters";
import {
  clampPage,
  isPastEnd,
  parseRoleState,
  resetView,
  serializeRoleState,
  toExportQuery,
  toFilters,
  withFilter,
  withoutFilter,
  withoutFilters,
  withPage,
  withPageSize,
  withSearch,
  type RoleListState,
  type RolePageSize,
} from "@/lib/roles-url-state";
import {
  emptyPerms,
  pageSections,
  permsFromApi,
  permsToApi,
  type MenuSlug,
  type UmPerm,
  type UmScope,
} from "@/lib/um-data";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button, IconButton } from "@/components/ui/button";
import {
  Dialog,
  DialogActions,
  DialogBody,
  DialogIcon,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FormGrid } from "@/components/ui/field";
import { FilterBar, type FilterItem } from "@/components/ui/filter-bar";
import { Input } from "@/components/ui/input";
import { Pagination } from "@/components/ui/pagination";
import {
  FootSum,
  PageTitle,
  Panel,
  PanelFoot,
  Toolbar,
  ToolbarTitle,
} from "@/components/ui/panel";
import { SearchInput } from "@/components/ui/search-input";
import { Segmented, SegmentedButton } from "@/components/ui/segmented";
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

/**
 * The role list and the RBAC matrix under it.
 *
 * The server pages, searches (name and description) and filters the list; the
 * URL holds the view, so Back, a refresh and a shared link return to it. It is
 * written with the native `history.replaceState`, which Next syncs into
 * `useSearchParams` without re-running the route's prefetch. The matrix reads
 * its own list of every role, so it never follows the list's view.
 */
export function UmRolesMenu({ mode }: { mode: AccessMode }) {
  const { t } = useI18n();
  const { pushToast } = useToast();
  const queryClient = useQueryClient();
  const canW = mode === "manage";

  const searchParams = useSearchParams();
  const state = React.useMemo(
    () => parseRoleState(searchParams),
    [searchParams]
  );
  const { page, pageSize } = state;

  const update = React.useCallback((next: RoleListState) => {
    const qs = serializeRoleState(next);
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

  const rolesQ = useQuery({
    ...rolesQueryOptions(toFilters(state)),
    placeholderData: keepPreviousData,
  });
  const rows = React.useMemo(() => rolesQ.data?.rows ?? [], [rolesQ.data]);
  const total = rolesQ.data?.total ?? 0;
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const range = total
    ? `${(page - 1) * pageSize + 1}–${Math.min(total, page * pageSize)}`
    : "0";

  // A page past the end (a stale link, or a delete that emptied the last page)
  // lands on the new last page; until it does, the skeleton stands in for the
  // empty state.
  const pastEnd =
    !!rolesQ.data && !rolesQ.isPlaceholderData && isPastEnd(state, total);
  React.useEffect(() => {
    if (pastEnd) update(clampPage(state, total));
  }, [pastEnd, state, total, update]);

  // The next page is fetched ahead of the click that asks for it.
  React.useEffect(() => {
    if (rolesQ.isPlaceholderData || page >= pageCount) return;
    void queryClient.prefetchQuery(
      rolesQueryOptions(toFilters(withPage(state, page + 1)))
    );
  }, [queryClient, state, page, pageCount, rolesQ.isPlaceholderData]);

  // The matrix below the list reads its own list of every role, so it never
  // follows what the list is showing.
  const matrixQ = useQuery(roleMatrixQueryOptions());
  const matrixRoles = React.useMemo(() => matrixQ.data ?? [], [matrixQ.data]);

  const filterFields = React.useMemo(() => roleFilterFields(t), [t]);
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

  const [dlgOpen, setDlgOpen] = React.useState(false);
  const [editing, setEditing] = React.useState<RoleRow | null>(null);
  const [fName, setFName] = React.useState("");
  const [fDesc, setFDesc] = React.useState("");
  const [fScope, setFScope] = React.useState<UmScope>("self");
  const [fPerms, setFPerms] =
    React.useState<Record<MenuSlug, UmPerm>>(emptyPerms);
  const [nameErr, setNameErr] = React.useState(false);
  const [delTarget, setDelTarget] = React.useState<RoleRow | null>(null);
  const [delError, setDelError] = React.useState<string | null>(null);

  const invalidate = () =>
    queryClient.invalidateQueries({ queryKey: rolesKey });

  const save = useMutation({
    mutationFn: async (input: {
      id: string | null;
      name: string;
      description: string;
      scope: UmScope;
      permissions: Partial<Record<MenuSlug, "view" | "manage">>;
    }) => {
      const { id, ...body } = input;
      const result = id
        ? await api.v1.roles({ id }).patch(body)
        : await api.v1.roles.post(body);
      if (result.error) throw result.error;
      return result.data;
    },
    onSuccess: async (_d, input) => {
      await invalidate();
      pushToast(
        "success",
        input.id ? t.umToastRoleEdit : t.umToastRoleAdd,
        input.name
      );
      setDlgOpen(false);
    },
    onError: (error) =>
      pushToast("error", t.umRolesT, errorMessage(error, t.loginErr)),
  });

  const del = useMutation({
    mutationFn: async (role: RoleRow) => {
      const { error } = await api.v1.roles({ id: role.id }).delete();
      if (error) throw error;
    },
    onSuccess: async (_d, role) => {
      await invalidate();
      pushToast("success", t.umToastRoleDel, role.name);
      setDelTarget(null);
    },
    // The API is the authority on whether a role may go: it refuses a locked
    // role, and one still held by an account. The dialog relays that answer
    // rather than second-guessing it from a stale count.
    onError: (error) => setDelError(errorMessage(error, t.loginErr)),
  });

  const locked = !!editing?.locked;
  const sections = pageSections(t);

  const permStr = (r: RoleRow) => {
    const vals = Object.values(r.permissions);
    const m = vals.filter((p) => p === "manage").length;
    const v = vals.filter((p) => p === "view").length;
    return `${m} ${t.umPManage.toLowerCase()} · ${v} ${t.umPView.toLowerCase()}`;
  };

  function openAdd() {
    setEditing(null);
    setFName("");
    setFDesc("");
    setFScope("self");
    setFPerms(emptyPerms());
    setNameErr(false);
    setDlgOpen(true);
  }
  function openEdit(r: RoleRow) {
    setEditing(r);
    setFName(r.name);
    setFDesc(r.description);
    setFScope(r.scope);
    setFPerms(permsFromApi(r.permissions));
    setNameErr(false);
    setDlgOpen(true);
  }
  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!fName.trim()) {
      setNameErr(true);
      return;
    }
    save.mutate({
      id: editing?.id ?? null,
      name: fName.trim(),
      description: fDesc.trim(),
      scope: fScope,
      permissions: permsToApi(fPerms),
    });
  }

  async function exportSheet() {
    try {
      // fetchBlob, not Eden: Treaty decodes an unrecognised body as text and
      // mangles the workbook past recovery (lib/api.ts). What is on screen:
      // the search and the filters, never the page.
      const qs = toExportQuery(state);
      const blob = await fetchBlob(
        qs ? `/v1/roles/export?${qs}` : "/v1/roles/export"
      );
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "roles.xlsx";
      a.click();
      URL.revokeObjectURL(url);
      pushToast("success", t.toastExportT, "roles.xlsx");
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

  return (
    <div className="flex flex-col gap-6">
      <PageTitle title={t.umRolesT} sub={t.umRoleSub}>
        {canW ? (
          <Button onClick={openAdd}>
            <Plus />
            {t.umRoleAdd}
          </Button>
        ) : null}
      </PageTitle>

      <div className="flex flex-col gap-6">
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
                placeholder={t.umRoleSearchPh}
                aria-label={t.umRoleSearchPh}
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
                {t.cmExport}
              </Button>
            }
          />

          {rolesQ.isPending || pastEnd ? (
            <TableSkeleton rows={6} />
          ) : rows.length ? (
            <Table>
              <TableHeader>
                <tr>
                  <TableHead>{t.cmRole}</TableHead>
                  <TableHead className="max-xl:hidden">{t.umDesc}</TableHead>
                  <TableHead>{t.umScopeT}</TableHead>
                  <TableHead>{t.umPermission}</TableHead>
                  <TableHead>{t.cmUser}</TableHead>
                  <TableHead className="w-[110px]">{t.thAct}</TableHead>
                </tr>
              </TableHeader>
              <TableBody>
                {rows.map((r) => (
                  <TableRow key={r.id}>
                    <TableCell>
                      <span className="inline-flex items-center gap-2">
                        <Badge variant="info">{r.name}</Badge>
                        {r.locked ? (
                          <Lock className="size-3.5 text-(--text-tertiary)" />
                        ) : null}
                      </span>
                    </TableCell>
                    <TableCell className="text-(--text-secondary) max-xl:hidden">
                      {r.description}
                    </TableCell>
                    <TableCell>
                      <Badge variant="neutral">{scopeLabel(t, r.scope)}</Badge>
                    </TableCell>
                    <TableCell className="font-mono">{permStr(r)}</TableCell>
                    <TableCell className="font-mono">{r.userCount}</TableCell>
                    <TableCell>
                      {canW ? (
                        <div className="flex gap-2">
                          <IconButton
                            aria-label={t.udbEditT}
                            onClick={() => openEdit(r)}
                          >
                            <Pencil />
                          </IconButton>
                          {/* A locked role has no delete affordance — the API
                              refuses it regardless, this just says so up front. */}
                          {!r.locked ? (
                            <IconButton
                              danger
                              aria-label={t.empDel}
                              onClick={() => {
                                setDelError(null);
                                setDelTarget(r);
                              }}
                            >
                              <Trash2 />
                            </IconButton>
                          ) : null}
                        </div>
                      ) : null}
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
              <Button
                variant="secondary"
                className="mx-auto"
                onClick={resetAll}
              >
                {t.udbResetFilters}
              </Button>
            </StateBox>
          )}

          <PanelFoot>
            <FootSum>
              {t.attSumA} <b>{range}</b> {t.attSumB} <b>{total}</b>{" "}
              {t.umRoleUnit}
            </FootSum>
            <Pagination
              page={page}
              pageCount={pageCount}
              onPage={(next) => update(withPage(state, next))}
              per={String(pageSize)}
              perOptions={ROLE_PAGE_SIZES.map(String)}
              onPer={(next) =>
                update(withPageSize(state, Number(next) as RolePageSize))
              }
            />
          </PanelFoot>
        </Panel>

        {/* matriks RBAC: baris = halaman (ber-seksi), kolom = semua role */}
        <Panel>
          <Toolbar>
            <ToolbarTitle>{t.umRbacT}</ToolbarTitle>
          </Toolbar>
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <tr>
                  <TableHead>{t.umRbacPageCol}</TableHead>
                  {matrixRoles.map((r) => (
                    <TableHead key={r.id} className="text-center">
                      {r.name}
                    </TableHead>
                  ))}
                </tr>
              </TableHeader>
              <TableBody>
                <TableRow>
                  <TableCell className="font-semibold">{t.umScopeT}</TableCell>
                  {matrixRoles.map((r) => (
                    <TableCell key={r.id} className="text-center">
                      <Badge variant="info">{scopeLabel(t, r.scope)}</Badge>
                    </TableCell>
                  ))}
                </TableRow>
                {sections.map((s) => (
                  <React.Fragment key={s.key}>
                    {s.pages.length > 1 ? (
                      <tr>
                        <td
                          colSpan={matrixRoles.length + 1}
                          className="px-4 pt-4 pb-1.5 text-xs font-semibold tracking-wide text-(--text-tertiary) uppercase"
                        >
                          {s.label}
                        </td>
                      </tr>
                    ) : null}
                    {s.pages.map(([m, label]) => (
                      <TableRow key={m}>
                        <TableCell
                          className={cn(
                            "text-(--text-secondary)",
                            s.pages.length > 1 && "pl-8"
                          )}
                        >
                          {label}
                        </TableCell>
                        {matrixRoles.map((r) => {
                          const perm = r.permissions[m];
                          return (
                            <TableCell key={r.id} className="text-center">
                              {!perm ? (
                                <span className="text-(--text-disabled)">
                                  —
                                </span>
                              ) : (
                                <Badge
                                  variant={
                                    perm === "manage" ? "info" : "neutral"
                                  }
                                >
                                  {perm === "manage" ? t.umPManage : t.umPView}
                                </Badge>
                              )}
                            </TableCell>
                          );
                        })}
                      </TableRow>
                    ))}
                  </React.Fragment>
                ))}
              </TableBody>
            </Table>
          </div>
          <p className="mt-4 text-xs leading-normal text-(--text-secondary)">
            {t.umRbacNote}
          </p>
        </Panel>
      </div>

      {/* dialog tambah/edit role + matriks perms */}
      <Dialog
        open={dlgOpen}
        onClose={() => setDlgOpen(false)}
        className="w-[min(620px,100%)]"
        labelledBy="umr-t"
      >
        <DialogIcon variant="info">
          <Lock />
        </DialogIcon>
        <DialogTitle id="umr-t">
          {editing ? `${t.umRoleEditT} — ${editing.name}` : t.umRoleAdd}
        </DialogTitle>
        <DialogBody>{t.umRoleDlgB}</DialogBody>
        <form onSubmit={submit} noValidate>
          <FormGrid className="mt-4">
            <Field
              label={t.umRoleName}
              htmlFor="um-rname"
              required
              error={nameErr}
              errorMessage={t.mdErrName}
            >
              <Input
                id="um-rname"
                placeholder={t.umRoleNamePh}
                disabled={locked}
                value={fName}
                onChange={(e) => {
                  setFName(e.target.value);
                  if (e.target.value.trim()) setNameErr(false);
                }}
              />
            </Field>
            <Field label={t.umDesc} htmlFor="um-rdesc">
              <Input
                id="um-rdesc"
                disabled={locked}
                value={fDesc}
                onChange={(e) => setFDesc(e.target.value)}
              />
            </Field>
          </FormGrid>
          <div className="mt-5">
            <div className="mb-3 flex items-center gap-3">
              <label className="flex-1 text-sm font-medium">{t.umScopeT}</label>
              <Segmented role="group" aria-label={t.umScopeT}>
                {(["all", "dept", "self"] as UmScope[]).map((s) => (
                  <SegmentedButton
                    key={s}
                    type="button"
                    active={fScope === s}
                    disabled={locked}
                    className="px-2.5 py-1 text-xs disabled:cursor-not-allowed"
                    onClick={() => setFScope(s)}
                  >
                    {scopeLabel(t, s)}
                  </SegmentedButton>
                ))}
              </Segmented>
            </div>
            <p className="mb-3 text-xs text-(--text-tertiary)">
              {t.umRoleScopeNote}
            </p>
            <div className="mb-3 flex items-center justify-between">
              <label className="text-sm font-medium">{t.umMatrixT}</label>
              <span className="text-xs text-(--text-tertiary)">
                {t.umMatrixHint}
              </span>
            </div>
            <div className="flex max-h-80 flex-col gap-1 overflow-y-auto">
              {sections.map((s) => (
                <React.Fragment key={s.key}>
                  {s.pages.length > 1 ? (
                    <div className="mt-2 px-2.5 text-xs font-semibold tracking-wide text-(--text-tertiary) uppercase first:mt-0">
                      {s.label}
                    </div>
                  ) : null}
                  {s.pages.map(([m, label]) => (
                    <div
                      key={m}
                      className={cn(
                        "flex items-center gap-3 rounded-lg bg-(--fill-subtle) px-2.5 py-1.5",
                        s.pages.length > 1 && "ml-2.5"
                      )}
                    >
                      <span className="flex-1 text-sm font-medium">
                        {label}
                      </span>
                      <Segmented role="group" aria-label={label}>
                        {(
                          [
                            ["none", t.umPNone],
                            ["view", t.umPView],
                            ["manage", t.umPManage],
                          ] as [UmPerm, string][]
                        ).map(([p, plabel]) => (
                          <SegmentedButton
                            key={p}
                            type="button"
                            active={fPerms[m] === p}
                            disabled={locked}
                            className="px-2.5 py-1 text-xs disabled:cursor-not-allowed"
                            onClick={() =>
                              setFPerms((prev) => ({ ...prev, [m]: p }))
                            }
                          >
                            {plabel}
                          </SegmentedButton>
                        ))}
                      </Segmented>
                    </div>
                  ))}
                </React.Fragment>
              ))}
            </div>
            {locked ? (
              <p className="mt-3 text-xs text-(--text-tertiary)">
                {t.umLockedNote}
              </p>
            ) : null}
          </div>
          <DialogActions>
            <Button
              type="button"
              variant="ghost"
              onClick={() => setDlgOpen(false)}
            >
              {t.btnCancel}
            </Button>
            {!locked ? (
              <Button type="submit" disabled={save.isPending}>
                {editing ? t.udbSaveEdit : t.umRoleSaveAdd}
              </Button>
            ) : null}
          </DialogActions>
        </form>
      </Dialog>

      {/* dialog hapus role */}
      <Dialog
        open={delTarget !== null}
        onClose={() => setDelTarget(null)}
        labelledBy="umrd-t"
      >
        <DialogIcon variant="danger">
          <Trash2 />
        </DialogIcon>
        <DialogTitle id="umrd-t">{`${t.umRoleDelT} "${delTarget?.name ?? ""}"?`}</DialogTitle>
        <DialogBody>
          {delError ??
            (delTarget && delTarget.userCount > 0
              ? fmt(t.umRoleDelBlockedN, {
                  lead: t.umRoleDelBlocked,
                  n: delTarget.userCount,
                })
              : t.umRoleDelB)}
        </DialogBody>
        <DialogActions>
          <Button variant="ghost" onClick={() => setDelTarget(null)}>
            {t.btnCancel}
          </Button>
          {delTarget && delTarget.userCount === 0 && !delError ? (
            <Button
              variant="destructive"
              disabled={del.isPending}
              onClick={() => delTarget && del.mutate(delTarget)}
            >
              {t.empDelDo}
            </Button>
          ) : null}
        </DialogActions>
      </Dialog>
    </div>
  );
}
