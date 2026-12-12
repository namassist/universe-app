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
  ChevronDown,
  ChevronUp,
  Copy,
  Eye,
  Link2,
  Monitor,
  Pencil,
  Plus,
  Search,
  Trash2,
} from "lucide-react";

import {
  BUILT_IN_FLEET_DEVICE_IDS,
  COLOR_VAL,
  DISPLAY_ROUTE_OF_KIND,
  draftRaw,
  filterValueText,
  FLEETS_PER_PAGE,
  isMonitorLayout,
  PAGE_SIZES,
  parseFilter,
  RUNTEXT_COLORS,
  SLIDE_COLS,
  SLIDE_ROWS_OF,
  type CardLayout,
  type DeviceKind,
  type DisplayLayout,
  type DisplaySubject,
  type PageSize,
  type RunTextColor,
  type SlideGrid,
} from "@universe/contracts";

import type { AccessMode } from "@/lib/access";
import { api, errorMessage } from "@/lib/api";
import { menuSections, pillParts, pillText } from "@/lib/filters";
import { fmt, useI18n, type Dict } from "@/lib/i18n";
import { openDisplay } from "@/lib/open-display";
import {
  deviceKey,
  deviceQueryOptions,
  fleetUnitOptionsQueryOptions,
  nextWallIdQueryOptions,
  wallsKey,
  wallsQueryOptions,
  type DeviceDetail,
  type DeviceRow,
} from "@/lib/queries/devices";
import { fleetsQueryOptions } from "@/lib/queries/fleets";
import { cn } from "@/lib/utils";
import { wallFilterFields } from "@/lib/walls-filters";
import {
  wallListStateOf,
  wallsQuery,
  type WallListState,
} from "@/lib/walls-url-state";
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

import { DisplayUnitPicker } from "./display-unit-picker";
import { splitUnitPicks, unitWallName } from "./display-unit-picks";

/** A device's own ticker line. Same shape the API exchanges. */
type CustomRunText = { text: string; color: RunTextColor };

/** Matches the column default; a new screen starts where the old ones sit. */
const DEFAULT_ROTATE = 30;
/** The API's own bounds — kept here so the field refuses before the request. */
const MIN_ROTATE = 3;
const MAX_ROTATE = 600;
/** Long enough not to fire on every keystroke, short enough to feel live. */
const SEARCH_DEBOUNCE_MS = 250;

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
/** Example names, per kind — a hint at the naming convention in use. */
const NAME_PLACEHOLDER: Record<DeviceKind, keyof Dict> = {
  att: "dspPhAtt",
  fleet: "dspPhFleet",
  fitwork: "dspPhFitwork",
  fingerprint: "dspPhFinger",
};

export function DisplayAdminMenu({
  mode,
  kind,
}: {
  mode: AccessMode;
  kind: DeviceKind;
}) {
  const { t } = useI18n();
  const { pushToast } = useToast();
  const queryClient = useQueryClient();
  const canW = mode === "manage";
  /* The filters this kind of wall offers: the state drops the others. */
  const list = wallListStateOf(kind);

  /* The URL is the one source of truth for what the screen shows. It is read
     through the same parser the route's prefetch uses, so both build the same
     query key (ADR-0012). */
  const searchParams = useSearchParams();
  const state = React.useMemo(() => list.parse(searchParams), [searchParams]);
  const { page, pageSize } = state;

  /* Written with the native `history.replaceState`, which Next syncs into
     `useSearchParams` without a server round trip; `router.replace` would
     re-run the route's prefetch on every change. `replace`, not `push`: Back
     leaves the screen, and coming back lands on the URL that holds the view. */
  const update = React.useCallback((next: WallListState) => {
    const qs = list.serialize(next);
    // `null`, not `window.history.state`: Next's patched `replaceState` skips
    // the sync into `useSearchParams` for a state carrying its own marker.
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
  }, [pastEnd, state, total, update]);

  /* The next page is fetched ahead of the click that asks for it. */
  React.useEffect(() => {
    if (devicesQ.isPlaceholderData || page >= pageCount) return;
    void queryClient.prefetchQuery(
      wallsQueryOptions(wallsQuery(kind, list.withPage(state, page + 1)))
    );
  }, [queryClient, kind, state, page, pageCount, devicesQ.isPlaceholderData]);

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
  /* What a unit wall may be given: Fleet Setting's active units. Their codes
     also name a unit wall left unnamed. */
  const unitOptionsQ = useQuery({
    ...fleetUnitOptionsQueryOptions(),
    enabled: kind === "fleet",
  });
  const unitCodeById = React.useMemo(
    () => new Map((unitOptionsQ.data ?? []).map((u) => [u.id, u.code])),
    [unitOptionsQ.data]
  );

  const invalidate = () =>
    queryClient.invalidateQueries({ queryKey: wallsKey(kind) });

  /* ------------------------------------------------------------ mutations */

  const save = useMutation({
    mutationFn: async (input: {
      existingId: string | null;
      id: string;
      name: string;
      active: boolean;
      rotateSeconds: number;
      layout: DisplayLayout;
      cardLayout: CardLayout;
      slideGrid: SlideGrid;
      sound: boolean;
      subject: DisplaySubject;
      fleetIds: string[];
      unitIds: string[];
      runTexts: CustomRunText[];
    }) => {
      /* Only the picks of what the wall is about: the API refuses fleets on a
         unit wall and units on a fleet wall. */
      const picks =
        input.subject === "unit"
          ? { subject: input.subject, unitIds: input.unitIds }
          : { subject: input.subject, fleetIds: input.fleetIds };
      const result = input.existingId
        ? await api.v1.devices({ id: input.existingId }).patch({
            name: input.name,
            active: input.active,
            rotateSeconds: input.rotateSeconds,
            layout: input.layout,
            cardLayout: input.cardLayout,
            slideGrid: input.slideGrid,
            sound: input.sound,
            ...(kind === "fleet" &&
            !BUILT_IN_FLEET_DEVICE_IDS.includes(input.existingId)
              ? picks
              : { fleetIds: input.fleetIds }),
            // Saved with the wall, in one transaction: an empty list is how a
            // screen is handed back to the master texts.
            runTexts: input.runTexts,
          })
        : await api.v1.devices.post({
            id: input.id,
            name: input.name,
            kind,
            active: input.active,
            rotateSeconds: input.rotateSeconds,
            layout: input.layout,
            cardLayout: input.cardLayout,
            slideGrid: input.slideGrid,
            sound: input.sound,
            ...(kind === "fleet" ? picks : { fleetIds: input.fleetIds }),
            runTexts: input.runTexts,
          });
      if (result.error) throw result.error;

      return result.data;
    },
    onSuccess: async (_d, input) => {
      await invalidate();
      queryClient.removeQueries({
        queryKey: deviceKey(input.existingId ?? input.id),
      });
      pushToast(
        "success",
        input.existingId ? t.dspToastEdit : t.dspToastAdd,
        input.name
      );
      setDlgOpen(false);
    },
    onError: (error) =>
      pushToast("error", t.dspAdd, errorMessage(error, t.loginErr)),
  });

  const setActive = useMutation({
    mutationFn: async (input: { device: DeviceRow; active: boolean }) => {
      const { error } = await api.v1
        .devices({ id: input.device.id })
        .patch({ active: input.active });
      if (error) throw error;
    },
    onSuccess: async (_d, input) => {
      await invalidate();
      pushToast(
        input.active ? "success" : "info",
        input.active ? t.stAktif : t.stNonaktif,
        input.device.name
      );
    },
    onError: (error) =>
      pushToast("error", t.thStatus, errorMessage(error, t.loginErr)),
  });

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

  /* --------------------------------------------------------------- dialog */

  const [dlgOpen, setDlgOpen] = React.useState(false);
  const [editing, setEditing] = React.useState<DeviceDetail | null>(null);
  const [fId, setFId] = React.useState("");
  const [fName, setFName] = React.useState("");
  const [fSel, setFSel] = React.useState<string[]>([]);
  /* What a fleet wall is about, and a unit wall's picks in screen order. */
  const [fSubject, setFSubject] = React.useState<DisplaySubject>("fleet");
  const [fUnits, setFUnits] = React.useState<string[]>([]);
  const [unitErr, setUnitErr] = React.useState(false);
  const [fRotate, setFRotate] = React.useState(DEFAULT_ROTATE);
  const [fLayout, setFLayout] = React.useState<DisplayLayout>("slideshow");
  const [fCardLayout, setFCardLayout] = React.useState<CardLayout>("overlay");
  const [fSlideGrid, setFSlideGrid] = React.useState<SlideGrid>("6x2");
  /* Per screen and off by default: sound belongs to the room, not the wall —
     four screens in one muster room would play the same warning four times. */
  const [fSound, setFSound] = React.useState(false);
  const [fleetQ, setFleetQ] = React.useState("");

  /* A monitor draws two or four formations at a time and pages through the
     rest, so it caps nothing — it changes what a pick's *position* means: on
     a slideshow the order is a queue, on a monitor it is the panel and the
     page the formation lands on. */
  const unitWall = kind === "fleet" && fSubject === "unit";
  const monitor = kind === "fleet" && !unitWall && isMonitorLayout(fLayout);
  const perPage = FLEETS_PER_PAGE[fLayout];
  /* The support wall: fixed in every respect but its dwell. What it shows is
     decided by what it is, so there is nothing on this form to decide. */
  const locked = !!editing && BUILT_IN_FLEET_DEVICE_IDS.includes(editing.id);
  /* How many turns of the wall the current picks make: one per page's worth
     of formations — one on a slideshow, two or four on a monitor. */
  const monPages = Math.max(1, Math.ceil(fSel.length / perPage));

  const visibleFleets = React.useMemo(() => {
    const needle = fleetQ.trim().toLowerCase();
    if (!needle) return fleets;
    return fleets.filter(
      (f) =>
        f.leaderCode.toLowerCase().includes(needle) ||
        f.workArea.toLowerCase().includes(needle)
    );
  }, [fleets, fleetQ]);

  /**
   * How long one turn of the whole rotation takes, spelled out.
   *
   * Worth showing because the two numbers multiply: eight formations at 30 s
   * is four minutes before a screen comes back to the first one, and nobody
   * works that out from a seconds field alone.
   */
  /* What one turn of the wall costs. A monitor turns a page of two or four,
     so nine formations on a Monitor 4 is three turns rather than nine — and the two numbers multiply,
     which nobody works out from a seconds field alone. */
  /* A unit wall turns a slide of 12 (or 18) cards at a time. */
  const liveUnits = splitUnitPicks(fUnits, unitOptionsQ.data).live;
  const unitSlides = Math.max(
    1,
    Math.ceil(liveUnits.length / (SLIDE_COLS * SLIDE_ROWS_OF[fSlideGrid]))
  );
  /* The saved wall's own names for its picks — the only ones a stale pick
     still has, since Fleet Setting no longer offers it. */
  const savedUnitCodes = React.useMemo(
    () =>
      new Map(
        (editing?.unitIds ?? []).map((id, i) => [
          id,
          editing?.unitCodes[i] ?? "",
        ])
      ),
    [editing]
  );
  const cycleTurns = unitWall
    ? unitSlides
    : monitor
      ? monPages
      : kind === "fleet" && fSel.length
        ? fSel.length
        : 1;
  const rotateBase = unitWall
    ? t.dspRotateHelpUnit
    : monitor
      ? t.dspMonRotateHelp
      : t.dspRotateHelp;
  const rotateHelp =
    kind === "fleet" && cycleTurns > 1
      ? `${rotateBase} ${t.dspCycleA} ${cycleTurns * fRotate} ${t.dspCycleB} ${cycleTurns} ${monitor || unitWall ? t.dspPagesWord : "fleet"}.`
      : rotateBase;
  const [fRuntexts, setFRuntexts] = React.useState<CustomRunText[]>([]);
  /* Empty is not "unset": a device with no texts of its own follows the master
     list, which is the behaviour this field is really editing (design D8). */
  const [fActive, setFActive] = React.useState(true);
  const [nameErr, setNameErr] = React.useState(false);
  const [delTarget, setDelTarget] = React.useState<DeviceRow | null>(null);
  const [pairing, setPairing] = React.useState<string | null>(null);
  const [copied, setCopied] = React.useState(false);

  const addRT = () =>
    setFRuntexts((p) => [...p, { text: "", color: RUNTEXT_COLORS[0]! }]);
  const updateRT = (i: number, patch: Partial<CustomRunText>) =>
    setFRuntexts((p) => p.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const removeRT = (i: number) =>
    setFRuntexts((p) => p.filter((_, j) => j !== i));

  async function openAdd() {
    setEditing(null);
    setFId("");
    setFName("");
    setFSel([]);
    setFSubject("fleet");
    setFUnits([]);
    setUnitErr(false);
    setFRotate(DEFAULT_ROTATE);
    setFLayout("slideshow");
    setFCardLayout("overlay");
    setFSlideGrid("6x2");
    setFSound(false);
    setFleetQ("");
    setFRuntexts([]);
    setFActive(true);
    setNameErr(false);
    setDlgOpen(true);
    /* The suggestion comes from the server, which sees every wall of the kind
       where this page holds one page of them. It never overwrites an ID the
       admin has already started typing, and a failure leaves the field for
       them to fill. */
    try {
      const { id } = await queryClient.fetchQuery(nextWallIdQueryOptions(kind));
      setFId((typed) => (typed === "" ? id : typed));
    } catch {
      // The ID is typed by hand, as it always can be.
    }
  }
  /* The edit form opens on one read of the wall: its settings, its picks and
     its running texts together, never on the list's copy plus a second fetch
     for the texts. It opens only once they are here. */
  const [opening, setOpening] = React.useState<string | null>(null);
  async function openEdit(d: DeviceRow) {
    if (opening) return;
    setOpening(d.id);
    let wall: DeviceDetail;
    try {
      wall = await queryClient.fetchQuery(deviceQueryOptions(d.id));
    } catch (error) {
      pushToast("error", t.dspAdd, errorMessage(error, t.loginErr));
      return;
    } finally {
      setOpening(null);
    }
    setEditing(wall);
    setFId(wall.id);
    setFName(wall.name);
    // Loaded from the wall rather than reset: a screen's picks are stored now,
    // so reopening it has to show what it is actually displaying.
    setFSel(wall.fleetIds);
    setFSubject(wall.subject);
    setFUnits(wall.unitIds);
    setUnitErr(false);
    setFRotate(wall.rotateSeconds);
    setFLayout(wall.layout);
    setFCardLayout(wall.cardLayout);
    setFSlideGrid(wall.slideGrid);
    setFSound(wall.sound);
    setFleetQ("");
    setFRuntexts(wall.runTexts);
    setFActive(wall.active);
    setNameErr(false);
    setDlgOpen(true);
  }
  /* Appends rather than inserting in master order: the array *is* the screen's
     order — the rotation sequence, and the quadrant on a monitor — so ticking
     the most important formation first puts it first on the glass. */
  function toggleFleet(id: string) {
    setFSel((prev) => {
      const next = prev.includes(id)
        ? prev.filter((x) => x !== id)
        : [...prev, id];
      if (next.length) setNameErr(false);
      return next;
    });
  }

  function moveFleet(id: string, dir: -1 | 1) {
    setFSel((prev) => {
      const i = prev.indexOf(id);
      const j = i + dir;
      if (i < 0 || j < 0 || j >= prev.length) return prev;
      const next = [...prev];
      [next[i], next[j]] = [next[j]!, next[i]!];
      return next;
    });
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    /* Picks Fleet Setting no longer offers are dropped here, as the form
       says they will be; the wall stopped showing them already. */
    /* Not before the options load: without them no pick can be told stale,
       and the save button waits for them (see below). */
    if (unitWall && !unitOptionsQ.data) return;
    const units = liveUnits;
    if (unitWall && !units.length) {
      setUnitErr(true);
      return;
    }
    const unitName = unitWall ? unitWallName(units, unitCodeById) : null;
    if (!fName.trim() && !unitName && !(kind === "fleet" && fSel.length)) {
      setNameErr(true);
      return;
    }
    const first = fSel.length ? fleetById.get(fSel[0]!)?.leaderCode : undefined;
    const name = fName.trim()
      ? fName.trim()
      : unitWall
        ? (unitName ?? "")
        : kind === "fleet" && first
          ? fSel.length === 1
            ? `Fleet ${first}`
            : `Fleet ${first} +${fSel.length - 1}`
          : "";
    save.mutate({
      existingId: editing?.id ?? null,
      id: fId.trim(),
      name,
      active: fActive,
      rotateSeconds: fRotate,
      layout: kind === "fleet" && !unitWall ? fLayout : "slideshow",
      cardLayout: kind === "fleet" ? fCardLayout : "overlay",
      /* Three rows on the built-in walls and unit walls only; a formation
         wall coming back from a unit wall returns to two. */
      slideGrid: kind === "fleet" && !locked && !unitWall ? "6x2" : fSlideGrid,
      sound: fSound,
      subject: unitWall ? "unit" : "fleet",
      // Fleet walls only. Sending [] on the other kinds is how a screen stays
      // unscoped, and the API refuses a non-empty pick on them anyway.
      fleetIds: kind === "fleet" && !unitWall ? fSel : [],
      unitIds: unitWall ? units : [],
      runTexts: fRuntexts.filter((r) => r.text.trim().length > 0),
    });
  }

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

  const addButton = canW ? (
    <Button onClick={openAdd}>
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
                  <TableHead>{t.dspLayoutCol}</TableHead>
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
                    <TableCell>
                      {d.subject === "unit" ? (
                        <>
                          <Badge variant="info">{t.dspSubjectUnit}</Badge>{" "}
                        </>
                      ) : null}
                      <Badge
                        variant={isMonitorLayout(d.layout) ? "info" : "neutral"}
                      >
                        {d.layout === "monitor-4"
                          ? t.dspLayoutMon4Short
                          : d.layout === "monitor-2"
                            ? t.dspLayoutMon2Short
                            : t.dspLayoutSlideShort}
                      </Badge>{" "}
                      <Badge variant="neutral">
                        {d.cardLayout === "identity"
                          ? t.dspCardIdentity
                          : t.dspCardOverlay}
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
                      <div className="mt-1 font-mono text-xs text-(--text-tertiary)">
                        {d.subject === "unit"
                          ? `${fmt(t.dspUnitCount, { n: d.unitIds.length })} · ${d.unitCodes.join(" · ")}`
                          : d.fleetIds.length
                            ? d.fleetIds
                                .map((id) => fleetById.get(id)?.leaderCode)
                                .filter(Boolean)
                                .join(" · ")
                            : t.dspFleetAllNote}
                      </div>
                    </TableCell>
                  ) : null}
                  {/* Derived from last_seen_at, not asserted by the row. */}
                  <TableCell>
                    <Badge variant={d.online ? "success" : "danger"} dot>
                      {d.online ? t.cmOnline : t.cmOffline}
                    </Badge>
                    <div className="mt-1 font-mono text-xs text-(--text-tertiary)">
                      {d.lastSeenLabel}
                    </div>
                  </TableCell>
                  <TableCell>
                    <Badge variant={d.active ? "success" : "danger"} dot>
                      {d.active ? t.stAktif : t.stNonaktif}
                    </Badge>
                    {canW ? (
                      <button
                        type="button"
                        onClick={() =>
                          setActive.mutate({ device: d, active: !d.active })
                        }
                        className="mt-1 block cursor-pointer text-xs text-(--text-tertiary) hover:text-(--text-primary)"
                      >
                        {d.active ? t.umOff : t.umOn}
                      </button>
                    ) : null}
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
                            disabled={opening !== null}
                            onClick={() => void openEdit(d)}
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

      {/* dialog tambah/edit perangkat */}
      <Dialog
        open={dlgOpen}
        onClose={() => setDlgOpen(false)}
        className="w-[min(560px,100%)]"
        labelledBy="dsp-t"
      >
        <DialogIcon variant="info">
          <Monitor />
        </DialogIcon>
        <DialogTitle id="dsp-t">
          {editing ? `${t.dspEditT} — ${editing.name}` : t.dspAdd}
        </DialogTitle>
        <DialogBody>{t.dspDlgB}</DialogBody>
        {/* The card caps itself at the viewport and lays its children out in a
            column, but a flex item does not shrink below its content unless it
            is told to — so the form has to carry `min-h-0` and own the scroll
            area itself, or a tall device (many formations, a long fleet list)
            simply runs off the bottom of the screen with no way to reach the
            buttons. The actions stay outside that area: they are what the
            operator is scrolling towards. */}
        <form
          onSubmit={submit}
          noValidate
          className="flex min-h-0 flex-1 flex-col"
        >
          {/* `pr-1` keeps the scrollbar off the inputs' focus rings. */}
          <div className="mt-4 flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto pr-1">
            {/* The id is the tag physically written on the TV, so it is typed
                rather than generated behind the operator's back. */}
            <Field
              label={t.dspId}
              htmlFor="dsp-id"
              required
              helper={t.dspIdHelp}
            >
              <Input
                id="dsp-id"
                placeholder="DSP-A01"
                disabled={!!editing}
                value={fId}
                onChange={(e) => setFId(e.target.value)}
              />
            </Field>

            {/* Everything below decides what a screen shows, and the support
                wall's subject is decided by which screen it is. Only its dwell
                is a real question — that depends on the room the television is
                in — so the rest is absent rather than shown greyed out, which
                would read as something to unlock. */}
            {locked ? (
              <p className="rounded-control border border-(--badge-info-border) bg-(--badge-info-fill) px-3.5 py-2.5 text-sm text-(--text-secondary)">
                {t.dspSupportLocked}
              </p>
            ) : null}

            {/* First, because it decides which of the fields below exist: a
                unit wall has no layout to choose and no formations to pick.
                Switching starts the other mode's picks over, as the API does. */}
            {kind === "fleet" && !locked ? (
              <Field
                label={t.dspSubject}
                htmlFor="dsp-subject"
                helper={unitWall ? t.dspSubjectHelpUnit : t.dspSubjectHelpFleet}
              >
                <Select
                  id="dsp-subject"
                  value={fSubject}
                  onChange={(e) => {
                    const next = e.target.value as DisplaySubject;
                    setFSubject(next);
                    setUnitErr(false);
                    if (next === "unit") {
                      setFSel([]);
                      setFLayout("slideshow");
                    } else {
                      setFUnits([]);
                      setFSlideGrid("6x2");
                    }
                  }}
                >
                  <option value="fleet">{t.dspSubjectFleet}</option>
                  <option value="unit">{t.dspSubjectUnit}</option>
                </Select>
              </Field>
            ) : null}

            {/* Above the fleet picker because it changes what the picks mean:
                on a monitor the order becomes a layout — which panel, which
                page. Asked after the picks, that would be a surprise. */}
            {kind === "fleet" && !locked && !unitWall ? (
              <Field
                label={t.dspLayout}
                htmlFor="dsp-layout"
                helper={
                  fLayout === "monitor-4"
                    ? t.dspLayoutHelpMon4
                    : fLayout === "monitor-2"
                      ? t.dspLayoutHelpMon2
                      : t.dspLayoutHelpSlide
                }
              >
                <Select
                  id="dsp-layout"
                  value={fLayout}
                  onChange={(e) => setFLayout(e.target.value as DisplayLayout)}
                >
                  <option value="slideshow">{t.dspLayoutSlideshow}</option>
                  <option value="monitor-2">{t.dspLayoutMonitor2}</option>
                  <option value="monitor-4">{t.dspLayoutMonitor4}</option>
                </Select>
              </Field>
            ) : null}

            {/* Offered on the built-in walls too: they are fixed in what
                they show, not in how a card looks. */}
            {kind === "fleet" ? (
              <Field
                label={t.dspCardLayout}
                htmlFor="dsp-card-layout"
                helper={
                  fCardLayout === "identity"
                    ? t.dspCardHelpIdentity
                    : t.dspCardHelpOverlay
                }
              >
                <Select
                  id="dsp-card-layout"
                  value={fCardLayout}
                  onChange={(e) => setFCardLayout(e.target.value as CardLayout)}
                >
                  <option value="overlay">{t.dspCardOverlay}</option>
                  <option value="identity">{t.dspCardIdentity}</option>
                </Select>
              </Field>
            ) : null}

            {/* The built-in walls and unit walls: the ones with no size limit.
                A formation never fills a third row, and the API refuses it. */}
            {locked || unitWall ? (
              <Field
                label={t.dspSlideGrid}
                htmlFor="dsp-slide-grid"
                helper={t.dspSlideGridHelp}
              >
                <Select
                  id="dsp-slide-grid"
                  value={fSlideGrid}
                  onChange={(e) => setFSlideGrid(e.target.value as SlideGrid)}
                >
                  <option value="6x2">{t.dspSlideGrid2}</option>
                  <option value="6x3">{t.dspSlideGrid3}</option>
                </Select>
              </Field>
            ) : null}

            {unitWall ? (
              <DisplayUnitPicker
                key={editing?.id ?? "new"}
                knownCodes={savedUnitCodes}
                options={unitOptionsQ.data}
                isPending={unitOptionsQ.isPending}
                selected={fUnits}
                onChange={(next) => {
                  setFUnits(next);
                  if (next.length) setUnitErr(false);
                }}
                error={unitErr}
              />
            ) : null}

            {kind === "fleet" && !locked && !unitWall ? (
              <Field
                label={
                  <span className="flex w-full items-center gap-2">
                    <span>{t.cmFleet}</span>
                    <Badge variant={fSel.length ? "info" : "neutral"}>
                      {fSel.length} {t.dspPicked}
                    </Badge>
                    {/* Pages, because on a monitor the count alone no longer
                        says what the screen does: nine formations is three
                        turns of the wall, not nine. */}
                    {monitor && fSel.length > perPage ? (
                      <span className="text-xs font-normal text-(--text-tertiary)">
                        {monPages} {t.dspPagesWord}
                      </span>
                    ) : null}
                    {/* Empty is not "nothing": a screen nobody has scoped is
                        a control-room screen showing every formation, and the
                        label has to say so or an empty list reads as broken. */}
                    {fSel.length === 0 ? (
                      <span className="text-xs font-normal text-(--text-tertiary)">
                        {t.dspFleetAllNote}
                      </span>
                    ) : null}
                    {fSel.length ? (
                      <button
                        type="button"
                        onClick={() => setFSel([])}
                        className="ml-auto cursor-pointer text-xs font-normal text-(--text-tertiary) hover:text-(--text-primary)"
                      >
                        {t.dspClearSel}
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setFSel(fleets.map((f) => f.id))}
                        className="ml-auto cursor-pointer text-xs font-normal text-(--text-tertiary) hover:text-(--text-primary)"
                        disabled={!fleets.length}
                      >
                        {t.dspSelAll}
                      </button>
                    )}
                  </span>
                }
                helper={monitor ? t.dspOrderHelp : t.dspFleetHelp}
              >
                <div className="flex flex-col gap-2">
                  {fleets.length > 6 ? (
                    <SearchInput
                      className="w-full"
                      value={fleetQ}
                      onChange={(e) => setFleetQ(e.target.value)}
                      onClear={() => setFleetQ("")}
                      placeholder={t.dspFleetSearch}
                    />
                  ) : null}
                  {/* One column on a monitor: the order controls need the
                      width, and four rows never need two columns anyway. */}
                  <div
                    className={cn(
                      "grid max-h-52 gap-1 overflow-y-auto rounded-control border border-(--border-input) bg-(--fill-input) p-2",
                      monitor ? "grid-cols-1" : "grid-cols-2"
                    )}
                  >
                    {fleetsQ.isPending ? (
                      <p className="col-span-full px-1.5 py-2 text-xs text-(--text-tertiary) italic">
                        {t.dspFleetLoading}
                      </p>
                    ) : visibleFleets.length === 0 ? (
                      /* Two different emptinesses: no fleets exist at all, or
                         the search matched none. Telling them apart is what
                         stops someone rebuilding a formation that is there. */
                      <p className="col-span-full px-1.5 py-2 text-xs text-(--text-tertiary) italic">
                        {fleets.length ? t.dspFleetNoMatch : t.dspErrFleet}
                      </p>
                    ) : (
                      visibleFleets.map((f) => {
                        const pos = fSel.indexOf(f.id);
                        const on = pos >= 0;
                        return (
                          <div
                            key={f.id}
                            className="flex min-w-0 items-center gap-1"
                          >
                            <ToggleRow
                              className={cn(
                                "min-w-0 flex-1 rounded-md px-1.5 py-1.5",
                                on && "bg-[rgba(0,212,255,.08)]"
                              )}
                            >
                              <Checkbox
                                checked={on}
                                onChange={() => toggleFleet(f.id)}
                              />
                              <span className="min-w-0 flex-1 truncate">
                                {fmt(t.cmFleetCode, {
                                  code: String(f.leaderCode),
                                })}
                                <span className="text-(--text-tertiary)">
                                  {` ${fmt(t.dspFleetUnits, {
                                    area: String(f.workArea),
                                    n: f.units.length + 1,
                                  })}`}
                                </span>
                              </span>
                            </ToggleRow>
                            {/* Only on a monitor: a slideshow's order is a
                                sequence nobody stands in front of long enough
                                to care about, but a quadrant is a place. */}
                            {monitor && on ? (
                              <span className="flex flex-none items-center gap-0.5">
                                <span className="w-4 text-center font-mono text-xs text-(--text-tertiary) tabular-nums">
                                  {pos + 1}
                                </span>
                                <IconButton
                                  type="button"
                                  aria-label={t.dspOrderUp}
                                  disabled={pos === 0}
                                  onClick={() => moveFleet(f.id, -1)}
                                >
                                  <ChevronUp />
                                </IconButton>
                                <IconButton
                                  type="button"
                                  aria-label={t.dspOrderDown}
                                  disabled={pos === fSel.length - 1}
                                  onClick={() => moveFleet(f.id, 1)}
                                >
                                  <ChevronDown />
                                </IconButton>
                              </span>
                            ) : null}
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>
              </Field>
            ) : null}

            <Field
              label={
                unitWall
                  ? t.dspRotateUnit
                  : monitor
                    ? t.dspMonRotate
                    : t.dspRotate
              }
              htmlFor="dsp-rotate"
              helper={rotateHelp}
            >
              <Input
                id="dsp-rotate"
                type="number"
                min={MIN_ROTATE}
                max={MAX_ROTATE}
                className="w-[130px] flex-none"
                value={String(fRotate)}
                onChange={(e) => setFRotate(Number(e.target.value))}
              />
            </Field>

            <Field
              label={t.dspName}
              htmlFor="dsp-name"
              required={kind !== "fleet"}
              error={nameErr}
              errorMessage={t.mdErrName}
            >
              <Input
                id="dsp-name"
                disabled={locked}
                placeholder={t[NAME_PLACEHOLDER[kind]]}
                value={fName}
                onChange={(e) => {
                  setFName(e.target.value);
                  if (e.target.value.trim()) setNameErr(false);
                }}
              />
            </Field>

            <Field label={t.dspRuntext} helper={t.dspRtNote}>
              <div className="flex flex-col gap-2">
                {fRuntexts.length === 0 ? (
                  <p className="rounded-control border border-dashed border-(--border-input) px-3 py-2.5 text-xs text-(--text-tertiary) italic">
                    {t.dspRtEmpty}
                  </p>
                ) : (
                  fRuntexts.map((r, i) => (
                    <div key={i} className="flex items-center gap-2">
                      <Input
                        aria-label={`${t.dspRuntext} ${i + 1}`}
                        placeholder={t.dspRuntext}
                        value={r.text}
                        onChange={(e) => updateRT(i, { text: e.target.value })}
                      />
                      <Select
                        wrapperClassName="w-[130px] flex-none"
                        aria-label={fmt(t.dspColorN, { n: i + 1 })}
                        value={r.color}
                        onChange={(e) =>
                          updateRT(i, { color: e.target.value as RunTextColor })
                        }
                      >
                        {RUNTEXT_COLORS.map((c) => (
                          <option key={c} value={c}>
                            {c}
                          </option>
                        ))}
                      </Select>
                      <span
                        className="inline-block size-3 flex-none rounded-full"
                        style={{ background: COLOR_VAL[r.color] }}
                      />
                      <IconButton
                        danger
                        aria-label={t.empDel}
                        onClick={() => removeRT(i)}
                      >
                        <Trash2 />
                      </IconButton>
                    </div>
                  ))
                )}
                <Button
                  type="button"
                  variant="ghost"
                  className="self-start"
                  onClick={addRT}
                >
                  <Plus />
                  {t.dspRtAdd}
                </Button>
              </div>
            </Field>

            {/* Every kind of screen may sound: the timeline's stages are the
                muster's, not one wall's. */}
            <ToggleRow htmlFor="dsp-sound">
              <Checkbox
                id="dsp-sound"
                checked={fSound}
                onChange={(e) => setFSound(e.target.checked)}
              />
              {t.dspSound}
            </ToggleRow>
            <p className="-mt-2 text-xs text-(--text-tertiary)">
              {t.dspSoundHint}
            </p>

            <ToggleRow htmlFor="dsp-active">
              <Checkbox
                id="dsp-active"
                checked={fActive}
                onChange={(e) => setFActive(e.target.checked)}
              />
              {t.stAktif}
            </ToggleRow>
          </div>
          <DialogActions>
            <Button
              type="button"
              variant="ghost"
              onClick={() => setDlgOpen(false)}
            >
              {t.btnCancel}
            </Button>
            <Button
              type="submit"
              disabled={save.isPending || (unitWall && !unitOptionsQ.data)}
            >
              {editing ? t.udbSaveEdit : t.dspSaveAdd}
            </Button>
          </DialogActions>
        </form>
      </Dialog>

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
