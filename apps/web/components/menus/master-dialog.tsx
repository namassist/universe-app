"use client";

import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Rows3 } from "lucide-react";

import {
  UNIT_KIND_LABELS,
  UNIT_KINDS,
  type MasterKind,
  type UnitKind,
} from "@universe/contracts";

import { api } from "@/lib/api";
import { pickerOptions } from "@/lib/employees-form-rules";
import { menuLabel, useI18n } from "@/lib/i18n";
import {
  apiFieldErrors,
  firstInvalidField,
  formFieldsFor,
  validateEntry,
  type EntryErrors,
  type EntryField,
} from "@/lib/master-form-rules";
import {
  masterOptionsQueryOptions,
  masterQueryOptions,
  recordCode,
  recordDescription,
  recordFleetAllocation,
  recordParentId,
  recordUnitKind,
  type MasterRecord,
} from "@/lib/queries/master";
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
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { useToast } from "@/components/ui/toast";

/** Which catalogue owns which; the owner is chosen on add and never moved. */
const PARENT_OF_KIND: Partial<
  Record<MasterKind, { kind: MasterKind; field: "companyId" | "departmentId" }>
> = {
  departemen: { kind: "perusahaan", field: "companyId" },
  jabatan: { kind: "departemen", field: "departmentId" },
};

const CONTROL_ID = (key: EntryField) => `md-f-${key}`;

type Values = {
  name: string;
  description: string;
  code: string;
  parent: string;
  fleet: boolean;
  unitKind: UnitKind;
  active: boolean;
};

const blank = (parent: string): Values => ({
  name: "",
  description: "",
  code: "",
  parent,
  fleet: false,
  unitKind: "other",
  active: true,
});

const valuesOf = (r: MasterRecord): Values => ({
  name: r.name,
  description: recordDescription(r),
  code: recordCode(r),
  parent: recordParentId(r),
  fleet: recordFleetAllocation(r),
  unitKind: recordUnitKind(r),
  active: r.active,
});

/**
 * The catalogue add/edit dialog (ADR-0015): errors on their fields, the first
 * wrong field focused, the API's refusals on the field, a save that never gets
 * stuck, and a searchable owner picker. The screen only opens it.
 */
export function MasterDialog({
  open,
  editing,
  onClose,
  ...rest
}: Props & { open: boolean; onClose: () => void }) {
  const { t } = useI18n();
  return (
    <Dialog open={open} onClose={onClose} labelledBy="md-t">
      <DialogIcon variant="info">
        <Rows3 />
      </DialogIcon>
      <DialogTitle id="md-t">{editing ? t.mdEditT : t.mdAdd}</DialogTitle>
      <DialogBody>{t.mdDlgB}</DialogBody>
      {/* Remounted on every open, so the form starts from the entry rather
          than from what the last open left behind. */}
      <EntryForm
        key={open ? (editing?.id ?? "new") : "closed"}
        open={open}
        editing={editing}
        onClose={onClose}
        {...rest}
      />
    </Dialog>
  );
}

type Props = {
  cat: MasterKind;
  /** The entry being edited, or null for an add. */
  editing: MasterRecord | null;
  /**
   * A department-scoped caller managing Jabatan may add only to this
   * department; null when the caller is not restricted.
   */
  ownDeptId: string | null;
  /** How the screen labels an owner, so the picker reads like the table. */
  parentLabel: (id: string) => string;
};

function EntryForm({
  cat,
  open,
  editing,
  onClose,
  ownDeptId,
  parentLabel,
}: Props & { open: boolean; onClose: () => void }) {
  const { t } = useI18n();
  const { pushToast } = useToast();
  const queryClient = useQueryClient();
  const parent = PARENT_OF_KIND[cat];
  const fields = formFieldsFor(cat);

  const parentQ = useQuery({
    ...masterOptionsQueryOptions(parent?.kind ?? "perusahaan"),
    enabled: Boolean(parent) && open,
  });
  // The selection list holds active owners only; an edit may hold an inactive
  // one, whose name is read from the full list so it still shows as itself.
  const heldQ = useQuery({
    ...masterQueryOptions(parent?.kind ?? "perusahaan"),
    enabled: Boolean(parent) && open && Boolean(editing),
  });

  const [f, setF] = React.useState<Values>(() => {
    if (editing) return valuesOf(editing);
    const choices = parentQ.data ?? [];
    // Pre-selected when there is exactly one choice: no decision in it.
    return blank(
      ownDeptId ?? (choices.length === 1 ? (choices[0]?.id ?? "") : "")
    );
  });
  const [errors, setErrors] = React.useState<EntryErrors>({});

  function up<K extends keyof Values>(key: K, value: Values[K]) {
    setF((prev) => ({ ...prev, [key]: value }));
    if (key === "active") return;
    // A field's error clears when that field changes.
    setErrors((prev) => {
      const field = key as EntryField;
      if (prev[field] === undefined) return prev;
      const next = { ...prev };
      delete next[field];
      return next;
    });
  }

  const save = useMutation({
    mutationFn: async (input: { id: string | null; values: Values }) => {
      const { values } = input;
      const body = {
        name: values.name.trim(),
        ...(fields.includes("description")
          ? { description: values.description }
          : {}),
        ...(cat === "perusahaan" ? { code: values.code.trim() } : {}),
        ...(cat === "jabatan" ? { fleetAllocation: values.fleet } : {}),
        ...(cat === "jenis-unit" ? { unitKind: values.unitKind } : {}),
        active: values.active,
      };
      return input.id
        ? await api.v1.master({ kind: cat })({ id: input.id }).patch(body)
        : // The owner is sent on create only; the API ignores it on an edit.
          await api.v1
            .master({ kind: cat })
            .post(parent ? { ...body, [parent.field]: values.parent } : body);
    },
  });

  /** A disabled control ignores `focus()`, so it is not worth picking. */
  function canFocus(key: EntryField): boolean {
    const el = document.getElementById(CONTROL_ID(key)) as
      (HTMLElement & { disabled?: boolean }) | null;
    return el !== null && !el.disabled;
  }
  function focusField(key: EntryField) {
    const el = document.getElementById(CONTROL_ID(key));
    el?.scrollIntoView({ block: "center", behavior: "smooth" });
    el?.focus({ preventScroll: true });
  }
  function mark(next: EntryErrors) {
    setErrors(next);
    const first = firstInvalidField(cat, next, canFocus);
    if (first) focusField(first);
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (save.isPending) return;
    const found = validateEntry(cat, f, { isNew: !editing });
    if (Object.keys(found).length) return mark(found);

    try {
      const result = await save.mutateAsync({
        id: editing?.id ?? null,
        values: f,
      });
      if (result.error) {
        const { fieldErrors, formError } = apiFieldErrors(cat, result.error);
        mark(fieldErrors);
        if (formError)
          pushToast("error", t.mdAdd, formError.message ?? t.efNetworkErr);
        return;
      }
    } catch (thrown) {
      // A request that never arrived: everything typed stays, Save is live.
      const { formError } = apiFieldErrors(cat, thrown);
      pushToast("error", t.mdAdd, formError?.message ?? t.efNetworkErr);
      return;
    }

    await queryClient.invalidateQueries({ queryKey: ["master", cat] });
    pushToast(
      "success",
      editing ? t.mdEditToastT : t.mdAddToastT,
      f.name.trim()
    );
    onClose();
  }

  const errorText = (key: EntryField): string | undefined => {
    const error = errors[key];
    if (error === undefined) return undefined;
    if (typeof error === "object") return error.message;
    if (error === "taken") return t.mdErrTaken;
    return key === "parent" ? t.mdErrParent : t.mdErrName;
  };

  const labelOf = (key: EntryField): string =>
    key === "name"
      ? cat === "kelas-unit" || cat === "simper" || cat === "kode-simper"
        ? t.mdCode
        : cat === "departemen"
          ? t.thDept
          : cat === "perusahaan" || cat === "jabatan"
            ? menuLabel(t, cat)
            : t.mdNama
      : key === "parent"
        ? menuLabel(t, parent?.kind ?? cat)
        : key === "code"
          ? t.mdCode
          : key === "description"
            ? t.mdDesc
            : key === "fleet"
              ? t.mdFleet
              : t.mdUnitKind;

  // Active owners on offer, narrowed to the caller's own department if scoped.
  const offered = (parentQ.data ?? [])
    .filter((o) => ownDeptId === null || o.id === ownDeptId)
    .map((o) => ({ id: o.id, name: parentLabel(o.id) }));
  const heldId = editing ? recordParentId(editing) : "";
  const heldName = (heldQ.data ?? []).find((r) => r.id === heldId)?.name ?? "";

  return (
    <form onSubmit={submit} noValidate>
      {fields.map((key) => (
        <Field
          key={key}
          className="mt-4"
          label={labelOf(key)}
          htmlFor={CONTROL_ID(key)}
          required={key === "name" || key === "code" || key === "parent"}
          error={errors[key] !== undefined}
          errorMessage={errorText(key)}
          helper={key === "parent" && editing ? t.mdParentLocked : undefined}
        >
          {key === "fleet" ? (
            <ToggleRow htmlFor={CONTROL_ID(key)}>
              <Checkbox
                id={CONTROL_ID(key)}
                checked={f.fleet}
                onChange={(e) => up("fleet", e.target.checked)}
              />
              {t.mdFleetHint}
            </ToggleRow>
          ) : key === "unitKind" ? (
            <Select
              id={CONTROL_ID(key)}
              value={f.unitKind}
              onChange={(e) => up("unitKind", e.target.value as UnitKind)}
            >
              {UNIT_KINDS.map((k) => (
                <option key={k} value={k}>
                  {UNIT_KIND_LABELS[k]}
                </option>
              ))}
            </Select>
          ) : key === "parent" ? (
            <AsyncSelect
              id={CONTROL_ID(key)}
              value={f.parent}
              {...pickerOptions(offered, f.parent, {
                id: heldId,
                name: heldName,
              })}
              placeholder={t.mdPickParent}
              // Set once, at creation: moving it would move everything filed
              // under this row, and the API refuses it regardless.
              disabled={Boolean(editing)}
              onChange={(o) => up("parent", o?.value ?? "")}
            />
          ) : (
            <Input
              id={CONTROL_ID(key)}
              value={f[key]}
              onChange={(e) => up(key, e.target.value)}
            />
          )}
        </Field>
      ))}
      <ToggleRow className="mt-4" htmlFor="md-active">
        <Checkbox
          id="md-active"
          checked={f.active}
          onChange={(e) => up("active", e.target.checked)}
        />
        {t.stAktif}
      </ToggleRow>
      <DialogActions>
        <Button type="button" variant="ghost" onClick={onClose}>
          {t.btnCancel}
        </Button>
        <Button type="submit" disabled={save.isPending}>
          {save.isPending ? t.efSaving : editing ? t.udbSaveEdit : t.mdSaveAdd}
        </Button>
      </DialogActions>
    </form>
  );
}
