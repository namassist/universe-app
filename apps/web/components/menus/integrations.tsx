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
  CalendarClock,
  KeyRound,
  Plus,
  RefreshCw,
  Search,
} from "lucide-react";

import {
  draftRaw,
  filterValueText,
  INTEGRATION_PAGE_SIZES,
  INTEGRATION_SCOPE_ENDPOINTS,
  parseFilter,
  type IntegrationScope,
} from "@universe/contracts";

import type { AccessMode } from "@/lib/access";
import { api, errorMessage } from "@/lib/api";
import { menuSections, pillParts, pillText } from "@/lib/filters";
import { fmt, menuLabel, useI18n } from "@/lib/i18n";
import { integrationFilterFields } from "@/lib/integrations-filters";
import { addIntegrationHref } from "@/lib/integrations-form-rules";
import {
  INTEGRATIONS_PATH,
  integrationsQuery,
  integrationsListState as list,
  type IntegrationsPageSize,
  type IntegrationsState,
} from "@/lib/integrations-url-state";
import {
  integrationClientsKey,
  integrationClientsQueryOptions,
  type IntegrationClientRow,
} from "@/lib/queries/integration-clients";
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

import { TokenBox } from "./integration-token";
import {
  defaultValidity,
  siteToday,
  validityBody,
  validityProblem,
  validityState,
  type ValidityInput,
} from "./integration-validity";
import { ValidityFields } from "./integration-validity-fields";

/** Long enough not to fire on every keystroke, short enough to feel live. */
const SEARCH_DEBOUNCE_MS = 250;

const stamp = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleString("id-ID", {
        day: "2-digit",
        month: "short",
        hour: "2-digit",
        minute: "2-digit",
      })
    : "—";

const day = (iso: string) =>
  new Date(iso).toLocaleDateString("id-ID", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });

/**
 * Integrasi API — tokens for other services on the site network.
 *
 * A service is not a person: it holds no role and logs in to nothing, so it
 * is registered here and given a token with the reads it may make. The token
 * is shown once — on the add page after creating it, in a dialog after Ganti
 * token — and only its hash is kept, so losing it means issuing another.
 */
export function IntegrationsMenu({ mode }: { mode: AccessMode }) {
  const { t } = useI18n();
  const { pushToast } = useToast();
  const queryClient = useQueryClient();
  const nav = useNavigation();
  const canW = mode === "manage";

  // The URL is the one source of truth for what the screen shows. It is read
  // through the same parser the route's prefetch uses, so both build the same
  // query key (ADR-0012).
  const searchParams = useSearchParams();
  const state = React.useMemo(() => list.parse(searchParams), [searchParams]);
  const { page, pageSize } = state;

  /* Written with the native `history.replaceState`, which Next syncs into
     `useSearchParams` without a server round trip; `router.replace` would
     re-run the route's prefetch on every change. `replace`, not `push`: Back
     leaves the screen, and coming back lands on the URL that holds the view. */
  const update = React.useCallback((next: IntegrationsState) => {
    const qs = list.serialize(next);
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
      update(list.withSearch(state, next));
    }, SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [qInput, state, update]);

  // The previous page stays on screen while the next loads.
  const listQ = useQuery({
    ...integrationClientsQueryOptions(integrationsQuery(state)),
    placeholderData: keepPreviousData,
  });
  const rows = React.useMemo(() => listQ.data?.rows ?? [], [listQ.data]);
  const total = listQ.data?.total ?? 0;
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const range = total
    ? `${(page - 1) * pageSize + 1}–${Math.min(total, page * pageSize)}`
    : "0";

  // A page past the end (a stale link, or a change that emptied the last page)
  // lands on the new last page; until it does, the skeleton stands in for the
  // empty state.
  const pastEnd =
    !!listQ.data && !listQ.isPlaceholderData && list.isPastEnd(state, total);
  React.useEffect(() => {
    if (pastEnd) update(list.clampPage(state, total));
  }, [pastEnd, state, total, update]);

  // The next page is fetched ahead of the click that asks for it.
  React.useEffect(() => {
    if (listQ.isPlaceholderData || page >= pageCount) return;
    void queryClient.prefetchQuery(
      integrationClientsQueryOptions(
        integrationsQuery(list.withPage(state, page + 1))
      )
    );
  }, [queryClient, state, page, pageCount, listQ.isPlaceholderData]);

  const filterFields = React.useMemo(() => integrationFilterFields(t), [t]);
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
  /** The list as it stands, for the page that hands the admin back to it. */
  const viewQs = list.serialize(state);
  const here = viewQs ? `${INTEGRATIONS_PATH}?${viewQs}` : INTEGRATIONS_PATH;
  const addHref = addIntegrationHref(here);
  const narrowed = state.q !== "" || filterItems.length > 0;

  function resetAll() {
    lastQ.current = "";
    setQInput("");
    update(list.resetView(state));
  }

  /** Ubah masa berlaku keeps the token; Ganti token issues a new one. */
  const [renew, setRenew] = React.useState<{
    action: "dates" | "rotate";
    row: IntegrationClientRow;
    validity: ValidityInput;
  } | null>(null);
  /** The token Ganti token issued, shown once in a dialog. */
  const [issued, setIssued] = React.useState<{
    name: string;
    token: string;
  } | null>(null);
  const [revokeTarget, setRevokeTarget] =
    React.useState<IntegrationClientRow | null>(null);

  const invalidate = () =>
    queryClient.invalidateQueries({ queryKey: integrationClientsKey });

  const redate = useMutation({
    mutationFn: async (input: {
      row: IntegrationClientRow;
      validity: ValidityInput;
    }) => {
      const { data, error } = await api.v1["integration-clients"]({
        id: input.row.id,
      }).validity.post(validityBody(input.validity));
      if (error) throw error;
      return data;
    },
    onSuccess: async (row) => {
      await invalidate();
      pushToast(
        "success",
        t.igDatesSaved,
        row.validUntil
          ? fmt(t.igValidRange, {
              name: row.name,
              from: day(row.validFrom),
              until: day(row.validUntil),
            })
          : fmt(t.igValidOpen, { name: row.name, from: day(row.validFrom) })
      );
      setRenew(null);
    },
    onError: (error) =>
      pushToast("error", t.igDatesFail, errorMessage(error, t.loginErr)),
  });

  const rotate = useMutation({
    mutationFn: async (input: {
      row: IntegrationClientRow;
      validity: ValidityInput;
    }) => {
      const { data, error } = await api.v1["integration-clients"]({
        id: input.row.id,
      }).rotate.post(validityBody(input.validity));
      if (error) throw error;
      return data;
    },
    onSuccess: async (row) => {
      await invalidate();
      setRenew(null);
      setIssued({ name: row.name, token: row.token });
    },
    onError: (error) =>
      pushToast("error", t.igRotateFail, errorMessage(error, t.loginErr)),
  });

  const revoke = useMutation({
    mutationFn: async (row: IntegrationClientRow) => {
      const { data, error } = await api.v1["integration-clients"]({
        id: row.id,
      }).revoke.post();
      if (error) throw error;
      return data;
    },
    onSuccess: async (row) => {
      await invalidate();
      pushToast("success", t.igRevoked, fmt(t.igRevokedB, { name: row.name }));
      setRevokeTarget(null);
    },
    onError: (error) =>
      pushToast("error", t.igRevokeFail, errorMessage(error, t.loginErr)),
  });

  /** Drops the token everywhere it is held — the mutation cache included. */
  function closeIssued() {
    setIssued(null);
    rotate.reset();
  }

  const renewPending = redate.isPending || rotate.isPending;
  const today = siteToday();
  const renewProblemKey = renew ? validityProblem(renew.validity, today) : null;
  const renewProblem = renewProblemKey ? t[renewProblemKey] : null;

  /** The dialog opens on the client's own dates for a change of dates, and on
   *  today-to-a-year for a new token — a new token is a new start. */
  function openRenew(action: "dates" | "rotate", row: IntegrationClientRow) {
    setRenew({
      action,
      row,
      validity:
        action === "dates"
          ? {
              validFrom: row.validFrom,
              validUntil: row.validUntil ?? "",
              noEnd: row.validUntil === null,
            }
          : defaultValidity(today),
    });
  }

  function submitRenew() {
    if (!renew || renewProblem) return;
    const input = { row: renew.row, validity: renew.validity };
    if (renew.action === "dates") redate.mutate(input);
    else rotate.mutate(input);
  }

  function closeRenew() {
    if (!renewPending) setRenew(null);
  }

  return (
    <div className="flex flex-col gap-6">
      <PageTitle title={menuLabel(t, "integrations")} sub={t.igSub}>
        {canW ? (
          <Button
            pending={nav.isPending(addHref)}
            onClick={() => nav.push(addHref)}
          >
            <Plus />
            {t.igAdd}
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
              placeholder={t.igSearchPh}
              aria-label={t.igSearchPh}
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
                <TableHead>{t.thNama}</TableHead>
                <TableHead>{t.cmToken}</TableHead>
                <TableHead>{t.igAccess}</TableHead>
                <TableHead>{t.igIps}</TableHead>
                <TableHead>{t.igCreated}</TableHead>
                <TableHead>{t.igLastUsed}</TableHead>
                <TableHead>{t.igValidity}</TableHead>
                <TableHead>{t.thStatus}</TableHead>
                {canW ? (
                  <TableHead style={{ width: 130 }}>{t.thAct}</TableHead>
                ) : null}
              </tr>
            </TableHeader>
            <TableBody>
              {rows.map((r) => {
                const state = validityState(r.validFrom, r.validUntil, today);
                return (
                  <TableRow key={r.id}>
                    <TableCell className="font-semibold">{r.name}</TableCell>
                    <TableCell className="font-mono text-xs">
                      {r.tokenPrefix}…
                    </TableCell>
                    <TableCell className="font-mono text-xs whitespace-nowrap">
                      {r.scopes.flatMap((s) =>
                        (
                          INTEGRATION_SCOPE_ENDPOINTS[
                            s as IntegrationScope
                          ] ?? [s]
                        ).map((endpoint) => (
                          <div key={endpoint}>{endpoint}</div>
                        ))
                      )}
                    </TableCell>
                    <TableCell className="font-mono text-xs">
                      {r.allowedIps.length
                        ? r.allowedIps.join(", ")
                        : t.igAllIps}
                    </TableCell>
                    <TableCell className="text-xs whitespace-nowrap">
                      {r.createdByName}
                      <div className="text-(--text-tertiary)">
                        {stamp(r.createdAt)}
                      </div>
                    </TableCell>
                    <TableCell className="text-xs whitespace-nowrap tabular-nums">
                      {stamp(r.lastUsedAt)}
                    </TableCell>
                    <TableCell className="text-xs whitespace-nowrap tabular-nums">
                      {day(r.validFrom)} –{" "}
                      {r.validUntil ? day(r.validUntil) : t.igNoEnd}
                    </TableCell>
                    <TableCell>
                      {r.revokedAt ? (
                        <Badge
                          variant="neutral"
                          title={fmt(t.igRevokedBy, {
                            name: r.revokedByName ?? "—",
                            at: stamp(r.revokedAt),
                          })}
                        >
                          {t.igStRevoked}
                        </Badge>
                      ) : state.kind === "expired" ? (
                        <Badge variant="danger">{t.igStExpired}</Badge>
                      ) : state.kind === "scheduled" ? (
                        <Badge variant="info">
                          {fmt(t.igStStartsIn, { n: state.startsIn })}
                        </Badge>
                      ) : state.kind === "soon" ? (
                        <Badge variant="warning" dot>
                          {state.daysLeft === 0
                            ? t.igStLastDay
                            : fmt(t.igStEndsIn, { n: state.daysLeft })}
                        </Badge>
                      ) : (
                        <Badge variant="success" dot>
                          {t.igStActive}
                        </Badge>
                      )}
                    </TableCell>
                    {canW ? (
                      <TableCell>
                        {r.revokedAt ? null : (
                          <div className="flex gap-1">
                            <IconButton
                              aria-label={t.igRenewDates}
                              title={t.igRenewDates}
                              onClick={() => openRenew("dates", r)}
                            >
                              <CalendarClock />
                            </IconButton>
                            <IconButton
                              aria-label={t.igRotate}
                              title={t.igRotate}
                              onClick={() => openRenew("rotate", r)}
                            >
                              <RefreshCw />
                            </IconButton>
                            <IconButton
                              danger
                              aria-label={t.igRevoke}
                              title={t.igRevoke}
                              onClick={() => setRevokeTarget(r)}
                            >
                              <Ban />
                            </IconButton>
                          </div>
                        )}
                      </TableCell>
                    ) : null}
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        ) : (
          <StateBox
            icon={<Search className="text-(--color-primary-bright)" />}
            title={listQ.isError ? t.igLoadFail : t.noResTitle}
            body={
              listQ.isError
                ? errorMessage(listQ.error, t.loginErr)
                : narrowed
                  ? t.mdEmptyB
                  : t.igEmptyB
            }
          >
            {narrowed && !listQ.isError ? (
              <Button
                variant="secondary"
                className="mx-auto"
                onClick={resetAll}
              >
                {t.empResetF}
              </Button>
            ) : null}
          </StateBox>
        )}

        <PanelFoot>
          <FootSum>
            {t.attSumA} <b>{range}</b> {t.attSumB} <b>{total}</b> {t.igClients}
          </FootSum>
          <Pagination
            page={page}
            pageCount={pageCount}
            onPage={(next) => update(list.withPage(state, next))}
            per={String(pageSize)}
            perOptions={INTEGRATION_PAGE_SIZES.map(String)}
            onPer={(next) =>
              update(
                list.withPageSize(state, Number(next) as IntegrationsPageSize)
              )
            }
          />
        </PanelFoot>
      </Panel>

      {/* token Ganti token — tampil sekali */}
      <Dialog
        open={issued !== null}
        onClose={closeIssued}
        className="w-[min(600px,100%)]"
        labelledBy="inttok-t"
      >
        <DialogIcon variant="warning">
          <KeyRound />
        </DialogIcon>
        <DialogTitle id="inttok-t">
          {fmt(t.igTokenFor, { name: issued?.name ?? "" })}
        </DialogTitle>
        {issued ? <TokenBox token={issued.token} /> : null}
        <DialogActions>
          <Button onClick={closeIssued}>{t.igCopiedDone}</Button>
        </DialogActions>
      </Dialog>

      {/* ubah masa berlaku / ganti token */}
      <Dialog
        open={renew !== null}
        onClose={closeRenew}
        className="w-[min(520px,100%)]"
        labelledBy="intren-t"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            submitRenew();
          }}
        >
          <DialogIcon variant={renew?.action === "rotate" ? "warning" : "info"}>
            {renew?.action === "rotate" ? <RefreshCw /> : <CalendarClock />}
          </DialogIcon>
          <DialogTitle id="intren-t">
            {renew?.action === "rotate" ? t.igRotate : t.igRenewDates}{" "}
            {renew?.row.name}
          </DialogTitle>
          <DialogBody>
            {renew?.action === "rotate" ? (
              <>
                {t.igRotateB1} <b>{t.igRotateB2}</b> {t.igRotateB3}
              </>
            ) : (
              <>{t.igDatesB}</>
            )}
          </DialogBody>
          <div className="mt-4">
            {renew ? (
              <ValidityFields
                idPrefix="intren"
                value={renew.validity}
                problem={renewProblem}
                onChange={(next) =>
                  setRenew((current) =>
                    current ? { ...current, validity: next } : current
                  )
                }
              />
            ) : null}
          </div>
          <DialogActions>
            <Button
              type="button"
              variant="ghost"
              disabled={renewPending}
              onClick={closeRenew}
            >
              {t.btnCancel}
            </Button>
            <Button
              type="submit"
              disabled={renewPending || renewProblem !== null}
            >
              {renew?.action === "rotate" ? t.igRotateBtn : t.cmSave}
            </Button>
          </DialogActions>
        </form>
      </Dialog>

      {/* cabut */}
      <Dialog
        open={!!revokeTarget}
        onClose={() => setRevokeTarget(null)}
        labelledBy="intrev-t"
      >
        <DialogIcon variant="danger">
          <Ban />
        </DialogIcon>
        <DialogTitle id="intrev-t">{t.igRevokeT}</DialogTitle>
        <DialogBody>
          <b>{revokeTarget?.name}</b> {t.igRevokeB}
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
            {t.igRevokeBtn}
          </Button>
        </DialogActions>
      </Dialog>
    </div>
  );
}
