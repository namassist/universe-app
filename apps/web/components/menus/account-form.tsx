"use client";

import * as React from "react";
import { notFound } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ShieldCheck, TriangleAlert, UserRound } from "lucide-react";

import {
  accountFormValues,
  apiFieldErrors,
  EMPTY_ACCOUNT_FORM,
  firstInvalidField,
  toggleRole,
  validateFields,
  type AccountFormValues,
  type FieldErrors,
  type FieldKey,
} from "@/lib/accounts-form-rules";
import { ACCOUNT_LIST_PATH } from "@/lib/accounts-url-state";
import { api, isStatus } from "@/lib/api";
import { useI18n } from "@/lib/i18n";
import { roleOptionsQueryOptions, rolesKey } from "@/lib/queries/roles";
import {
  loadEmployeeSuggestions,
  userKey,
  userQueryOptions,
  usersKey,
  type AccountRecord,
} from "@/lib/queries/users";
import { useDirtyGuard } from "@/lib/use-dirty-guard";
import { useNavigation } from "@/lib/use-navigation";
import { cn } from "@/lib/utils";
import { useRole } from "@/components/providers/role-context";
import { AsyncSuggest, type AsyncOption } from "@/components/ui/async-select";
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
import { Select } from "@/components/ui/select";
import { StateBox } from "@/components/ui/state-box";
import { useToast } from "@/components/ui/toast";

import { AccountFormSkeleton } from "./account-form-skeleton";
import {
  applySuggestion,
  suggestionOption,
  type SuggestedEmployee,
} from "./um-user-suggest";

/**
 * Add and edit an account (ADR-0015, amended 2026-12-12: the form outgrew its
 * dialog).
 *
 * The role checklist reads the role selection list, which the route prefetched
 * with the account, so the form paints once. A new account starts with no role
 * ticked: the admin chooses. The decisions (required fields, API refusals to
 * fields, how ticking a role moves the default) are the pure
 * `lib/accounts-form-rules.ts`.
 */

const controlId = (key: FieldKey) => `af-${key}`;

export function AccountForm({
  id,
  returnTo,
}: {
  /** The account being edited; absent on the add page. */
  id?: string;
  /** Where to go back to, already made safe by the route. */
  returnTo?: string;
}) {
  const { access } = useRole();
  // Presentation, not protection: the API refuses every write to anyone
  // without `manage` on its own.
  if (access("users") !== "manage") notFound();

  const accountQ = useQuery({
    ...userQueryOptions(id ?? ""),
    enabled: Boolean(id),
    // An unknown account answers 404 at once: retrying only delays the page.
    retry: (count, error) => !isStatus(error, 404) && count < 2,
  });
  const rolesQ = useQuery(roleOptionsQueryOptions);

  // Only reached when the route's prefetch did not land.
  if ((id && accountQ.isPending) || rolesQ.isPending)
    return <AccountFormSkeleton />;

  if (id && accountQ.isError && isStatus(accountQ.error, 404)) notFound();

  if ((id && !accountQ.data) || !rolesQ.data)
    return <LoadFailed returnTo={returnTo} onRetry={() => void retry()} />;

  async function retry() {
    await Promise.all([accountQ.refetch(), rolesQ.refetch()]);
  }

  // Remounted if the identity underneath changes: React's own answer to
  // "reset all state when the input record is a different one".
  return (
    <AccountFields
      key={accountQ.data?.id ?? "new"}
      record={accountQ.data ?? null}
      roles={rolesQ.data}
      returnTo={returnTo}
    />
  );
}

/** Neither the account nor the role list could be read. */
function LoadFailed({
  returnTo,
  onRetry,
}: {
  returnTo?: string;
  onRetry: () => void;
}) {
  const { t } = useI18n();
  const nav = useNavigation();
  const backTo = returnTo ?? ACCOUNT_LIST_PATH;
  return (
    <Panel>
      <StateBox
        icon={<TriangleAlert className="text-(--color-warning)" />}
        title={t.umFormLoadFail}
        body={t.efNetworkErr}
      >
        <div className="mx-auto flex gap-2">
          <Button
            variant="secondary"
            pending={nav.isPending(backTo)}
            onClick={() => nav.replace(backTo)}
          >
            {t.back}
          </Button>
          <Button onClick={onRetry}>{t.umFormRetry}</Button>
        </div>
      </StateBox>
    </Panel>
  );
}

function AccountFields({
  record,
  roles,
  returnTo,
}: {
  record: AccountRecord | null;
  roles: readonly { id: string; name: string; scope: string }[];
  returnTo?: string;
}) {
  const { t } = useI18n();
  const { pushToast } = useToast();
  const queryClient = useQueryClient();
  const nav = useNavigation();
  const backTo = returnTo ?? ACCOUNT_LIST_PATH;

  const [f, setF] = React.useState<AccountFormValues>(() =>
    record ? accountFormValues(record) : EMPTY_ACCOUNT_FORM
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

  const roleName = (rid: string) =>
    roles.find((r) => r.id === rid)?.name ?? rid;

  /** Changes some fields; each one's error goes away with it. */
  function change(patch: Partial<AccountFormValues>) {
    setF((prev) => ({ ...prev, ...patch }));
    setDirty(true);
    setErrors((prev) => {
      const next = { ...prev };
      for (const key of Object.keys(patch) as FieldKey[]) delete next[key];
      return next;
    });
  }

  /** Tick or untick a role; the default follows when it is the one removed. */
  function tick(roleId: string, on: boolean) {
    const next = toggleRole(f, roleId, on);
    // The default may have moved without being touched, so both clear.
    change({ roleIds: next.roleIds, roleId: next.roleId });
  }

  const suggest = async (q: string) =>
    (await loadEmployeeSuggestions(q)).map((e) =>
      suggestionOption(e, t.umSuggestHasAccount)
    );
  function pickSuggestion(opt: AsyncOption<SuggestedEmployee>) {
    if (!opt.row) return;
    const next = applySuggestion(
      { nik: f.nik, name: f.name, email: f.email },
      opt.row
    );
    change({ nik: next.nik, name: next.name, email: next.email });
  }

  function errorText(key: FieldKey): string | undefined {
    const error = errors[key];
    if (error === undefined) return undefined;
    if (typeof error === "object") return error.message;
    switch (key) {
      case "name":
        return t.umErrRequired;
      case "email":
        return error === "taken" ? t.umErrEmailTaken : t.umErrIdentifier;
      case "nik":
        return error === "taken" ? t.umErrNikTaken : t.umErrIdentifier;
      case "roleIds":
        return t.umErrRoles;
      case "roleId":
        return t.umErrDefaultRole;
      case "active":
        return undefined;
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
   * One request, and never a thrown one. A request that never reaches the API
   * rejects inside Eden; it is folded into the same `error` the API's refusals
   * use, so the button always re-enables and nothing typed is lost.
   */
  const save = useMutation({
    // TanStack pauses a mutation while the browser reports offline, which
    // would leave the button on "Menyimpan…"; the request is made regardless.
    networkMode: "always",
    mutationFn: async (values: AccountFormValues) => {
      const email = values.email.trim();
      const nik = values.nik.trim();
      try {
        return record
          ? await api.v1.users({ id: record.id }).patch({
              name: values.name.trim(),
              // Sent only when changed: an account that predates the register
              // check stays editable while it keeps its NIK.
              ...(email !== (record.email ?? "")
                ? { email: email || null }
                : {}),
              ...(nik !== (record.nik ?? "") ? { nik: nik || null } : {}),
              roleId: values.roleId,
              roleIds: values.roleIds,
              active: values.active,
            })
          : await api.v1.users.post({
              name: values.name.trim(),
              email: email || undefined,
              nik: nik || undefined,
              roleId: values.roleId,
              roleIds: values.roleIds,
              active: values.active,
            });
      } catch (thrown) {
        return { data: null, error: thrown };
      }
    },
  });

  async function submit(e: React.SyntheticEvent | null) {
    e?.preventDefault();
    // Saved and on its way out: a second save (Enter in a field) would create
    // the account twice.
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
    const found = validateFields(f);
    setErrors(found);
    const first = firstInvalidField(found, canFocus);
    if (first) {
      focusField(first);
      return;
    }

    const result = await save.mutateAsync(f);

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
          t.umFormSaveFail,
          formError.message ?? t.efNetworkErr
        );
      return;
    }

    const saved = result.data;
    setDirty(false);
    unguard();

    // The affected queries, not the route: an account write moves the list and
    // the role list's holder counts.
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: usersKey }),
      queryClient.invalidateQueries({ queryKey: rolesKey }),
    ]);
    queryClient.removeQueries({ queryKey: userKey(saved.id), exact: true });

    pushToast(
      "success",
      record ? t.umToastUserEdit : t.umToastAdd,
      saved.email ?? saved.nik ?? saved.name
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
        title={record ? t.umUserEditT : t.umUserAdd}
        sub={
          record
            ? (record.email ?? record.nik ?? record.name)
            : t.umDefaultPwNote
        }
      />

      <form onSubmit={submit} noValidate>
        <div className="flex flex-col gap-6">
          <Panel>
            <SectionTitle>
              <UserRound />
              {t.umFormIdentity}
            </SectionTitle>
            <FormGrid>
              <Field
                className="col-span-full"
                label={t.thNama}
                htmlFor={controlId("name")}
                required
                error={errors.name !== undefined}
                errorMessage={errorText("name")}
              >
                <Input
                  id={controlId("name")}
                  value={f.name}
                  onChange={(e) => change({ name: e.target.value })}
                />
              </Field>
              {/* Both offer the employee register as you type: a pick fills
                  NIK, Nama and Email at once (um-user-suggest.ts). */}
              <Field
                label={t.cmEmail}
                htmlFor={controlId("email")}
                helper={t.umIdentHelp}
                error={errors.email !== undefined}
                errorMessage={errorText("email")}
              >
                <AsyncSuggest
                  id={controlId("email")}
                  type="email"
                  placeholder={t.umEmailPh}
                  value={f.email}
                  onChange={(v) => change({ email: v })}
                  load={suggest}
                  onPick={pickSuggestion}
                />
              </Field>
              <Field
                label={t.cmNik}
                htmlFor={controlId("nik")}
                helper={t.umSuggestHelp}
                error={errors.nik !== undefined}
                errorMessage={errorText("nik")}
              >
                <AsyncSuggest
                  id={controlId("nik")}
                  className="font-mono"
                  placeholder="503220421"
                  value={f.nik}
                  onChange={(v) => change({ nik: v })}
                  load={suggest}
                  onPick={pickSuggestion}
                />
              </Field>
            </FormGrid>
          </Panel>

          <Panel>
            <SectionTitle>
              <ShieldCheck />
              {t.umRolesT}
            </SectionTitle>
            <FormGrid>
              {/* Several roles, one session each: the person chooses at login
                  which role to act as, so two roles never answer one request. */}
              <Field
                className="col-span-full"
                label={t.umRoles}
                required
                helper={t.umRolesHelp}
                error={errors.roleIds !== undefined}
                errorMessage={errorText("roleIds")}
              >
                <div
                  id={controlId("roleIds")}
                  tabIndex={-1}
                  role="group"
                  aria-label={t.umRoles}
                  className={cn(
                    "grid grid-cols-3 gap-x-6 gap-y-2 rounded-control border border-(--glass-1-border) bg-(--fill-subtle) p-3 outline-none max-xl:grid-cols-2 max-md:grid-cols-1",
                    errors.roleIds !== undefined &&
                      "border-(--color-danger) shadow-[0_0_0_3px_rgba(252,60,59,.18)]"
                  )}
                >
                  {roles.map((r) => (
                    <ToggleRow key={r.id} htmlFor={`um-role-${r.id}`}>
                      <Checkbox
                        id={`um-role-${r.id}`}
                        checked={f.roleIds.includes(r.id)}
                        onChange={(e) => tick(r.id, e.target.checked)}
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
              {f.roleIds.length > 1 ? (
                <Field
                  label={t.umDefaultRole}
                  htmlFor={controlId("roleId")}
                  helper={t.umDefaultRoleHelp}
                  error={errors.roleId !== undefined}
                  errorMessage={errorText("roleId")}
                >
                  <Select
                    id={controlId("roleId")}
                    value={f.roleId}
                    onChange={(e) => change({ roleId: e.target.value })}
                  >
                    {f.roleIds.map((rid) => (
                      <option key={rid} value={rid}>
                        {roleName(rid)}
                      </option>
                    ))}
                  </Select>
                </Field>
              ) : null}
            </FormGrid>
            <Field
              className="mt-4"
              error={errors.active !== undefined}
              errorMessage={
                typeof errors.active === "object"
                  ? errors.active.message
                  : undefined
              }
            >
              <ToggleRow htmlFor={controlId("active")}>
                <Checkbox
                  id={controlId("active")}
                  checked={f.active}
                  onChange={(e) => change({ active: e.target.checked })}
                />
                {t.stAktif}
              </ToggleRow>
            </Field>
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
              {busy ? t.efSaving : record ? t.udbSaveEdit : t.umFormSaveAdd}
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
