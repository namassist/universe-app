"use client";

import * as React from "react";
import { notFound } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Lock, TriangleAlert } from "lucide-react";

import { api, isStatus } from "@/lib/api";
import { useI18n } from "@/lib/i18n";
import {
  roleDetailKey,
  roleQueryOptions,
  rolesKey,
  type RoleRow,
} from "@/lib/queries/roles";
import { scopeLabel } from "@/lib/roles-filters";
import {
  apiFieldErrors,
  EMPTY_ROLE_FORM,
  firstInvalidField,
  roleBody,
  roleFormValues,
  validateFields,
  type FieldErrors,
  type FieldKey,
  type RoleFormValues,
} from "@/lib/roles-form-rules";
import { ROLE_LIST_PATH } from "@/lib/roles-url-state";
import { pageSections, type UmPerm, type UmScope } from "@/lib/um-data";
import { useDirtyGuard } from "@/lib/use-dirty-guard";
import { useNavigation } from "@/lib/use-navigation";
import { cn } from "@/lib/utils";
import { useRole } from "@/components/providers/role-context";
import { Button } from "@/components/ui/button";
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
import { Segmented, SegmentedButton } from "@/components/ui/segmented";
import { StateBox } from "@/components/ui/state-box";
import { useToast } from "@/components/ui/toast";

import { RoleFormSkeleton } from "./role-form-skeleton";

/**
 * Add and edit a role (ADR-0015): name, description, Lingkup, then the
 * permission matrix grouped by section. The decisions (the required name, API
 * refusals to fields, what is sent) are the pure `lib/roles-form-rules.ts`.
 *
 * Only a holder of `manage` on Role may open it: anyone else gets the
 * not-found page, as for an unknown id. A locked role (Superadmin) opens
 * read-only, with a Kembali button where Save would be.
 */

const SCOPES = ["all", "dept", "self"] as const satisfies readonly UmScope[];

/** The scope row's focus target is the lit button, so only one carries the id. */
const controlId = (key: FieldKey) => `rf-${key}`;

export function RoleForm({
  id,
  returnTo,
}: {
  /** Absent on the add page. */
  id?: string;
  /** Where to go back to, already made safe by the route. */
  returnTo?: string;
}) {
  const { access } = useRole();
  const roleQ = useQuery({
    ...roleQueryOptions(id ?? ""),
    enabled: Boolean(id),
  });

  // Presentation, not protection: the API refuses every write without `manage`.
  if (access("roles") !== "manage") notFound();

  // Only reached when the route's prefetch did not land.
  if (id && roleQ.isPending) return <RoleFormSkeleton />;
  // An unknown or malformed id is the not-found page; anything else (a network
  // failure, a 5xx) is not a missing role, so it says so and offers the way back.
  if (id && !roleQ.data) {
    if (isStatus(roleQ.error, 404) || isStatus(roleQ.error, 422)) notFound();
    return (
      <RoleLoadFailed
        returnTo={returnTo}
        onRetry={() => void roleQ.refetch()}
      />
    );
  }

  const record = roleQ.data ?? null;
  // Remounted if the identity underneath changes.
  return (
    <RoleFields key={record?.id ?? "new"} record={record} returnTo={returnTo} />
  );
}

function RoleLoadFailed({
  returnTo,
  onRetry,
}: {
  returnTo?: string;
  onRetry: () => void;
}) {
  const { t } = useI18n();
  const nav = useNavigation();
  const backTo = returnTo ?? ROLE_LIST_PATH;
  return (
    <Panel>
      <StateBox
        icon={<TriangleAlert className="text-(--color-warning)" />}
        title={t.efNetworkErr}
      >
        <div className="flex justify-center gap-3">
          <Button
            variant="secondary"
            pending={nav.isPending(backTo)}
            onClick={() => nav.replace(backTo)}
          >
            <ArrowLeft />
            {t.back}
          </Button>
          <Button onClick={onRetry}>{t.rdRetry}</Button>
        </div>
      </StateBox>
    </Panel>
  );
}

function RoleFields({
  record,
  returnTo,
}: {
  record: RoleRow | null;
  returnTo?: string;
}) {
  const { t } = useI18n();
  const { pushToast } = useToast();
  const queryClient = useQueryClient();
  const nav = useNavigation();
  const backTo = returnTo ?? ROLE_LIST_PATH;
  const locked = !!record?.locked;
  const sections = React.useMemo(() => pageSections(t), [t]);

  const [f, setF] = React.useState<RoleFormValues>(() =>
    record ? roleFormValues(record) : EMPTY_ROLE_FORM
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
  function up<K extends keyof RoleFormValues>(
    key: K,
    value: RoleFormValues[K]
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
    return error === "taken" ? t.umRoleNameTaken : t.mdErrName;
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
   * use, so the button always re-enables and nothing chosen is lost.
   */
  const save = useMutation({
    // TanStack pauses a mutation while the browser reports offline, which
    // would leave the button on "Menyimpan…"; the request is made regardless.
    networkMode: "always",
    mutationFn: async (body: ReturnType<typeof roleBody>) => {
      try {
        return record
          ? await api.v1.roles({ id: record.id }).patch(body)
          : await api.v1.roles.post(body);
      } catch (thrown) {
        return { data: null, error: thrown };
      }
    },
  });

  async function submit(e: React.SyntheticEvent) {
    e.preventDefault();
    // Saved and on its way out: a second save (Enter in a field) would create
    // the role twice.
    if (locked || submitting.current || leaving === "save") return;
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
    const found = validateFields(f);
    setErrors(found);
    const first = firstInvalidField(found, canFocus);
    if (first) {
      focusField(first);
      return;
    }

    const result = await save.mutateAsync(roleBody(f));

    if (result.error || !result.data) {
      const { fieldErrors, formError } = apiFieldErrors(result.error);
      setErrors(fieldErrors);
      const refused = firstInvalidField(fieldErrors, canFocus);
      if (refused) focusField(refused);
      // A field's own message is on the field; only what belongs to no field
      // is a toast. A refused save never resets the form.
      if (formError)
        pushToast("error", t.umRolesT, formError.message ?? t.efNetworkErr);
      return;
    }

    const saved = result.data;
    setDirty(false);
    unguard();

    // Everything role: the list, the matrix and the selection list. The role's
    // own read is marked stale only; refetching it is for the next visit.
    await queryClient.invalidateQueries({ queryKey: rolesKey });
    await queryClient.invalidateQueries({
      queryKey: roleDetailKey(saved.id),
      refetchType: "none",
    });

    pushToast(
      "success",
      record ? t.umToastRoleEdit : t.umToastRoleAdd,
      saved.name
    );
    setLeft("save");
    nav.replace(backTo);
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
        title={record ? `${t.umRoleEditT} — ${record.name}` : t.umRoleAdd}
        sub={t.umRoleDlgB}
      />

      <form onSubmit={submit} noValidate>
        <div className="flex flex-col gap-6">
          <Panel>
            <SectionTitle>
              <Lock />
              {t.umRolesT}
            </SectionTitle>
            <FormGrid>
              <Field
                label={t.umRoleName}
                htmlFor={controlId("name")}
                required={!locked}
                error={errors.name !== undefined}
                errorMessage={errorText("name")}
              >
                <Input
                  id={controlId("name")}
                  placeholder={t.umRoleNamePh}
                  disabled={locked}
                  value={f.name}
                  onChange={(e) => up("name", e.target.value)}
                />
              </Field>
              <Field label={t.umDesc} htmlFor={controlId("description")}>
                <Input
                  id={controlId("description")}
                  disabled={locked}
                  value={f.description}
                  onChange={(e) => up("description", e.target.value)}
                />
              </Field>
            </FormGrid>

            <Field
              className="mt-5"
              label={t.umScopeT}
              error={errors.scope !== undefined}
              errorMessage={errorText("scope")}
              helper={t.umRoleScopeNote}
            >
              <Segmented
                role="group"
                aria-label={t.umScopeT}
                className="self-start"
              >
                {SCOPES.map((s) => (
                  <SegmentedButton
                    key={s}
                    id={f.scope === s ? controlId("scope") : undefined}
                    type="button"
                    active={f.scope === s}
                    disabled={locked}
                    className="px-2.5 py-1 text-xs disabled:cursor-not-allowed"
                    onClick={() => up("scope", s)}
                  >
                    {scopeLabel(t, s)}
                  </SegmentedButton>
                ))}
              </Segmented>
            </Field>
          </Panel>

          <Panel>
            <div className="mb-3 flex items-center justify-between">
              <span className="text-sm font-medium">{t.umMatrixT}</span>
              <span className="text-xs text-(--text-tertiary)">
                {t.umMatrixHint}
              </span>
            </div>
            <div className="flex flex-col gap-1">
              {sections.map((s) => (
                <React.Fragment key={s.key}>
                  {s.pages.length > 1 ? (
                    <div className="mt-2 px-2.5 text-xs font-semibold tracking-wide text-(--text-tertiary) uppercase first:mt-0">
                      {s.label}
                    </div>
                  ) : null}
                  {s.pages.map(([m, label]) => (
                    <div
                      key={m}
                      className={cn(
                        "flex items-center gap-3 rounded-lg bg-(--fill-subtle) px-2.5 py-1.5",
                        s.pages.length > 1 && "ml-2.5"
                      )}
                    >
                      <span className="flex-1 text-sm font-medium">
                        {label}
                      </span>
                      <Segmented role="group" aria-label={label}>
                        {(
                          [
                            ["none", t.umPNone],
                            ["view", t.umPView],
                            ["manage", t.umPManage],
                          ] as [UmPerm, string][]
                        ).map(([p, plabel]) => (
                          <SegmentedButton
                            key={p}
                            type="button"
                            active={f.perms[m] === p}
                            disabled={locked}
                            className="px-2.5 py-1 text-xs disabled:cursor-not-allowed"
                            onClick={() => up("perms", { ...f.perms, [m]: p })}
                          >
                            {plabel}
                          </SegmentedButton>
                        ))}
                      </Segmented>
                    </div>
                  ))}
                </React.Fragment>
              ))}
            </div>
            {locked ? (
              <p className="mt-3 text-xs text-(--text-tertiary)">
                {t.umLockedNote}
              </p>
            ) : null}
          </Panel>

          <div className="sticky bottom-4 z-20 flex items-center justify-end gap-3 rounded-panel px-6 py-4 glass-panel">
            {dirty ? (
              <span className="mr-auto inline-flex items-center gap-1.5 text-xs text-(--text-tertiary)">
                <span className="size-[7px] rounded-full bg-(--color-warning)" />
                {t.efUnsaved}
              </span>
            ) : null}
            {locked ? (
              <Button
                type="button"
                variant="secondary"
                pending={nav.isPending(backTo)}
                onClick={() => {
                  setLeft("cancel");
                  nav.replace(backTo);
                }}
              >
                <ArrowLeft />
                {t.back}
              </Button>
            ) : (
              <>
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
                  {busy ? t.efSaving : record ? t.udbSaveEdit : t.umRoleSaveAdd}
                </Button>
              </>
            )}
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
