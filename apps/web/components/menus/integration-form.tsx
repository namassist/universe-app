"use client";

import * as React from "react";
import { notFound } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, KeyRound, Search, TriangleAlert } from "lucide-react";

import {
  INTEGRATION_SCOPE_ENDPOINTS,
  INTEGRATION_SCOPES,
  type IntegrationScope,
} from "@universe/contracts";

import { api } from "@/lib/api";
import { useI18n } from "@/lib/i18n";
import { fmt } from "@/lib/i18n/fmt";
import {
  apiFieldErrors,
  createBody,
  editBody,
  emptyIntegrationForm,
  firstInvalidField,
  formFromClient,
  validateFields,
  type FieldErrors,
  type FieldKey,
  type IntegrationFormValues,
} from "@/lib/integrations-form-rules";
import { INTEGRATIONS_PATH } from "@/lib/integrations-url-state";
import {
  integrationClientKey,
  integrationClientQueryOptions,
  integrationClientsKey,
  type IntegrationClientRecord,
} from "@/lib/queries/integration-clients";
import { useDirtyGuard } from "@/lib/use-dirty-guard";
import { useNavigation } from "@/lib/use-navigation";
import { useRole } from "@/components/providers/role-context";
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
import { StateBox } from "@/components/ui/state-box";
import { useToast } from "@/components/ui/toast";

import { IntegrationFormSkeleton } from "./integration-form-skeleton";
import { TokenBox } from "./integration-token";
import { siteToday, type ValidityInput } from "./integration-validity";
import { ValidityFields } from "./integration-validity-fields";

const controlId = (key: FieldKey) => `if-${key}`;

/**
 * Add or edit an integration client (ADR-0015, amended 2026-12-12).
 *
 * Adding needs no data, so the form is ready at first paint; after creating,
 * the same page swaps to the token panel, because the token is shown once, here,
 * and nowhere else. The `beforeunload` guard stays on while the token is on
 * screen, and the token is dropped from component state and the mutation cache
 * on leaving. Editing (`id` given) opens on the prefetched record, keeps the
 * token and sends only the fields that changed. The decisions (required fields,
 * API errors to fields, the bodies) are the pure `lib/integrations-form-rules.ts`.
 */
export function IntegrationForm({
  id,
  returnTo,
}: {
  id?: string;
  returnTo?: string;
}) {
  const { access } = useRole();
  // Presentation, not protection: the API refuses a non-manager on its own.
  if (access("integrations") !== "manage") notFound();
  return id ? (
    <IntegrationEdit id={id} returnTo={returnTo} />
  ) : (
    <IntegrationFields returnTo={returnTo} />
  );
}

/**
 * Two components rather than one, and the split is load-bearing: the editable
 * state is seeded from the stored record in a `useState` initializer, so the
 * record has to exist before the form mounts (a background refetch must never
 * overwrite half-typed edits). A revoked client is not edited back to life: it
 * shows the same state as an unknown one, and the API refuses it anyway.
 */
function IntegrationEdit({ id, returnTo }: { id: string; returnTo?: string }) {
  const { t } = useI18n();
  const nav = useNavigation();
  const backTo = returnTo ?? INTEGRATIONS_PATH;
  const clientQ = useQuery(integrationClientQueryOptions(id));

  if (clientQ.isPending) return <IntegrationFormSkeleton />;

  if (!clientQ.data || clientQ.data.revokedAt)
    return (
      <Panel>
        <StateBox
          icon={<Search className="text-(--color-primary-bright)" />}
          title={t.noResTitle}
          body={t.igEditGoneB}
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
    <IntegrationFields
      key={clientQ.data.id}
      record={clientQ.data}
      returnTo={returnTo}
    />
  );
}

function IntegrationFields({
  record,
  returnTo,
}: {
  /** The client being edited; absent when adding. */
  record?: IntegrationClientRecord;
  returnTo?: string;
}) {
  const { t } = useI18n();
  const { pushToast } = useToast();
  const queryClient = useQueryClient();
  const nav = useNavigation();
  const backTo = returnTo ?? INTEGRATIONS_PATH;

  /** What the form opened on: the blank form, or the stored client. */
  const [initial] = React.useState<IntegrationFormValues>(() =>
    record ? formFromClient(record) : emptyIntegrationForm(siteToday())
  );
  const [f, setF] = React.useState<IntegrationFormValues>(initial);
  const [errors, setErrors] = React.useState<FieldErrors>({});
  const [dirty, setDirty] = React.useState(false);
  const [dirtyDlg, setDirtyDlg] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  /** The new client's token, while it is on screen. */
  const [issued, setIssued] = React.useState<{
    name: string;
    token: string;
  } | null>(null);
  /* Done, Cancel and "leave anyway" all lead to `backTo`, so the hook cannot
     say which of them is the busy one: this does. */
  const [left, setLeft] = React.useState<"done" | "cancel" | "leave" | null>(
    null
  );
  const leaving = nav.isPending(backTo) ? left : null;
  /** Held from the first click to the end of the submit. */
  const submitting = React.useRef(false);

  // Closing or refreshing the tab asks first: while there is something typed to
  // lose, and while the token (shown once) is on screen.
  const unguard = useDirtyGuard(dirty || issued !== null);

  /** A field's error goes away when that field changes. */
  function clear(...keys: FieldKey[]) {
    if (keys.some((key) => key in errors))
      setErrors((prev) => {
        const next = { ...prev };
        for (const key of keys) delete next[key];
        return next;
      });
  }

  function up<K extends keyof IntegrationFormValues>(
    key: K,
    value: IntegrationFormValues[K]
  ) {
    setF((prev) => ({ ...prev, [key]: value }));
    setDirty(true);
  }

  function errorText(key: FieldKey): string | undefined {
    const error = errors[key];
    if (error === undefined) return undefined;
    if (typeof error === "object")
      return "problem" in error ? t[error.problem] : error.message;
    if (key === "name")
      return error === "taken" ? t.igErrNameTaken : t.igErrName;
    return t.igErrScopes;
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
   * rejects inside Eden, and is folded into the same `error` the API's refusals
   * use, so the button always re-enables and nothing typed is lost.
   *
   * `gcTime: 0` drops the result, token included, from the mutation cache the
   * moment nothing observes it, which `reset()` on leaving makes true.
   */
  const create = useMutation({
    // TanStack pauses a mutation while the browser reports offline, which would
    // leave the button on "Menyimpan…"; the request is made regardless.
    networkMode: "always",
    gcTime: 0,
    mutationFn: async (body: ReturnType<typeof createBody>) => {
      try {
        return await api.v1["integration-clients"].post(body);
      } catch (thrown) {
        return { data: null, error: thrown };
      }
    },
  });

  /** Edit: the client's own PATCH, which answers the client and no token. */
  const save = useMutation({
    networkMode: "always",
    mutationFn: async (body: ReturnType<typeof editBody>) => {
      try {
        return await api.v1["integration-clients"]({ id: record!.id }).patch(
          body
        );
      } catch (thrown) {
        return { data: null, error: thrown };
      }
    },
  });

  // Whatever way the page is left, the token goes with it.
  const { reset: resetCreate } = create;
  React.useEffect(() => () => resetCreate(), [resetCreate]);

  async function submit(e: React.SyntheticEvent) {
    e.preventDefault();
    if (submitting.current) return;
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
    // Editing judges the dates only if they changed, as the API does.
    const found = validateFields(f, siteToday(), record ? initial : undefined);
    setErrors(found);
    const first = firstInvalidField(found, canFocus);
    if (first) {
      focusField(first);
      return;
    }

    if (record) {
      await runSave(record);
      return;
    }

    const result = await create.mutateAsync(createBody(f));

    if (result.error || !result.data) {
      const { fieldErrors, formError } = apiFieldErrors(result.error);
      setErrors(fieldErrors);
      const refused = firstInvalidField(fieldErrors, canFocus);
      if (refused) focusField(refused);
      // A field's own message is on the field; only what belongs to no field
      // is a toast. A refused save never resets the form.
      if (formError)
        pushToast("error", t.igCreateFail, formError.message ?? t.efNetworkErr);
      return;
    }

    // The list is stale now; it refetches when it is next shown.
    void queryClient.invalidateQueries({ queryKey: integrationClientsKey });
    setDirty(false);
    setIssued({ name: result.data.name, token: result.data.token });
    window.scrollTo({ top: 0 });
  }

  /** Edit: PATCH what changed, then back to the list as it was. */
  async function runSave(client: IntegrationClientRecord) {
    const result = await save.mutateAsync(editBody(initial, f));

    if (result.error || !result.data) {
      const { fieldErrors, formError } = apiFieldErrors(result.error);
      setErrors(fieldErrors);
      const refused = firstInvalidField(fieldErrors, canFocus);
      if (refused) focusField(refused);
      if (formError)
        pushToast("error", t.igEditFail, formError.message ?? t.efNetworkErr);
      return;
    }

    // The saved record replaces the cached one, so coming back to this page
    // never opens on the old values; the list refetches when next shown.
    queryClient.setQueryData(integrationClientKey(client.id), result.data);
    void queryClient.invalidateQueries({ queryKey: integrationClientsKey });
    unguard();
    setDirty(false);
    pushToast("success", t.igEdited, result.data.name);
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

  /** Sudah saya salin: the guard comes off, the token is dropped, and the list returns. */
  function done() {
    unguard();
    create.reset();
    setLeft("done");
    nav.replace(backTo);
  }

  function toggleScope(scope: IntegrationScope, on: boolean) {
    up(
      "scopes",
      on ? [...f.scopes, scope] : f.scopes.filter((s) => s !== scope)
    );
    clear("scopes");
  }

  if (issued)
    return (
      <div className="flex flex-col gap-6">
        <PageTitle
          title={fmt(t.igTokenFor, { name: issued.name })}
          sub={t.igTokenSub}
        />
        <Panel>
          <SectionTitle>
            <KeyRound />
            {t.cmToken}
          </SectionTitle>
          <TokenBox token={issued.token} />
          <div className="mt-6 flex justify-end">
            <Button pending={leaving === "done"} onClick={done}>
              {t.igCopiedDone}
            </Button>
          </div>
        </Panel>
      </div>
    );

  return (
    <div className="flex flex-col gap-6">
      <PageTitle
        title={record ? t.igEditTitle : t.igAdd}
        sub={record ? t.igEditSub : t.igAddSub}
      />

      <form onSubmit={submit} noValidate>
        <div className="flex flex-col gap-6">
          <Panel>
            <SectionTitle>
              <KeyRound />
              {record ? record.name : t.igAdd}
            </SectionTitle>
            <FormGrid>
              <Field
                className="col-span-full"
                label={t.igName}
                htmlFor={controlId("name")}
                required
                error={errors.name !== undefined}
                errorMessage={errorText("name")}
              >
                <Input
                  id={controlId("name")}
                  value={f.name}
                  maxLength={100}
                  placeholder={t.igNamePh}
                  onChange={(e) => {
                    up("name", e.target.value);
                    clear("name");
                  }}
                />
              </Field>

              <Field
                className="col-span-full"
                label={<span id="if-scopes-label">{t.igAccess}</span>}
                required
                error={errors.scopes !== undefined}
                errorMessage={errorText("scopes")}
              >
                <div
                  id={controlId("scopes")}
                  role="group"
                  aria-labelledby="if-scopes-label"
                  tabIndex={-1}
                  className={
                    errors.scopes !== undefined
                      ? "flex flex-col gap-3 rounded-lg border border-(--color-danger) p-3 outline-none"
                      : "flex flex-col gap-3 p-3 outline-none"
                  }
                >
                  {INTEGRATION_SCOPES.map((scope) => (
                    <ToggleRow key={scope} className="items-start">
                      <Checkbox
                        className="mt-0.5"
                        checked={f.scopes.includes(scope)}
                        onChange={(e) => toggleScope(scope, e.target.checked)}
                      />
                      <span className="flex flex-col gap-0.5">
                        <span className="font-semibold">{scope}</span>
                        {INTEGRATION_SCOPE_ENDPOINTS[scope].map((endpoint) => (
                          <span
                            key={endpoint}
                            className="font-mono text-xs text-(--text-secondary)"
                          >
                            {endpoint}
                          </span>
                        ))}
                      </span>
                    </ToggleRow>
                  ))}
                </div>
              </Field>

              <Field
                className="col-span-full"
                label={t.igIpsField}
                htmlFor={controlId("allowedIps")}
                helper={t.igIpsHelp}
                error={errors.allowedIps !== undefined}
                errorMessage={errorText("allowedIps")}
              >
                <Input
                  id={controlId("allowedIps")}
                  value={f.ips}
                  className="font-mono"
                  placeholder="192.168.151.40"
                  onChange={(e) => {
                    up("ips", e.target.value);
                    clear("allowedIps");
                  }}
                />
              </Field>

              <div className="col-span-full">
                <ValidityFields
                  idPrefix="if"
                  value={f.validity}
                  fromProblem={errorText("validFrom") ?? null}
                  problem={errorText("validUntil") ?? null}
                  onChange={(next: ValidityInput) => {
                    up("validity", next);
                    clear("validFrom", "validUntil");
                  }}
                />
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
              disabled={busy}
              pending={record ? leaving === "done" : false}
            >
              {busy ? t.efSaving : record ? t.efSaveEdit : t.igCreate}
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
