"use client";

import * as React from "react";
import { notFound } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Copy, Search, TriangleAlert, Truck, X } from "lucide-react";

import { FLEET_MAX_UNITS, FLEET_MIN_UNITS } from "@universe/contracts";

import { api, isStatus } from "@/lib/api";
import {
  apiFieldErrors,
  EMPTY_FLEET_FORM,
  firstInvalidFleetField,
  fleetBody,
  fleetFormOf,
  rideGroups,
  rideUnitIds,
  unitsHeldElsewhere,
  unitTypeLabel,
  validateFleet,
  withLeaderRide,
  type FleetFieldErrors,
  type FleetFieldKey,
  type FleetFormValues,
} from "@/lib/fleets-form-rules";
import { FLEETS_PATH } from "@/lib/fleets-url-state";
import { fmt, useI18n } from "@/lib/i18n";
import {
  fleetOptionsQueryOptions,
  fleetQueryOptions,
  fleetsKey,
  type FleetRow,
} from "@/lib/queries/fleets";
import { unitOptionsQueryOptions, type UnitOption } from "@/lib/queries/units";
import { useDirtyGuard } from "@/lib/use-dirty-guard";
import { useNavigation } from "@/lib/use-navigation";
import { useRole } from "@/components/providers/role-context";
import { AsyncSelect } from "@/components/ui/async-select";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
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

import { FleetFormSkeleton } from "./fleet-form-skeleton";

/**
 * Add and edit a formation on a page of its own (ADR-0015).
 *
 * **Any unit may lead** (owner, 2026-09-04): the yard runs formations led by a
 * road unit and by a dump truck, so both pickers offer the whole register,
 * minus what another formation holds. Rides are per unit, not per formation:
 * two units of one formation legitimately ride different vehicles, and
 * "samakan semua" covers the ordinary case where they do not.
 *
 * The decisions (required fields and bounds, what the pickers leave out, what
 * is sent, API errors to fields) are the pure `lib/fleets-form-rules.ts`.
 */

const controlId = (key: FleetFieldKey) =>
  key.startsWith("ride:") ? `fl-ride-${key.slice(5)}` : `fl-${key}`;

export function FleetForm({
  id,
  returnTo,
}: {
  /** The formation being edited; absent when adding. */
  id?: string;
  /** Where to go back to, already made safe by the route. */
  returnTo?: string;
}) {
  const { access } = useRole();
  // Presentation, not protection: the API refuses a non-manager on its own.
  if (access("fleet-setting") !== "manage") notFound();
  return <FleetFormData id={id} returnTo={returnTo ?? FLEETS_PATH} />;
}

/**
 * Holds the form back until everything it paints from is here, so its state is
 * seeded once from the saved formation and a background refetch never
 * overwrites half-typed edits. Pending only when the route's prefetch did not
 * land.
 */
function FleetFormData({ id, returnTo }: { id?: string; returnTo: string }) {
  const { t } = useI18n();
  const nav = useNavigation();
  const unitsQ = useQuery(unitOptionsQueryOptions());
  const formationsQ = useQuery(fleetOptionsQueryOptions());
  const fleetQ = useQuery({
    ...fleetQueryOptions(id ?? ""),
    enabled: Boolean(id),
    retry: false,
  });

  if (unitsQ.isPending || formationsQ.isPending || (id && fleetQ.isPending))
    return <FleetFormSkeleton />;
  // A disbanded formation is the not-found page. Only while there is nothing to
  // show: one disbanded under an open form is refused by the save instead.
  if (id && !fleetQ.data && isStatus(fleetQ.error, 404)) notFound();

  if (!unitsQ.data || !formationsQ.data || (id && !fleetQ.data))
    return (
      <Panel>
        <StateBox
          icon={<Search className="text-(--color-primary-bright)" />}
          title={t.flLoadFail}
          body={t.efNetworkErr}
        >
          <Button
            variant="secondary"
            className="mx-auto"
            pending={nav.isPending(returnTo)}
            onClick={() => nav.replace(returnTo)}
          >
            <ArrowLeft />
            {t.back}
          </Button>
        </StateBox>
      </Panel>
    );

  return (
    <FleetFields
      key={id ?? "new"}
      record={fleetQ.data}
      units={unitsQ.data}
      held={unitsHeldElsewhere(formationsQ.data, id)}
      returnTo={returnTo}
    />
  );
}

/** Codes by unit id for what the record holds, retired units included. */
const recordCodes = (record: FleetRow): [string, string][] =>
  [
    [record.leaderUnitId, record.leaderCode],
    [record.leaderTransportUnitId, record.leaderTransportCode],
    ...record.units.flatMap((u) => [
      [u.id, u.code],
      [u.transportUnitId, u.transportCode],
    ]),
  ].filter((pair): pair is [string, string] => !!pair[0] && !!pair[1]);

function FleetFields({
  record,
  units,
  held,
  returnTo,
}: {
  record?: FleetRow;
  units: UnitOption[];
  /** The units other formations hold. */
  held: ReadonlySet<string>;
  returnTo: string;
}) {
  const { t } = useI18n();
  const { pushToast } = useToast();
  const queryClient = useQueryClient();
  const nav = useNavigation();

  const [f, setF] = React.useState<FleetFormValues>(() =>
    record ? fleetFormOf(record) : EMPTY_FLEET_FORM
  );
  const [errors, setErrors] = React.useState<FleetFieldErrors>({});
  const [unitQ, setUnitQ] = React.useState("");
  const [dirty, setDirty] = React.useState(false);
  const [dirtyDlg, setDirtyDlg] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  /* Save, cancel and "leave anyway" all lead to `returnTo`, so the hook cannot
     say which of them is the busy one: this does. */
  const [left, setLeft] = React.useState<"save" | "cancel" | "leave" | null>(
    null
  );
  const leaving = nav.isPending(returnTo) ? left : null;
  /** Held from the first click to the end of the submit. */
  const submitting = React.useRef(false);

  // Closing or refreshing the tab asks first, but only while there is
  // something to lose; `unguard` takes the listener off before a save navigates.
  const unguard = useDirtyGuard(dirty);

  const codeOf = new Map([
    ...(record ? recordCodes(record) : []),
    ...units.map((u) => [u.id, u.code] as const),
  ]);
  const typeOf = new Map(units.map((u) => [u.id, unitTypeLabel(u)]));
  const offered = units
    .filter((u) => !held.has(u.id))
    .sort((a, b) => a.code.localeCompare(b.code));
  const needle = unitQ.trim().toUpperCase();
  const listed = offered.filter((u) => u.code.toUpperCase().includes(needle));
  const groups = rideGroups(units);
  const rideable = new Set(groups.flatMap((g) => g.units.map((u) => u.id)));
  const riders = rideUnitIds(f);

  /** Every change marks the form dirty and clears the changed fields' errors. */
  function change(next: FleetFormValues, ...cleared: FleetFieldKey[]) {
    setF(next);
    setDirty(true);
    setErrors((prev) => {
      const rest = { ...prev };
      for (const key of cleared) delete rest[key];
      return rest;
    });
  }

  function toggleUnit(id: string) {
    // Unticking the leader also answers "a leader cannot be its own member".
    const cleared: FleetFieldKey[] =
      id === f.leaderUnitId ? ["units", "leader"] : ["units"];
    if (f.unitIds.includes(id))
      change(
        { ...f, unitIds: f.unitIds.filter((other) => other !== id) },
        ...cleared
      );
    else if (f.unitIds.length >= FLEET_MAX_UNITS)
      setErrors((prev) => ({ ...prev, units: "tooMany" }));
    else change({ ...f, unitIds: [...f.unitIds, id] }, ...cleared);
  }

  function errorText(key: FleetFieldKey): string | undefined {
    const error = errors[key];
    if (error === undefined) return undefined;
    if (typeof error === "object") return error.message;
    if (error === "taken")
      return key === "leader" ? t.flErrLeaderTaken : t.flErrUnitTaken;
    if (error === "tooFew") return fmt(t.flErrMin, { min: FLEET_MIN_UNITS });
    /* Filled from the contract rather than written into the sentence, so the
       message cannot drift from the bound the API enforces. */
    if (error === "tooMany")
      return fmt(t.flErrMax, {
        max: FLEET_MAX_UNITS,
        total: FLEET_MAX_UNITS + 1,
      });
    return key === "leader" ? t.flErrLeader : t.flErrLoc;
  }

  /** A disabled control ignores `focus()`, so it is not worth picking. */
  function canFocus(key: FleetFieldKey): boolean {
    const el = document.getElementById(controlId(key)) as
      (HTMLElement & { disabled?: boolean }) | null;
    return el !== null && !el.disabled;
  }

  /** Focus the first wrong field and bring it into view. */
  function focusFirst(found: FleetFieldErrors): boolean {
    const key = firstInvalidFleetField(found, riders, canFocus);
    if (!key) return false;
    const el = document.getElementById(controlId(key));
    el?.scrollIntoView({ block: "center", behavior: "smooth" });
    el?.focus({ preventScroll: true });
    return true;
  }

  /**
   * One request, and never a thrown one. A request that never reaches the API
   * rejects inside Eden; it is folded into the same `error` the API's refusals
   * use, so the button always re-enables and nothing typed is lost.
   */
  const save = useMutation({
    // TanStack pauses a mutation while the browser reports offline, which
    // would leave the button on "Menyimpan…"; the request is made regardless.
    networkMode: "always",
    mutationFn: async (body: ReturnType<typeof fleetBody>) => {
      try {
        return record
          ? await api.v1.fleets({ id: record.id }).patch(body)
          : await api.v1.fleets.post(body);
      } catch (thrown) {
        return { data: null, error: thrown };
      }
    },
  });

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    // Saved and on its way out: a second save (Enter in a field) would be
    // refused for the units the first one took.
    if (submitting.current || leaving === "save") return;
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
    const found = validateFleet(f);
    setErrors(found);
    if (focusFirst(found)) return;

    const result = await save.mutateAsync(fleetBody(f));
    if (result.error || !result.data) {
      const { fieldErrors, formError } = apiFieldErrors(result.error);
      setErrors(fieldErrors);
      focusFirst(fieldErrors);
      // A field's own message is on the field; only what belongs to no field
      // is a toast. A refused save never resets the form.
      if (formError)
        pushToast(
          "error",
          record ? t.flEditT : t.flAdd,
          formError.message ?? t.efNetworkErr
        );
      return;
    }

    setDirty(false);
    unguard();
    // Marked stale, not refetched: this page is being left, and a refetch here
    // would show the new formation's own units as held elsewhere. The list, its
    // fixed entries and the selection list are read again where they are shown.
    await queryClient.invalidateQueries({
      queryKey: fleetsKey,
      refetchType: "none",
    });
    pushToast(
      "success",
      record ? t.flToastEdit : t.flToastAdd,
      result.data.leaderCode
    );
    setLeft("save");
    nav.replace(returnTo);
  }

  function cancel() {
    if (dirty) setDirtyDlg(true);
    else {
      setLeft("cancel");
      nav.replace(returnTo);
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <PageTitle
        title={record ? `${t.flEditT} ${record.leaderCode}` : t.flAdd}
        sub={t.flDlgB}
      />

      <form onSubmit={submit} noValidate>
        <div className="flex flex-col gap-6">
          <Panel>
            <SectionTitle>
              <Truck />
              {t.navFleetSetting}
            </SectionTitle>
            <FormGrid>
              <Field
                label={t.flLeader}
                htmlFor={controlId("leader")}
                required
                error={errors.leader !== undefined}
                errorMessage={errorText("leader")}
              >
                <AsyncSelect
                  id={controlId("leader")}
                  value={f.leaderUnitId}
                  valueLabel={codeOf.get(f.leaderUnitId)}
                  placeholder={t.flLeaderPh}
                  searchPlaceholder={t.flUnitSearchPh}
                  options={offered.map((u) => ({
                    value: u.id,
                    label: u.code,
                    sub: unitTypeLabel(u),
                  }))}
                  onChange={(o) =>
                    change({ ...f, leaderUnitId: o?.value ?? "" }, "leader")
                  }
                />
              </Field>
              <Field
                label={t.flLoc}
                htmlFor={controlId("workArea")}
                required
                error={errors.workArea !== undefined}
                errorMessage={errorText("workArea")}
              >
                {/* Typed, not picked: pits open and close within days, so a
                    master list of them would be mostly dead rows. Nothing keeps
                    the spelling uniform — that is the trade. */}
                <Input
                  id={controlId("workArea")}
                  value={f.workArea}
                  onChange={(e) =>
                    change({ ...f, workArea: e.target.value }, "workArea")
                  }
                  placeholder={t.flLocPh}
                  maxLength={120}
                  autoComplete="off"
                />
              </Field>

              <Field
                className="col-span-full"
                label={`${t.flUnits} · ${f.unitIds.length}/${FLEET_MAX_UNITS}`}
                htmlFor={controlId("units")}
                required
                helper={t.flUnitsHelp}
                error={errors.units !== undefined}
                errorMessage={errorText("units")}
              >
                <div className="flex flex-col gap-2">
                  {f.unitIds.length ? (
                    <div className="flex flex-wrap gap-1.5">
                      {f.unitIds.map((id) => (
                        <button
                          type="button"
                          key={id}
                          onClick={() => toggleUnit(id)}
                          aria-label={`${t.empDel} ${codeOf.get(id)}`}
                          className="flex cursor-pointer items-center gap-1 rounded-chip border border-(--badge-info-border) bg-(--badge-info-fill) px-2 py-1 font-mono text-xs font-semibold text-primary-bright hover:border-(--badge-danger-border) hover:text-danger-text"
                        >
                          {codeOf.get(id)}
                          <X className="size-3" />
                        </button>
                      ))}
                    </div>
                  ) : null}
                  <SearchInput
                    id={controlId("units")}
                    placeholder={t.flUnitSearchPh}
                    value={unitQ}
                    onChange={(e) => setUnitQ(e.target.value)}
                    // Enter in the search narrows the list; it does not save.
                    onKeyDown={(e) => {
                      if (e.key === "Enter") e.preventDefault();
                    }}
                  />
                  <div className="max-h-56 overflow-y-auto rounded-control border border-(--divider) bg-(--fill-subtle) p-1.5">
                    {listed.length ? (
                      listed.map((u) => (
                        <label
                          key={u.id}
                          className="flex cursor-pointer items-center gap-2.5 rounded-lg px-2 py-1.5 hover:bg-(--fill-hover)"
                        >
                          <Checkbox
                            checked={f.unitIds.includes(u.id)}
                            onChange={() => toggleUnit(u.id)}
                          />
                          <span className="font-mono text-sm font-semibold">
                            {u.code}
                          </span>
                          <span className="text-xs text-(--text-tertiary)">
                            {unitTypeLabel(u)}
                          </span>
                        </label>
                      ))
                    ) : (
                      <p className="px-2 py-1.5 text-xs text-(--text-tertiary)">
                        {t.noResTitle}
                      </p>
                    )}
                  </div>
                </div>
              </Field>

              <Field className="col-span-full" label={t.flBus}>
                <div className="flex flex-col gap-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs text-(--text-tertiary)">
                      {t.flBusPerUnit}
                    </span>
                    {/* The ordinary case, in one click: most formations ride
                        one vehicle, and setting it once per unit would be the
                        price of supporting the case where they do not. */}
                    <Button
                      type="button"
                      variant="secondary"
                      className="h-8 px-3 text-xs"
                      disabled={!f.leaderUnitId}
                      onClick={() =>
                        change(
                          withLeaderRide(f),
                          ...riders.map((id) => `ride:${id}` as const)
                        )
                      }
                    >
                      <Copy />
                      {t.flBusSameAll}
                    </Button>
                  </div>
                  {riders.length ? (
                    <div className="rounded-control border border-(--divider) bg-(--fill-subtle) p-1.5">
                      {riders.map((id) => {
                        const ride = f.rides[id] ?? "";
                        const key: FleetFieldKey = `ride:${id}`;
                        return (
                          <Field
                            key={id}
                            className="gap-1 px-2 py-1.5"
                            error={errors[key] !== undefined}
                            errorMessage={errorText(key)}
                          >
                            <div className="flex items-center gap-3 max-sm:flex-wrap">
                              <span className="w-[120px] shrink-0 font-mono text-sm font-semibold">
                                {codeOf.get(id)}
                              </span>
                              {id === f.leaderUnitId ? (
                                <Badge variant="info">{t.flLeaderTag}</Badge>
                              ) : null}
                              <span className="min-w-0 flex-1 truncate text-xs text-(--text-tertiary)">
                                {typeOf.get(id) ?? "—"}
                              </span>
                              <Select
                                id={controlId(key)}
                                aria-label={`${t.flBus} · ${codeOf.get(id)}`}
                                wrapperClassName="w-[220px] shrink-0 max-sm:w-full"
                                className="h-9"
                                value={ride}
                                onChange={(e) =>
                                  change(
                                    {
                                      ...f,
                                      rides: {
                                        ...f.rides,
                                        [id]: e.target.value,
                                      },
                                    },
                                    key
                                  )
                                }
                              >
                                <option value="">
                                  {groups.length
                                    ? t.flNoTransport
                                    : t.flNoBusYet}
                                </option>
                                {/* A ride the formation holds that is no longer
                                    offered keeps its code. */}
                                {ride && !rideable.has(ride) ? (
                                  <option value={ride}>
                                    {codeOf.get(ride)}
                                  </option>
                                ) : null}
                                {groups.map((g) => (
                                  <optgroup key={g.name} label={g.name}>
                                    {g.units.map((u) => (
                                      <option key={u.id} value={u.id}>
                                        {u.code}
                                      </option>
                                    ))}
                                  </optgroup>
                                ))}
                              </Select>
                            </div>
                          </Field>
                        );
                      })}
                    </div>
                  ) : null}
                </div>
              </Field>
            </FormGrid>
            <ToggleRow className="mt-4" htmlFor={controlId("active")}>
              <Checkbox
                id={controlId("active")}
                checked={f.active}
                onChange={(e) =>
                  change({ ...f, active: e.target.checked }, "active")
                }
              />
              {t.stAktif}
            </ToggleRow>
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
              pending={leaving === "cancel"}
              onClick={cancel}
            >
              {t.btnCancel}
            </Button>
            <Button
              type="submit"
              disabled={busy}
              pending={!busy && leaving === "save"}
            >
              {busy ? t.efSaving : record ? t.udbSaveEdit : t.flSaveAdd}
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
              nav.replace(returnTo);
            }}
          >
            {t.dirtyLeave}
          </Button>
        </DialogActions>
      </Dialog>
    </div>
  );
}
