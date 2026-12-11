"use client";

import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Search, TriangleAlert, Truck } from "lucide-react";

import type { MasterKind } from "@universe/contracts";

import { api } from "@/lib/api";
import { pickerOptions } from "@/lib/employees-form-rules";
import { useI18n, type Dict } from "@/lib/i18n";
import { fmt } from "@/lib/i18n/fmt";
import { masterOptionsQueryOptions } from "@/lib/queries/master";
import { unitKey, unitQueryOptions, type UnitRow } from "@/lib/queries/units";
import {
  apiFieldErrors,
  EMPTY_UNIT_FORM,
  firstInvalidField,
  nextUnitForm,
  validateFields,
  type FieldErrors,
  type FieldKey,
  type UnitFormValues,
} from "@/lib/units-form-rules";
import { UNIT_REGISTER_PATH } from "@/lib/units-url-state";
import { useDirtyGuard } from "@/lib/use-dirty-guard";
import { useNavigation } from "@/lib/use-navigation";
import { AsyncSelect } from "@/components/ui/async-select";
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
import { Skeleton } from "@/components/ui/skeleton";
import { StateBox } from "@/components/ui/state-box";
import { useToast } from "@/components/ui/toast";

/**
 * Add and edit a unit (ADR-0015).
 *
 * Every catalogue picker is the searchable select over its selection list
 * (`masterOptionsQueryOptions(kind)`, active entries only, prefetched by the
 * route), so a retired entry stops being offered while the unit holding it
 * still shows it as its label: deactivating hides from selection, never
 * invalidates a reference. What is submitted is catalogue **ids**, never names.
 * The decisions (required fields, API errors to fields, the next-unit reset)
 * are the pure `lib/units-form-rules.ts`.
 */

type PickerField = Extract<
  FieldKey,
  "classId" | "typeId" | "modelId" | "brandId" | "simperCodeId" | "departmentId"
>;

const PICKERS = [
  { key: "classId", kind: "kelas-unit", label: "unClass" },
  { key: "typeId", kind: "jenis-unit", label: "unType" },
  { key: "modelId", kind: "model-unit", label: "unModel" },
  { key: "brandId", kind: "merk-unit", label: "unBrand" },
  // The qualification catalogue, not the permit-type one (design D4): this is
  // what the allocation engine matches a spare's skills against.
  { key: "simperCodeId", kind: "kode-simper", label: "unSimperCodeForm" },
  // Optional: a unit no department owns is a company-wide asset. Blank says so.
  { key: "departmentId", kind: "departemen", label: "thDept" },
] as const satisfies readonly {
  key: PickerField;
  kind: MasterKind;
  label: keyof Dict;
}[];

const REQUIRED_PICKERS: ReadonlySet<FieldKey> = new Set([
  "classId",
  "typeId",
  "modelId",
  "brandId",
]);

const controlId = (key: FieldKey) => `uf-${key}`;

/** The record's values as the form holds them. */
const valuesOf = (record: UnitRow): UnitFormValues => ({
  code: record.code,
  classId: record.classId,
  typeId: record.typeId,
  modelId: record.modelId,
  brandId: record.brandId,
  simperCodeId: record.simperCodeId ?? "",
  departmentId: record.departmentId ?? "",
  serial: record.serial,
  engineBrand: record.engineBrand,
  description: record.description,
  ftw: record.ftw,
  active: record.active,
});

/** The entry the unit already holds for a picker, which may have been retired. */
const heldOf = (
  record: UnitRow | null,
  key: PickerField
): { id: string; name: string } | null => {
  if (!record) return null;
  switch (key) {
    case "classId":
      return { id: record.classId, name: record.className };
    case "typeId":
      return { id: record.typeId, name: record.typeName };
    case "modelId":
      return { id: record.modelId, name: record.modelName };
    case "brandId":
      return { id: record.brandId, name: record.brandName };
    case "simperCodeId":
      return record.simperCodeId
        ? { id: record.simperCodeId, name: record.simperCodeName ?? "" }
        : null;
    case "departmentId":
      return record.departmentId
        ? { id: record.departmentId, name: record.departmentName ?? "" }
        : null;
  }
};

export function UnitForm({
  code,
  returnTo,
}: {
  code?: string;
  /** Where to go back to, already made safe by the route. */
  returnTo?: string;
}) {
  const { t } = useI18n();
  const nav = useNavigation();
  const unitQ = useQuery({
    ...unitQueryOptions(code ?? ""),
    enabled: Boolean(code),
  });

  // Only reached when the route's prefetch did not land.
  if (code && unitQ.isPending)
    return (
      <Panel>
        <Skeleton className="h-24" />
      </Panel>
    );

  if (code && !unitQ.data)
    return (
      <Panel>
        <StateBox
          icon={<Search className="text-(--color-primary-bright)" />}
          title={t.noResTitle}
          body={code}
        >
          <Button
            variant="secondary"
            className="mx-auto"
            pending={nav.isPending(returnTo ?? UNIT_REGISTER_PATH)}
            onClick={() => nav.replace(returnTo ?? UNIT_REGISTER_PATH)}
          >
            <ArrowLeft />
            {t.back}
          </Button>
        </StateBox>
      </Panel>
    );

  const record = unitQ.data ?? null;
  // Remounted if the identity underneath changes: React's own answer to
  // "reset all state when the input record is a different one".
  return (
    <UnitFields key={record?.id ?? "new"} record={record} returnTo={returnTo} />
  );
}

function UnitFields({
  record,
  returnTo,
}: {
  record: UnitRow | null;
  returnTo?: string;
}) {
  const { t } = useI18n();
  const { pushToast } = useToast();
  const queryClient = useQueryClient();
  const nav = useNavigation();
  const backTo = returnTo ?? UNIT_REGISTER_PATH;

  // Active only: these are selection lists, not management screens.
  const options = {
    classId: useQuery(masterOptionsQueryOptions("kelas-unit")).data ?? [],
    typeId: useQuery(masterOptionsQueryOptions("jenis-unit")).data ?? [],
    modelId: useQuery(masterOptionsQueryOptions("model-unit")).data ?? [],
    brandId: useQuery(masterOptionsQueryOptions("merk-unit")).data ?? [],
    simperCodeId: useQuery(masterOptionsQueryOptions("kode-simper")).data ?? [],
    departmentId: useQuery(masterOptionsQueryOptions("departemen")).data ?? [],
  };

  const [f, setF] = React.useState<UnitFormValues>(() =>
    record ? valuesOf(record) : EMPTY_UNIT_FORM
  );
  const [errors, setErrors] = React.useState<FieldErrors>({});
  const [dirty, setDirty] = React.useState(false);
  const [dirtyDlg, setDirtyDlg] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  /* Save, cancel and "leave anyway" all lead to `backTo`, so the hook cannot
     say which of them is the busy one: this does. */
  const [left, setLeft] = React.useState<"save" | "cancel" | "leave" | null>(
    null
  );
  const leaving = nav.isPending(backTo) ? left : null;
  /** Held from the first click to the end of the submit. */
  const submitting = React.useRef(false);

  // Closing or refreshing the tab asks first, but only while there is
  // something to lose; `unguard` takes the listener off before a save navigates.
  const unguard = useDirtyGuard(dirty);

  /** A field's error goes away when that field changes. */
  function up<K extends keyof UnitFormValues>(
    key: K,
    value: UnitFormValues[K]
  ) {
    setF((prev) => ({ ...prev, [key]: value }));
    setDirty(true);
    if (key in errors)
      setErrors((prev) => {
        const next = { ...prev };
        delete next[key as FieldKey];
        return next;
      });
  }

  function errorText(key: FieldKey): string | undefined {
    const error = errors[key];
    if (error === undefined) return undefined;
    if (typeof error === "object") return error.message;
    if (key === "code")
      return error === "taken" ? t.udbErrCodeTaken : t.udbErrCodeReq;
    return t.udbErrType;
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
   * One request, and never a thrown one. A request that never reaches the API
   * rejects inside Eden; it is folded into the same `error` the API's refusals
   * use, so the button always re-enables and nothing typed is lost.
   */
  const save = useMutation({
    // TanStack pauses a mutation while the browser reports offline, which
    // would leave the button on "Menyimpan…"; the request is made regardless.
    networkMode: "always",
    mutationFn: async (body: {
      code: string;
      classId: string;
      typeId: string;
      modelId: string;
      brandId: string;
      // Empty is a real state for both, sent as null rather than omitted so an
      // edit can clear what an earlier one set.
      simperCodeId: string | null;
      departmentId: string | null;
      serial: string;
      engineBrand: string;
      description: string;
      ftw: boolean;
      active: boolean;
    }) => {
      try {
        return record
          ? await api.v1.units({ code: record.code }).patch(body)
          : await api.v1.units.post(body);
      } catch (thrown) {
        return { data: null, error: thrown };
      }
    },
  });

  async function submit(e: React.SyntheticEvent | null, again = false) {
    e?.preventDefault();
    // Saved and on its way out: a second save (Enter in a field) would create
    // the unit twice.
    if (submitting.current || leaving === "save") return;
    submitting.current = true;
    setBusy(true);
    try {
      await runSubmit(again);
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  async function runSubmit(again: boolean) {
    const found = validateFields(f);
    setErrors(found);
    const first = firstInvalidField(found, canFocus);
    if (first) {
      focusField(first);
      return;
    }

    const result = await save.mutateAsync({
      code: f.code.trim().toUpperCase(),
      classId: f.classId,
      typeId: f.typeId,
      modelId: f.modelId,
      brandId: f.brandId,
      simperCodeId: f.simperCodeId || null,
      departmentId: f.departmentId || null,
      serial: f.serial,
      engineBrand: f.engineBrand,
      description: f.description,
      ftw: f.ftw,
      active: f.active,
    });

    if (result.error || !result.data) {
      const { fieldErrors, formError } = apiFieldErrors(result.error);
      setErrors(fieldErrors);
      const refused = firstInvalidField(fieldErrors, canFocus);
      if (refused) focusField(refused);
      // A field's own message is on the field; only what belongs to no field
      // is a toast. A refused save never resets the form.
      if (formError)
        pushToast(
          "error",
          record ? t.udbEditToastT : t.udbToastT,
          formError.message ?? t.efNetworkErr
        );
      return;
    }

    const saved = result.data;
    setDirty(false);
    unguard();

    // The affected queries, not the route: a refresh would re-render the whole
    // tree to pick up one record.
    await queryClient.invalidateQueries({ queryKey: ["units"] });
    await queryClient.invalidateQueries({ queryKey: unitKey(saved.code) });
    // A renamed unit's old code no longer exists: refetching it while this form
    // is still mounted would 404 (and retry), so only mark it stale.
    if (record && record.code !== saved.code)
      await queryClient.invalidateQueries({
        queryKey: unitKey(record.code),
        refetchType: "none",
      });

    pushToast(
      "success",
      record ? t.udbEditToastT : t.udbToastT,
      `${saved.code} · ${saved.modelName} · ${saved.brandName}`
    );
    if (again && !record) startNext();
    else {
      setLeft("save");
      nav.replace(backTo);
    }
  }

  /** "Simpan & tambah lagi": the next unit of the batch, on the same page. */
  function startNext() {
    // `dirty` stays as it is (off after a save): the kept values are the
    // batch's defaults, not typing to lose, so the guard waits for the user.
    setF((prev) => nextUnitForm(prev));
    setErrors({});
    focusField("code");
  }

  function cancel() {
    if (dirty) setDirtyDlg(true);
    else {
      setLeft("cancel");
      nav.replace(backTo);
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <PageTitle
        title={record ? fmt(t.udbEditRowT, { code: record.code }) : t.udbAdd}
        sub={record ? t.udbEditB : t.udbAddB}
      />

      <form onSubmit={submit} noValidate>
        <div className="flex flex-col gap-6">
          <Panel>
            <SectionTitle>
              <Truck />
              {t.navUnitDb}
            </SectionTitle>
            <FormGrid>
              <Field
                label={t.thUnitCode}
                htmlFor={controlId("code")}
                required
                error={errors.code !== undefined}
                errorMessage={errorText("code")}
              >
                <Input
                  id={controlId("code")}
                  className="font-mono"
                  value={f.code}
                  onChange={(e) => up("code", e.target.value)}
                />
              </Field>

              {PICKERS.map(({ key, label }) => {
                const required = REQUIRED_PICKERS.has(key);
                const blankLabel = key === "departmentId" ? t.udbGlobal : "—";
                return (
                  <Field
                    key={key}
                    label={t[label]}
                    htmlFor={controlId(key)}
                    required={required}
                    error={errors[key] !== undefined}
                    errorMessage={errorText(key)}
                  >
                    <AsyncSelect
                      id={controlId(key)}
                      value={f[key]}
                      {...pickerOptions(
                        options[key],
                        f[key],
                        heldOf(record, key)
                      )}
                      // An optional reference needs its blank to say what blank
                      // means: on a department it is a company-wide asset.
                      placeholder={required ? undefined : blankLabel}
                      clearLabel={required ? undefined : blankLabel}
                      onChange={(o) => up(key, o?.value ?? "")}
                    />
                  </Field>
                );
              })}

              <Field label={t.unSerial} htmlFor={controlId("serial")}>
                <Input
                  id={controlId("serial")}
                  className="font-mono"
                  value={f.serial}
                  onChange={(e) => up("serial", e.target.value)}
                />
              </Field>
              <Field label={t.unEngine} htmlFor={controlId("engineBrand")}>
                <Input
                  id={controlId("engineBrand")}
                  value={f.engineBrand}
                  onChange={(e) => up("engineBrand", e.target.value)}
                />
              </Field>
              <Field label={t.unDesc} htmlFor={controlId("description")}>
                <Input
                  id={controlId("description")}
                  value={f.description}
                  onChange={(e) => up("description", e.target.value)}
                />
              </Field>
            </FormGrid>
            <ToggleRow className="mt-4" htmlFor="uf-ftw">
              <Checkbox
                id="uf-ftw"
                checked={f.ftw}
                onChange={(e) => up("ftw", e.target.checked)}
              />
              {t.cmFtw}
            </ToggleRow>
            <ToggleRow className="mt-2" htmlFor="uf-active">
              <Checkbox
                id="uf-active"
                checked={f.active}
                onChange={(e) => up("active", e.target.checked)}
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
            {record ? null : (
              <Button
                type="button"
                variant="secondary"
                disabled={busy || leaving === "save"}
                onClick={() => void submit(null, true)}
              >
                {t.efSaveAddAgain}
              </Button>
            )}
            <Button
              type="submit"
              disabled={busy}
              pending={!busy && leaving === "save"}
            >
              {busy ? t.efSaving : record ? t.udbSaveEdit : t.udbAddDo}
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
