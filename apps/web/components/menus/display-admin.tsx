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
  Check,
  Copy,
  Eye,
  Link2,
  Pencil,
  Plus,
  Search,
  Trash2,
} from "lucide-react";

import {
  BUILT_IN_FLEET_DEVICE_IDS,
  DISPLAY_ROUTE_OF_KIND,
  draftRaw,
  filterValueText,
  isMonitorLayout,
  PAGE_SIZES,
  parseFilter,
  type PageSize,
} from "@universe/contracts";

import type { AccessMode } from "@/lib/access";
import { api, errorMessage } from "@/lib/api";
import { menuSections, pillParts, pillText } from "@/lib/filters";
import { fmt, useI18n } from "@/lib/i18n";
import { openDisplay } from "@/lib/open-display";
import {
  wallsKey,
  wallsQueryOptions,
  type DeviceRow,
} from "@/lib/queries/devices";
import { fleetsQueryOptions } from "@/lib/queries/fleets";
import { useNavigation } from "@/lib/use-navigation";
import { wallFilterFields } from "@/lib/walls-filters";
import { addWallHref, editWallHref } from "@/lib/walls-form-rules";
import {
  WALL_LIST_PATH,
  wallListStateOf,
  wallsQuery,
  type WallListState,
  type WallScreenKind,
} from "@/lib/walls-url-state";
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
import { Input } from "@/components/ui/input";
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

/** Long enough not to fire on every keystroke, short enough to feel live. */
const SEARCH_DEBOUNCE_MS = 250;

/** Codes shown in a list row before the rest fold into "+N". */
const CODES_SHOWN = 3;

/** The first few codes of a wall's picks, the rest folded, the whole list for
 *  the tooltip, so a wall of twenty units does not stretch its row. */
function foldCodes(codes: string[]): { text: string; full: string } {
  const rest = codes.length - CODES_SHOWN;
  return {
    text:
      rest > 0
        ? `${codes.slice(0, CODES_SHOWN).join(" · ")} · +${rest}`
        : codes.join(" · "),
    full: codes.join(" · "),
  };
}

/**
 * The display device registry, backed by `/v1/devices`.
 *
 * A TV is a principal now, not a row of sample data: it pairs once through a
 * single-use link, reports a heartbeat, and can be revoked individually.
 * `online` and last-seen therefore come from the API rather than from the
 * hardcoded strings this screen used to show — an anonymous URL could not have
 * produced either.
 *
 * Display *content* (running texts, fleet picks, rotation) is deliberately not
 * persisted by this change; those controls stay local, as the rest of the
 * static port is, until the display-configuration change lands.
 */
export function DisplayAdminMenu({
  mode,
  kind,
}: {
  mode: AccessMode;
  kind: WallScreenKind;
}) {
  const { t } = useI18n();
  const { pushToast } = useToast();
  const queryClient = useQueryClient();
  const nav = useNavigation();
  const canW = mode === "manage";
  /* The filters this kind of wall offers: the state drops the others. */
  const list = React.useMemo(() => wallListStateOf(kind), [kind]);

  /* The URL is the one source of truth for what the screen shows. It is read
     through the same parser the route's prefetch uses, so both build the same
     query key (ADR-0012). */
  const searchParams = useSearchParams();
  const state = React.useMemo(
    () => list.parse(searchParams),
    [list, searchParams]
  );
  const { page, pageSize } = state;

  /* Written with the native `history.replaceState`, which Next syncs into
     `useSearchParams` without a server round trip; `router.replace` would
     re-run the route's prefetch on every change. `replace`, not `push`: Back
     leaves the screen, and coming back lands on the URL that holds the view. */
  const update = React.useCallback(
    (next: WallListState) => {
      const qs = list.serialize(next);
      // `null`, not `window.history.state`: Next's patched `replaceState` skips
      // the sync into `useSearchParams` for a state carrying its own marker.
      window.history.replaceState(
        null,
        "",
        qs ? `${window.location.pathname}?${qs}` : window.location.pathname
      );
    },
    [list]
  );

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
  }, [list, qInput, state, update]);

  /* The previous page stays on screen while the next loads. The 30-second
     refetch (in the query options) keeps Online/Offline true. */
  const devicesQ = useQuery({
    ...wallsQueryOptions(wallsQuery(kind, state)),
    placeholderData: keepPreviousData,
  });
  const devices = React.useMemo(
    () => devicesQ.data?.rows ?? [],
    [devicesQ.data]
  );
  const total = devicesQ.data?.total ?? 0;
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const range = total
    ? `${(page - 1) * pageSize + 1}–${Math.min(total, page * pageSize)}`
    : "0";

  /* A page past the end (a stale link, or a change that emptied the last
     page) lands on the new last page; until it does, the skeleton stands in
     for the empty state. */
  const pastEnd =
    !!devicesQ.data &&
    !devicesQ.isPlaceholderData &&
    list.isPastEnd(state, total);
  React.useEffect(() => {
    if (pastEnd) update(list.clampPage(state, total));
  }, [list, pastEnd, state, total, update]);

  /* The next page is fetched ahead of the click that asks for it. */
  React.useEffect(() => {
    if (devicesQ.isPlaceholderData || page >= pageCount) return;
    void queryClient.prefetchQuery(
      wallsQueryOptions(wallsQuery(kind, list.withPage(state, page + 1)))
    );
  }, [
    list,
    queryClient,
    kind,
    state,
    page,
    pageCount,
    devicesQ.isPlaceholderData,
  ]);

  /* The real formations, from Fleet Settings. Only a fleet wall has anything
     to point at, so the other three kinds never ask. */
  const fleetsQ = useQuery({
    ...fleetsQueryOptions(),
    enabled: kind === "fleet",
  });
  const fleets = React.useMemo(() => fleetsQ.data ?? [], [fleetsQ.data]);
  const fleetById = React.useMemo(
    () => new Map(fleets.map((f) => [f.id, f])),
    [fleets]
  );

  const invalidate = () =>
    queryClient.invalidateQueries({ queryKey: wallsKey(kind) });

  /* ------------------------------------------------------------ mutations */

  const del = useMutation({
    mutationFn: async (device: DeviceRow) => {
      const { error } = await api.v1.devices({ id: device.id }).delete();
      if (error) throw error;
    },
    onSuccess: async (_d, device) => {
      await invalidate();
      pushToast("success", t.dspToastDel, device.name);
      setDelTarget(null);
    },
    onError: (error) =>
      pushToast("error", t.dspDelT, errorMessage(error, t.loginErr)),
  });

  const pair = useMutation({
    mutationFn: async (device: DeviceRow) => {
      const { data, error } = await api.v1
        .devices({ id: device.id })
        .pairing.post();
      if (error) throw error;
      return data;
    },
    onSuccess: (data) => setPairing(data?.url ?? null),
    onError: (error) =>
      pushToast("error", t.dspPairT, errorMessage(error, t.loginErr)),
  });

  /* ------------------------------------------------------------- dialogs */

  /* Adding and editing a wall have their own pages (ADR-0015, amended
     2026-12-12); only pairing and deleting stay dialogs on the list. */
  const [delTarget, setDelTarget] = React.useState<DeviceRow | null>(null);
  const [pairing, setPairing] = React.useState<string | null>(null);
  const [copied, setCopied] = React.useState(false);

  async function copyPairing() {
    if (!pairing) return;
    await navigator.clipboard.writeText(pairing);
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  }

  const title = {
    att: t.navDispAtt,
    fleet: t.navDispFleet,
    fitwork: t.navDispFitwork,
    fingerprint: t.navDispFinger,
  }[kind];
  const sub = {
    att: t.dspSubAtt,
    fleet: t.dspSubFleet,
    fitwork: t.dspSubFitwork,
    fingerprint: t.dspSubFinger,
  }[kind];
  const filterFields = React.useMemo(
    () => wallFilterFields(t, kind),
    [t, kind]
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
      searchLabel: t.faSkillSearch,
      clearLabel: t.faSkillClear,
      noMatchLabel: t.faSkillNoMatch,
      closeLabel: t.btnClose,
    },
  };
  const narrowed = state.q !== "" || filterItems.length > 0;

  function resetAll() {
    lastQ.current = "";
    setQInput("");
    update(list.resetView(state));
  }

  /* The list as it stands, for the pages that hand the admin back to it. */
  const viewQs = list.serialize(state);
  const here = viewQs
    ? `${WALL_LIST_PATH[kind]}?${viewQs}`
    : WALL_LIST_PATH[kind];
  const addHref = addWallHref(kind, here);
  const editHref = (id: string) => editWallHref(kind, id, here);

  const addButton = canW ? (
    <Button pending={nav.isPending(addHref)} onClick={() => nav.push(addHref)}>
      <Plus />
      {t.dspAdd}
    </Button>
  ) : null;

  return (
    <div className="flex flex-col gap-6">
      <PageTitle title={title} sub={sub}>
        {addButton}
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
              placeholder={t.dspSearchPh}
              aria-label={t.dspSearchPh}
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

        {devicesQ.isPending || pastEnd ? (
          <TableSkeleton rows={5} />
        ) : devices.length ? (
          <Table>
            <TableHeader>
              <tr>
                <TableHead>{t.dspName}</TableHead>
                {kind === "fleet" ? (
                  <>
                    <TableHead>{t.dspSubject}</TableHead>
                    <TableHead>{t.dspLayout}</TableHead>
                    <TableHead>{t.dspCardLayout}</TableHead>
                    <TableHead>{t.dspFleetCol}</TableHead>
                  </>
                ) : null}
                <TableHead>{t.dspConn}</TableHead>
                <TableHead>{t.thStatus}</TableHead>
                <TableHead className="w-44">{t.thAct}</TableHead>
              </tr>
            </TableHeader>
            <TableBody>
              {devices.map((d) => (
                <TableRow key={d.id}>
                  <TableCell>
                    <NameCell name={d.name} sub={d.id} />
                  </TableCell>
                  {/* How many formations, because it is the number that reads
                      differently per type: four on a monitor is one screenful,
                      four on a slideshow is two minutes before it comes back
                      round. Empty means every fleet on both. */}
                  {kind === "fleet" ? (
                    <>
                      <TableCell>
                        <Badge
                          variant={d.subject === "unit" ? "info" : "neutral"}
                        >
                          {d.subject === "unit"
                            ? t.dspSubjectUnit
                            : t.dspSubjectFleet}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        <Badge
                          variant={
                            isMonitorLayout(d.layout) ? "info" : "neutral"
                          }
                        >
                          {d.layout === "monitor-4"
                            ? t.dspLayoutMon4Short
                            : d.layout === "monitor-2"
                              ? t.dspLayoutMon2Short
                              : t.dspLayoutSlideShort}
                        </Badge>
                        {BUILT_IN_FLEET_DEVICE_IDS.includes(d.id) ||
                        d.subject === "unit" ? (
                          <>
                            {" "}
                            <Badge variant="neutral">
                              {d.slideGrid === "6x3"
                                ? t.dspSlideGrid3
                                : t.dspSlideGrid2}
                            </Badge>
                          </>
                        ) : null}
                      </TableCell>
                      <TableCell>
                        <Badge variant="neutral">
                          {d.cardLayout === "identity"
                            ? t.dspCardIdentity
                            : t.dspCardOverlay}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        {(() => {
                          const codes =
                            d.subject === "unit"
                              ? d.unitCodes
                              : d.fleetIds
                                  .map((id) => fleetById.get(id)?.leaderCode)
                                  .filter((c): c is string => Boolean(c));
                          const { text, full } = foldCodes(codes);
                          return (
                            <div
                              title={full || undefined}
                              className="font-mono text-xs text-(--text-tertiary)"
                            >
                              {d.subject === "unit"
                                ? `${fmt(t.dspUnitCount, { n: d.unitIds.length })} · ${text}`
                                : d.fleetIds.length
                                  ? text
                                  : t.dspFleetAllNote}
                            </div>
                          );
                        })()}
                      </TableCell>
                    </>
                  ) : null}
                  {/* Derived from last_seen_at, not asserted by the row. */}
                  <TableCell>
                    <Badge variant={d.online ? "success" : "danger"} dot>
                      {d.online ? t.cmOnline : t.cmOffline}
                    </Badge>
                  </TableCell>
                  <TableCell>
                    <Badge variant={d.active ? "success" : "danger"} dot>
                      {d.active ? t.stAktif : t.stNonaktif}
                    </Badge>
                  </TableCell>
                  <TableCell>
                    <div className="flex gap-2">
                      <IconButton
                        aria-label={t.dspPreview}
                        onClick={() =>
                          /* layar kiosk sungguhan (dark-only) — tab baru, fullscreen */
                          /* The id, not just the name: a preview answers as
                             that screen — its fleets and its rotation — so
                             what is seen here is what will hang in the pit. */
                          openDisplay(
                            `${DISPLAY_ROUTE_OF_KIND[kind]}?name=${encodeURIComponent(d.name)}&device=${encodeURIComponent(d.id)}`
                          )
                        }
                      >
                        <Eye />
                      </IconButton>
                      {canW ? (
                        <>
                          <IconButton
                            aria-label={t.dspPairT}
                            onClick={() => pair.mutate(d)}
                          >
                            <Link2 />
                          </IconButton>
                          <IconButton
                            aria-label={t.udbEditT}
                            pending={nav.isPending(editHref(d.id))}
                            onClick={() => nav.push(editHref(d.id))}
                          >
                            <Pencil />
                          </IconButton>
                          {/* The support wall is part of the product, not
                              something somebody set up — deleting it would
                              only mean the next list call created it again.
                              Its dwell is still editable, which is why the
                              pencil beside this stays. */}
                          {BUILT_IN_FLEET_DEVICE_IDS.includes(d.id) ? null : (
                            <IconButton
                              danger
                              aria-label={t.empDel}
                              onClick={() => setDelTarget(d)}
                            >
                              <Trash2 />
                            </IconButton>
                          )}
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
            title={devicesQ.isError ? t.dspLoadFail : t.noResTitle}
            body={
              devicesQ.isError
                ? errorMessage(devicesQ.error, t.loginErr)
                : narrowed
                  ? t.mdEmptyB
                  : t.dspEmptyB
            }
          >
            {narrowed && !devicesQ.isError ? (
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
            {t.attSumA} <b>{range}</b> {t.attSumB} <b>{total}</b> {t.dspSumB}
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

      {/* dialog link pairing — sekali pakai, 15 menit */}
      <Dialog
        open={pairing !== null}
        onClose={() => setPairing(null)}
        className="w-[min(560px,100%)]"
        labelledBy="dsppair-t"
      >
        <DialogIcon variant="info">
          <Link2 />
        </DialogIcon>
        <DialogTitle id="dsppair-t">{t.dspPairT}</DialogTitle>
        <DialogBody>{t.dspPairB}</DialogBody>
        <div className="mt-4 flex items-center gap-2">
          <Input readOnly value={pairing ?? ""} className="font-mono text-xs" />
          <Button variant="secondary" onClick={copyPairing}>
            {copied ? <Check /> : <Copy />}
            {copied ? t.dspPairCopied : t.dspPairCopy}
          </Button>
        </div>
        <DialogActions>
          <Button variant="ghost" onClick={() => setPairing(null)}>
            {t.btnCancel}
          </Button>
        </DialogActions>
      </Dialog>

      {/* dialog hapus perangkat */}
      <Dialog
        open={delTarget !== null}
        onClose={() => setDelTarget(null)}
        labelledBy="dspd-t"
      >
        <DialogIcon variant="danger">
          <Trash2 />
        </DialogIcon>
        <DialogTitle id="dspd-t">{`${t.dspDelT} "${delTarget?.name ?? ""}"?`}</DialogTitle>
        <DialogBody>{t.dspDelB}</DialogBody>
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
