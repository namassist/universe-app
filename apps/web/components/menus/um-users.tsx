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
  UserPlus,
} from "lucide-react";

import {
  ACCOUNT_PAGE_SIZES,
  draftRaw,
  filterValueText,
  parseFilter,
} from "@universe/contracts";

import type { AccessMode } from "@/lib/access";
import { accountFilterFields } from "@/lib/accounts-filters";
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
import {
  loadEmployeeSuggestions,
  usersKey,
  usersQueryOptions,
  type UserRow,
} from "@/lib/queries/users";
import { useNavigation } from "@/lib/use-navigation";
import { AsyncSuggest, type AsyncOption } from "@/components/ui/async-select";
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
  applySuggestion,
  suggestionOption,
  type SuggestedEmployee,
} from "./um-user-suggest";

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
  const roles = useQuery(roleOptionsQueryOptions);
  const rows = React.useMemo(() => users.data?.rows ?? [], [users.data]);
  const total = users.data?.total ?? 0;
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const range = total
    ? `${(page - 1) * pageSize + 1}–${Math.min(total, page * pageSize)}`
    : "0";

  const roleName = (id: string) =>
    roles.data?.find((r) => r.id === id)?.name ?? id;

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

  function resetAll() {
    lastQ.current = "";
    setQInput("");
    update(resetView(state));
  }

  /* Mutations invalidate their key rather than router.refresh(): the refetch
     is scoped to the affected query instead of re-rendering the whole route. */
  const invalidate = () =>
    queryClient.invalidateQueries({ queryKey: usersKey });

  const save = useMutation({
    mutationFn: async (input: {
      id: string | null;
      email: string | null;
      nik: string | null;
      name: string;
      /** The default role. */
      roleId: string;
      /** Every role the account holds, the default among them. */
      roleIds: string[];
      active: boolean;
    }) => {
      const { id, ...body } = input;
      const result = id
        ? await api.v1.users({ id }).patch(body)
        : await api.v1.users.post({
            email: body.email ?? undefined,
            nik: body.nik ?? undefined,
            name: body.name,
            roleId: body.roleId,
            roleIds: body.roleIds,
            active: body.active,
          });
      if (result.error) throw result.error;
      return result.data;
    },
    onSuccess: async (_data, input) => {
      await invalidate();
      const label = input.email ?? input.nik ?? input.name;
      if (input.id) pushToast("success", t.umToastUserEdit, label);
      else
        pushToast("success", t.umToastInvite, `${label} — ${t.umToastInviteD}`);
      setDlgOpen(false);
    },
    onError: (error) =>
      pushToast("error", t.umToastUserEdit, errorMessage(error, t.loginErr)),
  });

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

  /* dialog tambah/edit */
  const [dlgOpen, setDlgOpen] = React.useState(false);
  const [editing, setEditing] = React.useState<UserRow | null>(null);
  const [fEmail, setFEmail] = React.useState("");
  const [fNik, setFNik] = React.useState("");
  const [fName, setFName] = React.useState("");
  /* Every role the account holds, in the order ticked; `fRole` is the
     default among them. */
  const [fRoles, setFRoles] = React.useState<string[]>([]);
  const [fRole, setFRole] = React.useState("");
  const [fActive, setFActive] = React.useState(true);
  const [err, setErr] = React.useState<string | null>(null);
  const [offTarget, setOffTarget] = React.useState<UserRow | null>(null);
  const [resetTarget, setResetTarget] = React.useState<UserRow | null>(null);

  function openAdd() {
    setEditing(null);
    setFEmail("");
    setFNik("");
    setFName("");
    const first = roles.data?.[0]?.id;
    setFRoles(first ? [first] : []);
    setFRole(first ?? "");
    setFActive(true);
    setErr(null);
    setDlgOpen(true);
  }
  function openEdit(u: UserRow) {
    setEditing(u);
    setFEmail(u.email ?? "");
    setFNik(u.nik ?? "");
    setFName(u.name);
    setFRoles(u.roles.map((r) => r.id));
    setFRole(u.roleId);
    setFActive(u.active);
    setErr(null);
    setDlgOpen(true);
  }
  const suggest = async (q: string) =>
    (await loadEmployeeSuggestions(q)).map((e) =>
      suggestionOption(e, t.umSuggestHasAccount)
    );
  function pickSuggestion(opt: AsyncOption<SuggestedEmployee>) {
    if (!opt.row) return;
    const next = applySuggestion(
      { nik: fNik, name: fName, email: fEmail },
      opt.row
    );
    setFNik(next.nik);
    setFName(next.name);
    setFEmail(next.email);
    setErr(null);
  }

  /** Tick or untick a role; the default follows when it is the one removed. */
  function toggleRole(roleId: string, on: boolean) {
    setErr(null);
    const next = on
      ? [...fRoles.filter((id) => id !== roleId), roleId]
      : fRoles.filter((id) => id !== roleId);
    setFRoles(next);
    if (!next.includes(fRole)) setFRole(next[0] ?? "");
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const email = fEmail.trim();
    const nik = fNik.trim();
    if (!fName.trim()) return setErr(t.umErrRequired);
    if (!fRoles.length || !fRole) return setErr(t.umErrRoles);
    // An account is credentialed by email or NIK; the database enforces this
    // too, but saying so here beats a 422 round trip.
    if (!email && !nik) return setErr(t.umErrIdentifier);
    save.mutate({
      id: editing?.id ?? null,
      email: email || null,
      nik: nik || null,
      name: fName.trim(),
      roleId: fRole,
      roleIds: fRoles,
      active: fActive,
    });
  }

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
            <Button onClick={openAdd}>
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
                          onClick={() => openEdit(u)}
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

      {/* dialog tambah/edit user */}
      <Dialog
        open={dlgOpen}
        onClose={() => setDlgOpen(false)}
        className="w-[min(520px,100%)]"
        labelledBy="umu-t"
      >
        <DialogIcon variant="info">
          <UserPlus />
        </DialogIcon>
        <DialogTitle id="umu-t">
          {editing
            ? `${t.umUserEditT} — ${editing.email ?? editing.nik}`
            : t.umUserAdd}
        </DialogTitle>
        <DialogBody>{t.umUserDlgB}</DialogBody>
        {/* The card caps itself at the viewport, but a flex item does not
            shrink below its content unless told to: the form carries
            `min-h-0` and owns the scroll area, or a tall form (several roles
            ticked, the default picker shown) runs off a short screen with no
            way to reach the buttons. Error and actions stay outside it. */}
        <form
          onSubmit={submit}
          noValidate
          className="flex min-h-0 flex-1 flex-col"
        >
          {/* `pr-1` keeps the scrollbar off the inputs' focus rings. */}
          <div className="min-h-0 flex-1 overflow-y-auto pr-1">
            <Field className="mt-4" label={t.thNama} htmlFor="um-name" required>
              <Input
                id="um-name"
                value={fName}
                onChange={(e) => {
                  setFName(e.target.value);
                  setErr(null);
                }}
              />
            </Field>
            {/* Both offer the employee register as you type: a pick fills
                NIK, Nama and Email at once (um-user-suggest.ts). */}
            <Field
              className="mt-4"
              label={t.cmEmail}
              htmlFor="um-email"
              helper={t.umIdentHelp}
            >
              <AsyncSuggest
                id="um-email"
                type="email"
                placeholder={t.umEmailPh}
                value={fEmail}
                onChange={(v) => {
                  setFEmail(v);
                  setErr(null);
                }}
                load={suggest}
                onPick={pickSuggestion}
              />
            </Field>
            <Field
              className="mt-4"
              label={t.cmNik}
              htmlFor="um-nik"
              helper={t.umSuggestHelp}
            >
              <AsyncSuggest
                id="um-nik"
                className="font-mono"
                placeholder="503220421"
                value={fNik}
                onChange={(v) => {
                  setFNik(v);
                  setErr(null);
                }}
                load={suggest}
                onPick={pickSuggestion}
              />
            </Field>
            {/* Several roles, one session each: the person chooses at login
              which role to act as, so two roles never answer one request. */}
            <Field
              className="mt-4"
              label={t.umRoles}
              required
              helper={t.umRolesHelp}
            >
              <div
                role="group"
                aria-label={t.umRoles}
                className="flex max-h-44 flex-col gap-2 overflow-y-auto rounded-control border border-(--glass-1-border) bg-(--fill-subtle) p-3"
              >
                {(roles.data ?? []).map((r) => (
                  <ToggleRow key={r.id} htmlFor={`um-role-${r.id}`}>
                    <Checkbox
                      id={`um-role-${r.id}`}
                      checked={fRoles.includes(r.id)}
                      onChange={(e) => toggleRole(r.id, e.target.checked)}
                    />
                    <span>
                      {r.name}{" "}
                      <span className="font-mono text-[11px] text-(--text-tertiary)">
                        · {r.scope}
                      </span>
                    </span>
                  </ToggleRow>
                ))}
              </div>
            </Field>
            {fRoles.length > 1 ? (
              <Field
                className="mt-4"
                label={t.umDefaultRole}
                htmlFor="um-role-default"
                helper={t.umDefaultRoleHelp}
              >
                <Select
                  id="um-role-default"
                  value={fRole}
                  onChange={(e) => {
                    setFRole(e.target.value);
                    setErr(null);
                  }}
                >
                  {fRoles.map((id) => (
                    <option key={id} value={id}>
                      {roleName(id)}
                    </option>
                  ))}
                </Select>
              </Field>
            ) : null}
            <ToggleRow className="mt-4" htmlFor="um-active">
              <Checkbox
                id="um-active"
                checked={fActive}
                onChange={(e) => setFActive(e.target.checked)}
              />
              {t.stAktif}
            </ToggleRow>
            {!editing ? (
              <p className="mt-3 text-xs text-(--text-tertiary)">
                {t.umDefaultPwNote}
              </p>
            ) : null}
          </div>
          {err ? (
            <p className="mt-3 flex-none text-xs text-(--color-danger-text)">
              {err}
            </p>
          ) : null}
          <DialogActions>
            <Button
              type="button"
              variant="ghost"
              onClick={() => setDlgOpen(false)}
            >
              {t.btnCancel}
            </Button>
            <Button type="submit" disabled={save.isPending}>
              {editing ? t.udbSaveEdit : t.umUserSaveAdd}
            </Button>
          </DialogActions>
        </form>
      </Dialog>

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
