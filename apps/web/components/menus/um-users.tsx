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
  Ban,
  CheckCircle2,
  Download,
  KeyRound,
  Pencil,
  Plus,
  Search,
  Upload,
} from "lucide-react";

import {
  ACCOUNT_PAGE_SIZES,
  draftRaw,
  filterValueText,
  parseFilter,
} from "@universe/contracts";

import type { AccessMode } from "@/lib/access";
import { accountFilterFields } from "@/lib/accounts-filters";
import { addAccountHref, editAccountHref } from "@/lib/accounts-form-rules";
import {
  ACCOUNT_LIST_PATH,
  clampPage,
  isPastEnd,
  parseAccountState,
  resetView,
  serializeAccountState,
  toExportQuery,
  toFilters,
  withFilter,
  withoutFilter,
  withoutFilters,
  withPage,
  withPageSize,
  withSearch,
  type AccountListState,
  type AccountPageSize,
} from "@/lib/accounts-url-state";
import { api, errorMessage, fetchBlob } from "@/lib/api";
import { menuSections, pillParts, pillText } from "@/lib/filters";
import { useI18n } from "@/lib/i18n";
import { fmt } from "@/lib/i18n/fmt";
import { roleOptionsQueryOptions } from "@/lib/queries/roles";
import { usersKey, usersQueryOptions, type UserRow } from "@/lib/queries/users";
import { useNavigation } from "@/lib/use-navigation";
import { Badge } from "@/components/ui/badge";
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

/**
 * The account list.
 *
 * The server pages, searches (email, name and NIK) and filters it; the URL
 * holds the view, so Back, a refresh and a shared link return to it. It is
 * written with the native `history.replaceState`, which Next syncs into
 * `useSearchParams` without re-running the route's prefetch (ADR-0012).
 */
export function UmUsersMenu({ mode }: { mode: AccessMode }) {
  const { t } = useI18n();
  const { pushToast } = useToast();
  const queryClient = useQueryClient();
  const nav = useNavigation();
  const canW = mode === "manage";

  const searchParams = useSearchParams();
  const state = React.useMemo(
    () => parseAccountState(searchParams),
    [searchParams]
  );
  const { page, pageSize } = state;

  const update = React.useCallback((next: AccountListState) => {
    const qs = serializeAccountState(next);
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

  const users = useQuery({
    ...usersQueryOptions(toFilters(state)),
    placeholderData: keepPreviousData,
  });
  const rows = React.useMemo(() => users.data?.rows ?? [], [users.data]);
  const total = users.data?.total ?? 0;
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const range = total
    ? `${(page - 1) * pageSize + 1}–${Math.min(total, page * pageSize)}`
    : "0";

  // A page past the end (a stale link, or a change that moved the page's last
  // row away) lands on the new last page; until it does, the skeleton stands
  // in for the empty state.
  const pastEnd =
    !!users.data && !users.isPlaceholderData && isPastEnd(state, total);
  React.useEffect(() => {
    if (pastEnd) update(clampPage(state, total));
  }, [pastEnd, state, total, update]);

  // The next page is fetched ahead of the click that asks for it.
  React.useEffect(() => {
    if (users.isPlaceholderData || page >= pageCount) return;
    void queryClient.prefetchQuery(
      usersQueryOptions(toFilters(withPage(state, page + 1)))
    );
  }, [queryClient, state, page, pageCount, users.isPlaceholderData]);

  const roles = useQuery(roleOptionsQueryOptions);
  const roleChoices = React.useMemo(
    () => (roles.data ?? []).map((r) => ({ value: r.id, label: r.name })),
    [roles.data]
  );
  const filterFields = React.useMemo(
    () => accountFilterFields(t, { roles: roleChoices }),
    [t, roleChoices]
  );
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

  /** The list as it stands, for the page that hands the admin back to it. */
  const viewQs = serializeAccountState(state);
  const here = viewQs ? `${ACCOUNT_LIST_PATH}?${viewQs}` : ACCOUNT_LIST_PATH;
  const importHref = `${ACCOUNT_LIST_PATH}/import?returnTo=${encodeURIComponent(here)}`;
  const addHref = addAccountHref(here);

  function resetAll() {
    lastQ.current = "";
    setQInput("");
    update(resetView(state));
  }

  /* Mutations invalidate their key rather than router.refresh(): the refetch
     is scoped to the affected query instead of re-rendering the whole route. */
  const invalidate = () =>
    queryClient.invalidateQueries({ queryKey: usersKey });

  const setActiveM = useMutation({
    mutationFn: async (input: { user: UserRow; active: boolean }) => {
      const { error } = await api.v1
        .users({ id: input.user.id })
        .patch({ active: input.active });
      if (error) throw error;
    },
    onSuccess: async (_d, input) => {
      await invalidate();
      const label = input.user.email ?? input.user.nik ?? input.user.name;
      if (input.active)
        pushToast("success", t.umToastOn, `${label} — ${t.umToastOnD}`);
      else pushToast("info", t.umToastOff, `${label} — ${t.umToastOffD}`);
    },
    onError: (error) =>
      pushToast("error", t.umOff, errorMessage(error, t.loginErr)),
  });

  const resetPw = useMutation({
    mutationFn: async (user: UserRow) => {
      const { error } = await api.v1
        .users({ id: user.id })
        ["reset-password"].post();
      if (error) throw error;
    },
    onSuccess: async (_d, user) => {
      await invalidate();
      pushToast(
        "success",
        t.umResetDoneT,
        `${user.email ?? user.nik ?? user.name} — ${t.umResetDoneD}`
      );
      setResetTarget(null);
    },
    onError: (error) =>
      pushToast("error", t.umResetT, errorMessage(error, t.loginErr)),
  });

  const [offTarget, setOffTarget] = React.useState<UserRow | null>(null);
  const [resetTarget, setResetTarget] = React.useState<UserRow | null>(null);

  async function exportSheet() {
    try {
      // fetchBlob, not Eden: Treaty decodes an unrecognised body as text and
      // mangles the workbook past recovery (lib/api.ts). What is on screen:
      // the search and the filters, never the page.
      const qs = toExportQuery(state);
      const blob = await fetchBlob(
        qs ? `/v1/users/export?${qs}` : "/v1/users/export"
      );
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "akun.xlsx";
      a.click();
      URL.revokeObjectURL(url);
      pushToast("success", t.toastExportT, "akun.xlsx");
    } catch (error) {
      pushToast(
        "error",
        t.toastExportT,
        error instanceof Error ? error.message : t.loginErr
      );
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <PageTitle title={t.umUsersT} sub={t.umSub}>
        {canW ? (
          <div className="flex flex-wrap gap-2">
            {/* A page of its own: the import is a multi-step flow with two
                tables, and it should not push this list off the screen. */}
            <Button
              variant="secondary"
              pending={nav.isPending(importHref)}
              onClick={() => nav.push(importHref)}
            >
              <Upload />
              {t.cmImport}
            </Button>
            <Button
              pending={nav.isPending(addHref)}
              onClick={() => nav.push(addHref)}
            >
              <Plus />
              {t.umUserAdd}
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
              placeholder={t.umSearchPh}
              aria-label={t.umSearchPh}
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

        {users.isPending || pastEnd ? (
          <TableSkeleton rows={6} />
        ) : rows.length ? (
          <Table>
            <TableHeader>
              <tr>
                <TableHead>{t.cmEmail}</TableHead>
                <TableHead className="max-xl:hidden">{t.thNama}</TableHead>
                <TableHead className="max-xl:hidden">{t.cmNik}</TableHead>
                <TableHead>{t.cmRole}</TableHead>
                <TableHead>{t.thStatus}</TableHead>
                <TableHead className="w-[150px]">{t.thAct}</TableHead>
              </tr>
            </TableHeader>
            <TableBody>
              {rows.map((u) => (
                <TableRow
                  key={u.id}
                  className={u.active ? undefined : "opacity-60"}
                >
                  <TableCell>
                    <b className="font-semibold">
                      {u.email ?? (
                        <span className="text-(--text-tertiary)">—</span>
                      )}
                    </b>
                  </TableCell>
                  <TableCell className="max-xl:hidden">
                    <span className="font-semibold">{u.name}</span>
                    {u.mustChangePassword ? (
                      <Badge variant="warning" className="ml-2">
                        {t.umMustChange}
                      </Badge>
                    ) : null}
                  </TableCell>
                  <TableCell className="font-mono text-(--text-secondary) tabular-nums max-xl:hidden">
                    {u.nik ?? <span className="text-(--text-tertiary)">—</span>}
                  </TableCell>
                  <TableCell>
                    {/* Default first and highlighted; the rest are extras. */}
                    <div className="flex flex-wrap gap-1.5">
                      {u.roles.map((r) => (
                        <Badge
                          key={r.id}
                          variant={r.id === u.roleId ? "info" : "neutral"}
                        >
                          {r.name}
                        </Badge>
                      ))}
                    </div>
                  </TableCell>
                  <TableCell>
                    <Badge variant={u.active ? "success" : "danger"} dot>
                      {u.active ? t.stAktif : t.stNonaktif}
                    </Badge>
                  </TableCell>
                  <TableCell>
                    {canW ? (
                      <div className="flex gap-2">
                        <IconButton
                          aria-label={t.udbEditT}
                          pending={nav.isPending(editAccountHref(u.id, here))}
                          onClick={() => nav.push(editAccountHref(u.id, here))}
                        >
                          <Pencil />
                        </IconButton>
                        <IconButton
                          aria-label={t.umResetT}
                          onClick={() => setResetTarget(u)}
                        >
                          <KeyRound />
                        </IconButton>
                        {u.active ? (
                          <IconButton
                            danger
                            aria-label={t.umOff}
                            onClick={() => setOffTarget(u)}
                          >
                            <Ban />
                          </IconButton>
                        ) : (
                          <IconButton
                            aria-label={t.umOn}
                            onClick={() =>
                              setActiveM.mutate({ user: u, active: true })
                            }
                          >
                            <CheckCircle2 />
                          </IconButton>
                        )}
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
            <Button variant="secondary" className="mx-auto" onClick={resetAll}>
              {t.udbResetFilters}
            </Button>
          </StateBox>
        )}

        <PanelFoot>
          <FootSum>
            {t.attSumA} <b>{range}</b> {t.attSumB} <b>{total}</b> {t.umUserUnit}
          </FootSum>
          <Pagination
            page={page}
            pageCount={pageCount}
            onPage={(next) => update(withPage(state, next))}
            per={String(pageSize)}
            perOptions={ACCOUNT_PAGE_SIZES.map(String)}
            onPer={(next) =>
              update(withPageSize(state, Number(next) as AccountPageSize))
            }
          />
        </PanelFoot>
      </Panel>

      {/* dialog nonaktifkan user */}
      <Dialog
        open={offTarget !== null}
        onClose={() => setOffTarget(null)}
        labelledBy="umoff-t"
      >
        <DialogIcon variant="warning">
          <Ban />
        </DialogIcon>
        <DialogTitle id="umoff-t">{`${t.umOff} ${offTarget?.email ?? offTarget?.nik ?? ""}?`}</DialogTitle>
        <DialogBody>{t.umOffB}</DialogBody>
        <DialogActions>
          <Button variant="ghost" onClick={() => setOffTarget(null)}>
            {t.btnCancel}
          </Button>
          <Button
            variant="destructive"
            onClick={() => {
              if (offTarget)
                setActiveM.mutate({ user: offTarget, active: false });
              setOffTarget(null);
            }}
          >
            {t.umOff}
          </Button>
        </DialogActions>
      </Dialog>

      {/* dialog reset password */}
      <Dialog
        open={resetTarget !== null}
        onClose={() => setResetTarget(null)}
        labelledBy="umrst-t"
      >
        <DialogIcon variant="warning">
          <KeyRound />
        </DialogIcon>
        <DialogTitle id="umrst-t">{`${t.umResetT} — ${resetTarget?.email ?? resetTarget?.nik ?? ""}`}</DialogTitle>
        <DialogBody>{t.umResetB}</DialogBody>
        <DialogActions>
          <Button variant="ghost" onClick={() => setResetTarget(null)}>
            {t.btnCancel}
          </Button>
          <Button
            variant="destructive"
            disabled={resetPw.isPending}
            onClick={() => resetTarget && resetPw.mutate(resetTarget)}
          >
            {t.umResetDo}
          </Button>
        </DialogActions>
      </Dialog>
    </div>
  );
}
