"use client";

import * as React from "react";
import { notFound } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  ChevronDown,
  ChevronUp,
  Monitor,
  Plus,
  Search,
  Trash2,
  TriangleAlert,
} from "lucide-react";

import {
  COLOR_VAL,
  FLEETS_PER_PAGE,
  isMonitorLayout,
  RUNTEXT_COLORS,
  SLIDE_COLS,
  SLIDE_ROWS_OF,
  type CardLayout,
  type DisplayLayout,
  type DisplaySubject,
  type RunTextColor,
  type SlideGrid,
} from "@universe/contracts";

import { api, isStatus } from "@/lib/api";
import { fmt, useI18n, type Dict } from "@/lib/i18n";
import {
  deviceKey,
  deviceQueryOptions,
  fleetUnitOptionsQueryOptions,
  nextWallIdQueryOptions,
  wallsKey,
  type DeviceDetail,
} from "@/lib/queries/devices";
import { fleetOptionsQueryOptions } from "@/lib/queries/fleets";
import { useDirtyGuard } from "@/lib/use-dirty-guard";
import { useNavigation } from "@/lib/use-navigation";
import { cn } from "@/lib/utils";
import {
  apiFieldErrors,
  createWallBody,
  editWallBody,
  emptyWallForm,
  firstInvalidField,
  formFromWall,
  isBuiltInWall,
  MAX_ROTATE,
  MIN_ROTATE,
  switchSubject,
  validateWall,
  wallFormChanged,
  type FieldErrors,
  type FieldKey,
  type WallContext,
  type WallFormValues,
} from "@/lib/walls-form-rules";
import { WALL_LIST_PATH, type WallScreenKind } from "@/lib/walls-url-state";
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
import { Field, FormGrid } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { PageTitle, Panel, SectionTitle } from "@/components/ui/panel";
import { SearchInput } from "@/components/ui/search-input";
import { Select } from "@/components/ui/select";
import { StateBox } from "@/components/ui/state-box";
import { useToast } from "@/components/ui/toast";

import { DisplayUnitPicker } from "./display-unit-picker";
import { moveItem, splitUnitPicks, toggleItem } from "./display-unit-picks";
import { WallFormSkeleton } from "./wall-form-skeleton";

const controlId = (key: FieldKey) => `wf-${key}`;

/** Example names, per kind: a hint at the naming convention in use. */
const NAME_PLACEHOLDER: Record<WallScreenKind, keyof Dict> = {
  att: "dspPhAtt",
  fleet: "dspPhFleet",
};

/** The menu that governs each screen's pages. */
const MENU_OF = {
  att: "display-attendance",
  fleet: "display-fleet",
} as const;

/**
 * Add or edit a wall (ADR-0015, amended 2026-12-12): the page both Display
 * Attendance and Display Fleet share, parameterised by kind.
 *
 * It is ready at first paint: the route prefetched the wall with its running
 * texts (or, adding, the suggested ID), the formations and the unit options.
 * The decisions (required fields, API refusals to fields, the bodies, unsaved
 * changes) are the pure `lib/walls-form-rules.ts`.
 */
export function WallForm({
  kind,
  id,
  returnTo,
}: {
  kind: WallScreenKind;
  /** The wall being edited; absent when adding. */
  id?: string;
  returnTo?: string;
}) {
  const { access } = useRole();
  // Presentation, not protection: the API refuses a non-manager on its own.
  if (access(MENU_OF[kind]) !== "manage") notFound();
  return id ? (
    <WallEdit kind={kind} id={id} returnTo={returnTo} />
  ) : (
    <WallAdd kind={kind} returnTo={returnTo} />
  );
}

/**
 * Two components rather than one, and the split is load-bearing: the editable
 * state is seeded from the saved wall (or the suggested ID) in a `useState`
 * initializer, so it has to exist before the form mounts (a background refetch
 * must never overwrite half-typed edits).
 */
function WallAdd({
  kind,
  returnTo,
}: {
  kind: WallScreenKind;
  returnTo?: string;
}) {
  // A failed suggestion is not worth the retry wait: the ID is typed by hand.
  const nextIdQ = useQuery({ ...nextWallIdQueryOptions(kind), retry: false });
  if (nextIdQ.isPending) return <WallFormSkeleton kind={kind} />;
  return (
    <WallFields
      kind={kind}
      nextId={nextIdQ.data?.id ?? ""}
      returnTo={returnTo}
    />
  );
}

function WallEdit({
  kind,
  id,
  returnTo,
}: {
  kind: WallScreenKind;
  id: string;
  returnTo?: string;
}) {
  const { t } = useI18n();
  const nav = useNavigation();
  const backTo = returnTo ?? WALL_LIST_PATH[kind];
  const wallQ = useQuery({ ...deviceQueryOptions(id), retry: false });

  if (wallQ.isPending) return <WallFormSkeleton kind={kind} />;
  // An unknown wall, and a wall of the other menu, are the not-found page.
  if (isStatus(wallQ.error, 404) || (wallQ.data && wallQ.data.kind !== kind))
    notFound();

  if (!wallQ.data)
    return (
      <Panel>
        <StateBox
          icon={<Search className="text-(--color-primary-bright)" />}
          title={t.dspFormLoadFail}
          body={t.efNetworkErr}
        >
          <Button
            variant="secondary"
            className="mx-auto"
            pending={nav.isPending(backTo)}
            onClick={() => nav.push(backTo)}
          >
            <ArrowLeft />
            {t.back}
          </Button>
        </StateBox>
      </Panel>
    );

  return (
    <WallFields
      key={wallQ.data.id}
      kind={kind}
      record={wallQ.data}
      returnTo={returnTo}
    />
  );
}

function WallFields({
  kind,
  record,
  nextId = "",
  returnTo,
}: {
  kind: WallScreenKind;
  /** The wall being edited, with its running texts; absent when adding. */
  record?: DeviceDetail;
  /** The suggested ID of a new wall. */
  nextId?: string;
  returnTo?: string;
}) {
  const { t } = useI18n();
  const { pushToast } = useToast();
  const queryClient = useQueryClient();
  const nav = useNavigation();
  const listPath = WALL_LIST_PATH[kind];
  const backTo = returnTo ?? listPath;

  /** What the form opened on: the blank form, or the saved wall. */
  const [initial] = React.useState<WallFormValues>(() =>
    record ? formFromWall(record) : emptyWallForm(nextId)
  );
  const [f, setF] = React.useState<WallFormValues>(initial);
  const [errors, setErrors] = React.useState<FieldErrors>({});
  const [saved, setSaved] = React.useState(false);
  const [dirtyDlg, setDirtyDlg] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [fleetQ, setFleetQ] = React.useState("");
  /* Save and Cancel and "leave anyway" all lead to `backTo`, so the hook
     cannot say which of them is the busy one: this does. */
  const [left, setLeft] = React.useState<"done" | "cancel" | "leave" | null>(
    null
  );
  const leaving = nav.isPending(backTo) ? left : null;
  /** Held from the first click to the end of the submit. */
  const submitting = React.useRef(false);

  const dirty = !saved && wallFormChanged(initial, f);
  // Closing or refreshing the tab asks first, but only while there is
  // something typed to lose, and never after a successful save.
  const unguard = useDirtyGuard(dirty);

  /* The real formations and the units a unit wall may be given: only a fleet
     wall has anything to point at. Both were prefetched by the route. */
  const fleetsQ = useQuery({
    ...fleetOptionsQueryOptions(),
    enabled: kind === "fleet",
  });
  const unitOptionsQ = useQuery({
    ...fleetUnitOptionsQueryOptions(),
    enabled: kind === "fleet",
  });
  const fleets = React.useMemo(() => fleetsQ.data ?? [], [fleetsQ.data]);

  const locked = !!record && isBuiltInWall(record.id);
  const unitWall = kind === "fleet" && f.subject === "unit";
  /* A monitor draws two or four formations at a time and pages through the
     rest, so it caps nothing: it changes what a pick's *position* means. On a
     slideshow the order is a queue; on a monitor it is the panel and the page
     the formation lands on. */
  const monitor = kind === "fleet" && !unitWall && isMonitorLayout(f.layout);
  const perPage = FLEETS_PER_PAGE[f.layout];
  const monPages = Math.max(1, Math.ceil(f.fleetIds.length / perPage));
  /* The picks a name and the save are judged by must be known first. */
  const pickersPending =
    kind === "fleet" &&
    (fleetsQ.isPending || (unitWall && unitOptionsQ.isPending));

  const ctx: WallContext = {
    kind,
    locked,
    editing: !!record,
    fleets,
    unitOptions: unitOptionsQ.data,
  };

  const visibleFleets = React.useMemo(() => {
    const needle = fleetQ.trim().toLowerCase();
    if (!needle) return fleets;
    return fleets.filter(
      (fleet) =>
        fleet.leaderCode.toLowerCase().includes(needle) ||
        fleet.workArea.toLowerCase().includes(needle)
    );
  }, [fleets, fleetQ]);

  /* The saved wall's own names for its picks: the only ones a stale pick still
     has, since Fleet Setting no longer offers it. */
  const savedUnitCodes = React.useMemo(
    () =>
      new Map(
        (record?.unitIds ?? []).map((unitId, i) => [
          unitId,
          record?.unitCodes[i] ?? "",
        ])
      ),
    [record]
  );

  /* What one turn of the wall costs. A monitor turns a page of two or four, so
     nine formations on a Monitor 4 is three turns rather than nine, and a unit
     wall turns a slide of 12 (or 18) cards. The two numbers multiply, which
     nobody works out from a seconds field alone. */
  const liveUnitCount = splitUnitPicks(f.unitIds, unitOptionsQ.data).live
    .length;
  const unitSlides = Math.max(
    1,
    Math.ceil(liveUnitCount / (SLIDE_COLS * SLIDE_ROWS_OF[f.slideGrid]))
  );
  const cycleTurns = unitWall
    ? unitSlides
    : monitor
      ? monPages
      : kind === "fleet" && f.fleetIds.length
        ? f.fleetIds.length
        : 1;
  const rotateBase = unitWall
    ? t.dspRotateHelpUnit
    : monitor
      ? t.dspMonRotateHelp
      : t.dspRotateHelp;
  const dwell = Number(f.rotate);
  const rotateHelp =
    kind === "fleet" && cycleTurns > 1 && Number.isInteger(dwell) && dwell > 0
      ? `${rotateBase} ${t.dspCycleA} ${cycleTurns * dwell} ${t.dspCycleB} ${cycleTurns} ${monitor || unitWall ? t.dspPagesWord : "fleet"}.`
      : rotateBase;

  /** A field's error goes away when that field changes. */
  function clear(...keys: FieldKey[]) {
    if (keys.some((key) => key in errors))
      setErrors((prev) => {
        const next = { ...prev };
        for (const key of keys) delete next[key];
        return next;
      });
  }

  function up(patch: Partial<WallFormValues>, ...cleared: FieldKey[]) {
    setF((prev) => ({ ...prev, ...patch }));
    clear(...cleared);
  }

  function errorText(key: FieldKey): string | undefined {
    const error = errors[key];
    if (error === undefined) return undefined;
    if (typeof error === "object") return error.message;
    switch (key) {
      case "id":
        return error === "taken" ? t.dspErrIdTaken : t.dspErrId;
      case "unitIds":
        return t.dspErrUnit;
      case "rotateSeconds":
        return t.dspErrRotate;
      default:
        return t.mdErrName;
    }
  }

  /** A disabled control ignores `focus()`, so it is not worth picking. */
  function canFocus(key: FieldKey): boolean {
    const el = document.getElementById(controlId(key)) as
      (HTMLElement & { disabled?: boolean }) | null;
    return el !== null && !el.disabled;
  }

  /** Focus the field and bring it into view. */
  function focusField(key: FieldKey) {
    const el = document.getElementById(controlId(key));
    el?.scrollIntoView({ block: "center", behavior: "smooth" });
    el?.focus({ preventScroll: true });
  }

  /**
   * One request, and never a thrown one: a request that never reaches the API
   * rejects inside Eden, and is folded into the same `error` the API's
   * refusals use, so the button always re-enables and nothing typed is lost.
   * TanStack pauses a mutation while the browser reports offline, which would
   * leave the button on "Menyimpan…"; the request is made regardless.
   */
  const save = useMutation({
    networkMode: "always",
    mutationFn: async (): Promise<{ error: unknown; name: string }> => {
      try {
        if (record) {
          const body = editWallBody(f, ctx);
          const { error } = await api.v1.devices({ id: record.id }).patch(body);
          return { error, name: body.name };
        }
        const body = createWallBody(f, ctx);
        const { error } = await api.v1.devices.post(body);
        return { error, name: body.name };
      } catch (thrown) {
        return { error: thrown, name: "" };
      }
    },
  });

  async function submit(e: React.SyntheticEvent) {
    e.preventDefault();
    if (submitting.current || pickersPending) return;
    submitting.current = true;
    setBusy(true);
    try {
      await runSubmit();
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  async function runSubmit() {
    const found = validateWall(f, ctx);
    setErrors(found);
    const first = firstInvalidField(found, canFocus);
    if (first) {
      focusField(first);
      return;
    }

    const result = await save.mutateAsync();

    if (result.error) {
      const { fieldErrors, formError } = apiFieldErrors(result.error);
      setErrors(fieldErrors);
      const refused = firstInvalidField(fieldErrors, canFocus);
      if (refused) focusField(refused);
      // A field's own message is on the field; only what belongs to no field
      // is a toast. A refused save never resets the form.
      if (formError)
        pushToast("error", t.dspSaveFail, formError.message ?? t.efNetworkErr);
      return;
    }

    // Stale, not refetched: the list is not on screen, and the page it returns
    // to reads the wall's own state afresh.
    void queryClient.invalidateQueries({ queryKey: wallsKey(kind) });
    if (record)
      void queryClient.invalidateQueries({
        queryKey: deviceKey(record.id),
        refetchType: "none",
      });
    unguard();
    setSaved(true);
    pushToast("success", record ? t.dspToastEdit : t.dspToastAdd, result.name);
    setLeft("done");
    nav.replace(backTo);
  }

  function cancel() {
    if (dirty) setDirtyDlg(true);
    else {
      setLeft("cancel");
      nav.replace(backTo);
    }
  }

  /* Appends rather than inserting in master order: the array *is* the screen's
     order (the rotation sequence, and the quadrant on a monitor), so ticking
     the most important formation first puts it first on the glass. */
  const setFleetIds = (fleetIds: string[]) => up({ fleetIds }, "fleetIds");

  const runTexts = f.runTexts;
  const setRunTexts = (next: WallFormValues["runTexts"]) =>
    up({ runTexts: next });

  const title = record ? t.dspEditT : t.dspAdd;
  const nameLabel = t[NAME_PLACEHOLDER[kind]];

  return (
    <div className="flex flex-col gap-6">
      <PageTitle title={title} sub={t.dspDlgB} />

      <form onSubmit={submit} noValidate>
        <div className="flex flex-col gap-6">
          <Panel>
            <SectionTitle>
              <Monitor />
              {record ? record.name : title}
            </SectionTitle>
            <FormGrid>
              {/* The id is the tag physically written on the TV, so it is
                  typed (the next free one suggested) rather than generated
                  behind the operator's back. */}
              <Field
                label={t.dspId}
                htmlFor={controlId("id")}
                required
                helper={t.dspIdHelp}
                error={errors.id !== undefined}
                errorMessage={errorText("id")}
              >
                <Input
                  id={controlId("id")}
                  placeholder="DSP-A01"
                  disabled={!!record}
                  value={f.id}
                  onChange={(e) => up({ id: e.target.value }, "id")}
                />
              </Field>

              {/* Everything below decides what a screen shows, and the
                  support wall's subject is decided by which screen it is.
                  Only its dwell is a real question, so the rest is absent
                  rather than shown greyed out, which would read as something
                  to unlock. */}
              {locked ? (
                <p className="col-span-full rounded-control border border-(--badge-info-border) bg-(--badge-info-fill) px-3.5 py-2.5 text-sm text-(--text-secondary)">
                  {t.dspSupportLocked}
                </p>
              ) : null}

              {/* First, because it decides which of the fields below exist: a
                  unit wall has no layout to choose and no formations to pick.
                  Switching starts the other mode's picks over, as the API
                  does. */}
              {kind === "fleet" && !locked ? (
                <Field
                  label={t.dspSubject}
                  htmlFor="wf-subject"
                  helper={
                    unitWall ? t.dspSubjectHelpUnit : t.dspSubjectHelpFleet
                  }
                >
                  <Select
                    id="wf-subject"
                    value={f.subject}
                    onChange={(e) => {
                      setF((prev) =>
                        switchSubject(prev, e.target.value as DisplaySubject)
                      );
                      clear("unitIds", "fleetIds");
                    }}
                  >
                    <option value="fleet">{t.dspSubjectFleet}</option>
                    <option value="unit">{t.dspSubjectUnit}</option>
                  </Select>
                </Field>
              ) : null}

              {/* Above the fleet picker because it changes what the picks
                  mean: on a monitor the order becomes a layout, which panel
                  and which page. Asked after the picks, that would be a
                  surprise. */}
              {kind === "fleet" && !locked && !unitWall ? (
                <Field
                  label={t.dspLayout}
                  htmlFor="wf-layout"
                  helper={
                    f.layout === "monitor-4"
                      ? t.dspLayoutHelpMon4
                      : f.layout === "monitor-2"
                        ? t.dspLayoutHelpMon2
                        : t.dspLayoutHelpSlide
                  }
                >
                  <Select
                    id="wf-layout"
                    value={f.layout}
                    onChange={(e) =>
                      up({ layout: e.target.value as DisplayLayout })
                    }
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
                  htmlFor="wf-card-layout"
                  helper={
                    f.cardLayout === "identity"
                      ? t.dspCardHelpIdentity
                      : t.dspCardHelpOverlay
                  }
                >
                  <Select
                    id="wf-card-layout"
                    value={f.cardLayout}
                    onChange={(e) =>
                      up({ cardLayout: e.target.value as CardLayout })
                    }
                  >
                    <option value="overlay">{t.dspCardOverlay}</option>
                    <option value="identity">{t.dspCardIdentity}</option>
                  </Select>
                </Field>
              ) : null}

              {/* The built-in walls and unit walls: the ones with no size
                  limit. A formation never fills a third row, and the API
                  refuses it. */}
              {locked || unitWall ? (
                <Field
                  label={t.dspSlideGrid}
                  htmlFor="wf-slide-grid"
                  helper={t.dspSlideGridHelp}
                >
                  <Select
                    id="wf-slide-grid"
                    value={f.slideGrid}
                    onChange={(e) =>
                      up({ slideGrid: e.target.value as SlideGrid })
                    }
                  >
                    <option value="6x2">{t.dspSlideGrid2}</option>
                    <option value="6x3">{t.dspSlideGrid3}</option>
                  </Select>
                </Field>
              ) : null}

              {unitWall ? (
                <div className="col-span-full">
                  <DisplayUnitPicker
                    id={controlId("unitIds")}
                    knownCodes={savedUnitCodes}
                    options={unitOptionsQ.data}
                    isPending={unitOptionsQ.isPending}
                    selected={f.unitIds}
                    onChange={(unitIds) => up({ unitIds }, "unitIds")}
                    error={errors.unitIds !== undefined}
                    errorMessage={errorText("unitIds")}
                  />
                </div>
              ) : null}

              {kind === "fleet" && !locked && !unitWall ? (
                <Field
                  className="col-span-full"
                  label={
                    <span className="flex w-full items-center gap-2">
                      <span>{t.cmFleet}</span>
                      <Badge variant={f.fleetIds.length ? "info" : "neutral"}>
                        {f.fleetIds.length} {t.dspPicked}
                      </Badge>
                      {/* Pages, because on a monitor the count alone no longer
                          says what the screen does: nine formations is three
                          turns of the wall, not nine. */}
                      {monitor && f.fleetIds.length > perPage ? (
                        <span className="text-xs font-normal text-(--text-tertiary)">
                          {monPages} {t.dspPagesWord}
                        </span>
                      ) : null}
                      {/* Empty is not "nothing": a screen nobody has scoped is
                          a control-room screen showing every formation, and
                          the label has to say so or an empty list reads as
                          broken. */}
                      {f.fleetIds.length === 0 ? (
                        <span className="text-xs font-normal text-(--text-tertiary)">
                          {t.dspFleetAllNote}
                        </span>
                      ) : null}
                      {f.fleetIds.length ? (
                        <button
                          type="button"
                          onClick={() => setFleetIds([])}
                          className="ml-auto cursor-pointer text-xs font-normal text-(--text-tertiary) hover:text-(--text-primary)"
                        >
                          {t.dspClearSel}
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() =>
                            setFleetIds(fleets.map((fleet) => fleet.id))
                          }
                          className="ml-auto cursor-pointer text-xs font-normal text-(--text-tertiary) hover:text-(--text-primary)"
                          disabled={!fleets.length}
                        >
                          {t.dspSelAll}
                        </button>
                      )}
                    </span>
                  }
                  helper={monitor ? t.dspOrderHelp : t.dspFleetHelp}
                  error={errors.fleetIds !== undefined}
                  errorMessage={errorText("fleetIds")}
                >
                  <div
                    id={controlId("fleetIds")}
                    tabIndex={-1}
                    className="flex flex-col gap-2 outline-none"
                  >
                    {fleets.length > 6 ? (
                      <SearchInput
                        className="w-full"
                        value={fleetQ}
                        onChange={(e) => setFleetQ(e.target.value)}
                        onClear={() => setFleetQ("")}
                        placeholder={t.dspFleetSearch}
                        aria-label={t.dspFleetSearch}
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
                           stops someone rebuilding a formation that is
                           there. */
                        <p className="col-span-full px-1.5 py-2 text-xs text-(--text-tertiary) italic">
                          {fleets.length ? t.dspFleetNoMatch : t.dspErrFleet}
                        </p>
                      ) : (
                        visibleFleets.map((fleet) => {
                          const pos = f.fleetIds.indexOf(fleet.id);
                          const on = pos >= 0;
                          return (
                            <div
                              key={fleet.id}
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
                                  onChange={() =>
                                    setFleetIds(
                                      toggleItem(f.fleetIds, fleet.id)
                                    )
                                  }
                                />
                                <span className="min-w-0 flex-1 truncate">
                                  {fmt(t.cmFleetCode, {
                                    code: String(fleet.leaderCode),
                                  })}
                                  <span className="text-(--text-tertiary)">
                                    {` ${fmt(t.dspFleetUnits, {
                                      area: String(fleet.workArea),
                                      n: fleet.unitIds.length + 1,
                                    })}`}
                                  </span>
                                </span>
                              </ToggleRow>
                              {/* Only on a monitor: a slideshow's order is a
                                  sequence nobody stands in front of long
                                  enough to care about, but a quadrant is a
                                  place. */}
                              {monitor && on ? (
                                <span className="flex flex-none items-center gap-0.5">
                                  <span className="w-4 text-center font-mono text-xs text-(--text-tertiary) tabular-nums">
                                    {pos + 1}
                                  </span>
                                  <IconButton
                                    type="button"
                                    aria-label={t.dspOrderUp}
                                    disabled={pos === 0}
                                    onClick={() =>
                                      setFleetIds(
                                        moveItem(f.fleetIds, fleet.id, -1)
                                      )
                                    }
                                  >
                                    <ChevronUp />
                                  </IconButton>
                                  <IconButton
                                    type="button"
                                    aria-label={t.dspOrderDown}
                                    disabled={pos === f.fleetIds.length - 1}
                                    onClick={() =>
                                      setFleetIds(
                                        moveItem(f.fleetIds, fleet.id, 1)
                                      )
                                    }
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
                className="col-span-full"
                label={
                  unitWall
                    ? t.dspRotateUnit
                    : monitor
                      ? t.dspMonRotate
                      : t.dspRotate
                }
                htmlFor={controlId("rotateSeconds")}
                helper={rotateHelp}
                error={errors.rotateSeconds !== undefined}
                errorMessage={errorText("rotateSeconds")}
              >
                <Input
                  id={controlId("rotateSeconds")}
                  type="number"
                  min={MIN_ROTATE}
                  max={MAX_ROTATE}
                  className="w-[130px] flex-none"
                  value={f.rotate}
                  onChange={(e) =>
                    up({ rotate: e.target.value }, "rotateSeconds")
                  }
                />
              </Field>

              <Field
                className="col-span-full"
                label={t.dspName}
                htmlFor={controlId("name")}
                required={kind !== "fleet"}
                error={errors.name !== undefined}
                errorMessage={errorText("name")}
              >
                <Input
                  id={controlId("name")}
                  disabled={locked}
                  placeholder={nameLabel}
                  value={f.name}
                  onChange={(e) => up({ name: e.target.value }, "name")}
                />
              </Field>

              <Field
                className="col-span-full"
                label={t.dspRuntext}
                helper={t.dspRtNote}
              >
                <div className="flex flex-col gap-2">
                  {runTexts.length === 0 ? (
                    <p className="rounded-control border border-dashed border-(--border-input) px-3 py-2.5 text-xs text-(--text-tertiary) italic">
                      {t.dspRtEmpty}
                    </p>
                  ) : (
                    runTexts.map((r, i) => (
                      <div key={i} className="flex items-center gap-2">
                        <Input
                          aria-label={`${t.dspRuntext} ${i + 1}`}
                          placeholder={t.dspRuntext}
                          value={r.text}
                          onChange={(e) =>
                            setRunTexts(
                              runTexts.map((x, j) =>
                                j === i ? { ...x, text: e.target.value } : x
                              )
                            )
                          }
                        />
                        <Select
                          wrapperClassName="w-[130px] flex-none"
                          aria-label={fmt(t.dspColorN, { n: i + 1 })}
                          value={r.color}
                          onChange={(e) =>
                            setRunTexts(
                              runTexts.map((x, j) =>
                                j === i
                                  ? {
                                      ...x,
                                      color: e.target.value as RunTextColor,
                                    }
                                  : x
                              )
                            )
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
                          type="button"
                          aria-label={t.empDel}
                          onClick={() =>
                            setRunTexts(runTexts.filter((_, j) => j !== i))
                          }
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
                    onClick={() =>
                      setRunTexts([
                        ...runTexts,
                        { text: "", color: RUNTEXT_COLORS[0] },
                      ])
                    }
                  >
                    <Plus />
                    {t.dspRtAdd}
                  </Button>
                </div>
              </Field>

              {/* Every kind of screen may sound: the timeline's stages are the
                  muster's, not one wall's. */}
              <div className="col-span-full flex flex-col gap-2">
                <ToggleRow htmlFor="wf-sound">
                  <Checkbox
                    id="wf-sound"
                    checked={f.sound}
                    onChange={(e) => up({ sound: e.target.checked })}
                  />
                  {t.dspSound}
                </ToggleRow>
                <p className="text-xs text-(--text-tertiary)">
                  {t.dspSoundHint}
                </p>
              </div>

              <div className="col-span-full">
                <ToggleRow htmlFor="wf-active">
                  <Checkbox
                    id="wf-active"
                    checked={f.active}
                    onChange={(e) => up({ active: e.target.checked })}
                  />
                  {t.stAktif}
                </ToggleRow>
              </div>
            </FormGrid>
          </Panel>

          <div className="sticky bottom-4 z-20 flex items-center justify-end gap-3 rounded-panel px-6 py-4 glass-panel">
            {dirty ? (
              <span className="mr-auto inline-flex items-center gap-1.5 text-xs text-(--text-tertiary)">
                <span className="size-[7px] rounded-full bg-(--color-warning)" />
                {t.efUnsaved}
              </span>
            ) : null}
            <Button
              type="button"
              variant="ghost"
              disabled={busy}
              pending={leaving === "cancel"}
              onClick={cancel}
            >
              {t.btnCancel}
            </Button>
            <Button
              type="submit"
              disabled={busy || pickersPending}
              pending={leaving === "done"}
            >
              {busy ? t.efSaving : record ? t.efSaveEdit : t.dspSaveAdd}
            </Button>
          </div>
        </div>
      </form>

      <Dialog
        open={dirtyDlg}
        onClose={() => setDirtyDlg(false)}
        labelledBy="dirty-t"
      >
        <DialogIcon variant="warning">
          <TriangleAlert />
        </DialogIcon>
        <DialogTitle id="dirty-t">{t.dirtyTitle}</DialogTitle>
        <DialogBody>{t.dirtyBody}</DialogBody>
        <DialogActions>
          <Button variant="ghost" onClick={() => setDirtyDlg(false)}>
            {t.dirtyStay}
          </Button>
          <Button
            variant="destructive"
            pending={leaving === "leave"}
            onClick={() => {
              unguard();
              setLeft("leave");
              nav.replace(backTo);
            }}
          >
            {t.dirtyLeave}
          </Button>
        </DialogActions>
      </Dialog>
    </div>
  );
}
