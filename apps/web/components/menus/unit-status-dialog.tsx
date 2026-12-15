"use client";

import * as React from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Wrench } from "lucide-react";

import { UNIT_STATUSES, type UnitStatus } from "@universe/contracts";

import { api, errorMessage } from "@/lib/api";
import { useI18n } from "@/lib/i18n";
import {
  unitRoute,
  unitStatusKey,
  type UnitStatusRow,
} from "@/lib/queries/unit-status";
import { UNIT_STATUS_LABEL } from "@/lib/unit-status-filters";
import {
  apiFieldErrors,
  firstInvalidField,
  statusBody,
  validateStatusChange,
  type FieldErrors,
  type FieldKey,
  type StatusFormValues,
} from "@/lib/unit-status-form-rules";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogActions,
  DialogBody,
  DialogIcon,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Textarea } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { useToast } from "@/components/ui/toast";

type Target = Pick<UnitStatusRow, "code" | "status">;

const CONTROL_ID: Record<FieldKey, string> = {
  status: "st-new",
  reason: "st-reason",
};

/** "Ubah status" for one unit (ADR-0015); open while there is a unit. */
export function UnitStatusDialog({
  unit,
  onClose,
}: {
  unit: Target | null;
  onClose: () => void;
}) {
  return (
    <Dialog open={!!unit} onClose={onClose} labelledBy="us-st-t">
      {/* Mounted only while open, so every opening starts clean. */}
      {unit ? <StatusForm unit={unit} onClose={onClose} /> : null}
    </Dialog>
  );
}

function StatusForm({ unit, onClose }: { unit: Target; onClose: () => void }) {
  const { t } = useI18n();
  const { pushToast } = useToast();
  const queryClient = useQueryClient();
  const [values, setValues] = React.useState<StatusFormValues>({
    status: unit.status,
    reason: "",
  });
  const [errors, setErrors] = React.useState<FieldErrors>({});

  /* A dialog closed while its save runs has no field left to mark. */
  const shown = React.useRef(true);
  React.useEffect(() => {
    shown.current = true;
    return () => {
      shown.current = false;
    };
  }, []);

  function up<K extends FieldKey>(key: K, value: StatusFormValues[K]) {
    setValues((prev) => ({ ...prev, [key]: value }));
    // A field's error clears when that field changes.
    setErrors((prev) => ({ ...prev, [key]: undefined }));
  }

  function mark(next: FieldErrors) {
    setErrors(next);
    const first = firstInvalidField(next);
    if (first) document.getElementById(CONTROL_ID[first])?.focus();
  }

  /* One request, and never a thrown one: a request that never reached the API
     is folded into the `error` its refusals use, so Simpan always comes back
     and the reason is kept. */
  const save = useMutation({
    // TanStack pauses a mutation while the browser reports offline, which
    // would leave the button on "Menyimpan…"; the request is made regardless.
    networkMode: "always",
    mutationFn: async (body: StatusFormValues) => {
      try {
        return await unitRoute(api, unit.code).post(body);
      } catch (thrown) {
        return { data: null, error: thrown };
      }
    },
  });

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (save.isPending) return;
    const found = validateStatusChange(values, unit.status);
    if (firstInvalidField(found)) return mark(found);

    const result = await save.mutateAsync(statusBody(values));
    const title = `${t.usDlgT} ${unit.code}`;
    if (result.error) {
      const { fieldErrors, formError } = apiFieldErrors(result.error);
      // Refused as no change: the screen held a status the unit no longer has.
      if (fieldErrors.status)
        void queryClient.invalidateQueries({ queryKey: unitStatusKey });
      if (!shown.current)
        return pushToast(
          "error",
          title,
          errorMessage(result.error, t.efNetworkErr)
        );
      mark(fieldErrors);
      if (formError)
        pushToast("error", title, formError.message ?? t.efNetworkErr);
      return;
    }

    pushToast(
      "success",
      `${unit.code} → ${t[UNIT_STATUS_LABEL[values.status]]}`,
      t.toastStD
    );
    if (shown.current) onClose();
    // The list, its counts, the drawer's unit and its history share one root.
    await queryClient.invalidateQueries({ queryKey: unitStatusKey });
  }

  const errorText = (key: FieldKey): string | undefined => {
    const error = errors[key];
    if (error === undefined) return undefined;
    if (typeof error === "object") return error.message;
    return error === "unchanged" ? t.usErrSame : t.usErrReason;
  };

  return (
    <form onSubmit={submit} noValidate>
      <DialogIcon variant="warning">
        <Wrench />
      </DialogIcon>
      <DialogTitle id="us-st-t">
        {t.usDlgT} {unit.code}
      </DialogTitle>
      <DialogBody>{t.usDlgB}</DialogBody>
      <Field
        label={t.lblNewSt}
        htmlFor={CONTROL_ID.status}
        required
        className="mt-4"
        error={errors.status !== undefined}
        errorMessage={errorText("status")}
      >
        <Select
          id={CONTROL_ID.status}
          value={values.status}
          aria-invalid={errors.status !== undefined}
          onChange={(e) => up("status", e.target.value as UnitStatus)}
        >
          {UNIT_STATUSES.map((status) => (
            <option key={status} value={status}>
              {t[UNIT_STATUS_LABEL[status]]}
            </option>
          ))}
        </Select>
      </Field>
      <Field
        label={t.lblReason2}
        htmlFor={CONTROL_ID.reason}
        required
        helper={t.helpReasonSt}
        className="mt-4"
        error={errors.reason !== undefined}
        errorMessage={errorText("reason")}
      >
        <Textarea
          id={CONTROL_ID.reason}
          placeholder={t.phReasonSt}
          value={values.reason}
          aria-invalid={errors.reason !== undefined}
          onChange={(e) => up("reason", e.target.value)}
        />
      </Field>
      <DialogActions>
        <Button type="button" variant="ghost" onClick={onClose}>
          {t.btnCancel}
        </Button>
        <Button type="submit" disabled={save.isPending}>
          {save.isPending ? t.efSaving : t.btnSaveSt}
        </Button>
      </DialogActions>
    </form>
  );
}
