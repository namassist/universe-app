"use client";

import * as React from "react";
import { notFound } from "next/navigation";
import { useMutation, useQueries, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, CalendarClock, Plus, Save, Trash2 } from "lucide-react";

import { ROSTER_CODES, type RosterCode } from "@universe/contracts";

import { api, errorMessage } from "@/lib/api";
import { fmt, useI18n } from "@/lib/i18n";
import {
  rosterCorrectionPeople,
  rosterCorrectionsRoot,
  type RosterCorrectionPerson,
} from "@/lib/queries/roster-corrections";
import {
  firstInvalidEntryField,
  isBatchDirty,
  issuesByEntry,
  ROSTER_CORRECTION_PATH,
  validateEntry,
  type EntryErrors,
  type EntryField,
} from "@/lib/roster-correction-form-rules";
import { rosterCodeLabel } from "@/lib/roster-data";
import { useDirtyGuard } from "@/lib/use-dirty-guard";
import { useNavigation } from "@/lib/use-navigation";
import { useRole } from "@/components/providers/role-context";
import { AsyncSelect, type AsyncOption } from "@/components/ui/async-select";
import { Button, IconButton } from "@/components/ui/button";
import {
  Dialog,
  DialogActions,
  DialogBody,
  DialogIcon,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  FootSum,
  PageTitle,
  Panel,
  PanelFoot,
  Toolbar,
  ToolbarTitle,
} from "@/components/ui/panel";
import { Select } from "@/components/ui/select";
import { StateBox } from "@/components/ui/state-box";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useToast } from "@/components/ui/toast";

type Entry = {
  nik: string;
  name: string;
  departmentName: string;
  code: RosterCode;
  reason: string;
};

/**
 * A new correction submission: one date, several people.
 *
 * The morning's call-ins come in together — three operators rostered N who
 * are needed on the day shift — so the date is chosen once and the people are
 * gathered into a list, then saved as one submission. All or nothing: a
 * refused entry is marked on its row and nothing is written until it is
 * fixed or removed.
 */
export function RosterCorrectionNew({
  today,
  returnTo = ROSTER_CORRECTION_PATH,
}: {
  /** The site's calendar day, decided in the server render. */
  today: string;
  /** The list view to go back to: already through the safe-return function. */
  returnTo?: string;
}) {
  const LIST_HREF = returnTo;
  const { t } = useI18n();
  const { pushToast } = useToast();
  const { access } = useRole();
  const nav = useNavigation();
  const queryClient = useQueryClient();

  const [date, setDate] = React.useState(today);
  const [entries, setEntries] = React.useState<Entry[]>([]);
  const [issues, setIssues] = React.useState<Map<number, string>>(new Map());

  const [person, setPerson] = React.useState<RosterCorrectionPerson | null>(
    null
  );
  const [code, setCode] = React.useState<RosterCode>("D");
  /* Kept between entries: a morning's call-ins usually share one reason. */
  const [reason, setReason] = React.useState("");
  const [errs, setErrs] = React.useState<EntryErrors>({});
  const [reviewOpen, setReviewOpen] = React.useState(false);
  const [left, setLeft] = React.useState<"save" | "back" | null>(null);

  /* A refresh or a closed tab asks while there is a batch or a half-typed
     entry; `unguard` takes the listener off before the post-save move. */
  const unguard = useDirtyGuard(
    isBatchDirty({
      entryCount: entries.length,
      hasPerson: person !== null,
      reason,
    })
  );

  /* What each listed day reads now, for the date as it stands — asked again
     when the date changes, so a list built for one day never shows another's
     codes. */
  const currents = useQueries({
    queries: entries.map((e) => ({
      queryKey: ["roster-correction-current", e.nik, date],
      queryFn: () => rosterCorrectionPeople(e.nik, date),
    })),
  });
  const currentOf = (i: number) => {
    const q = currents[i];
    if (!q || q.isPending) return "…";
    return (
      q.data?.find((p) => p.nik === entries[i]?.nik)?.code ?? t.rcEmptyCode
    );
  };

  const loadPeople = React.useCallback(
    async (search: string): Promise<AsyncOption<RosterCorrectionPerson>[]> => {
      if (!search.trim()) return [];
      const people = await rosterCorrectionPeople(search.trim(), date);
      /* The picker's `sub` is a short tag that never shrinks — the label is
         what truncates — so the long part goes in the label and the tag is
         only the day's code. */
      return people.map((p) => ({
        value: p.nik,
        label: `${p.name} · ${p.nik} · ${p.departmentName}`,
        sub: p.code ?? "—",
        row: p,
      }));
    },
    [date]
  );

  const save = useMutation({
    // TanStack pauses a mutation while the browser reports offline, which
    // would leave the button busy; the request is made regardless.
    networkMode: "always",
    mutationFn: async () => {
      const { data, error } = await api.v1["roster-corrections"].post({
        date,
        entries: entries.map((e) => ({
          nik: e.nik,
          code: e.code,
          reason: e.reason,
        })),
      });
      if (error) throw error;
      return data;
    },
    onSuccess: async (rows) => {
      unguard();
      await queryClient.invalidateQueries({ queryKey: rosterCorrectionsRoot });
      pushToast(
        "success",
        t.rcnSaved,
        fmt(t.rcnSavedB, { n: rows.length, date })
      );
      setLeft("save");
      nav.replace(LIST_HREF);
    },
    onError: (error) => {
      setReviewOpen(false);
      const byEntry = issuesByEntry(error);
      setIssues(byEntry);
      pushToast(
        "error",
        t.rcnNotSaved,
        byEntry.size
          ? fmt(t.rcnFixN, { n: byEntry.size })
          : errorMessage(error, t.efNetworkErr)
      );
    },
  });

  if (access("roster-correction") !== "manage") notFound();

  /** Focus the field and bring it into view. */
  function focusEntryField(key: EntryField) {
    const el = document.getElementById(
      key === "person" ? "rcn-person" : "rcn-reason"
    );
    el?.scrollIntoView({ block: "center", behavior: "smooth" });
    el?.focus({ preventScroll: true });
  }

  function addEntry() {
    const text = reason.trim();
    const found = validateEntry({
      personNik: person?.nik ?? null,
      batchNiks: entries.map((e) => e.nik),
      reason: text,
    });
    setErrs(found);
    const first = firstInvalidEntryField(found);
    if (first || !person) {
      if (first) focusEntryField(first);
      return;
    }
    setEntries((prev) => [
      ...prev,
      {
        nik: person.nik,
        name: person.name,
        departmentName: person.departmentName,
        code,
        reason: text,
      },
    ]);
    setIssues(new Map());
    setPerson(null);
  }

  function removeEntry(index: number) {
    setEntries((prev) => prev.filter((_, i) => i !== index));
    /* The indices after it shift, so the old marks no longer line up. */
    setIssues(new Map());
  }

  return (
    <div className="flex flex-col gap-6">
      <PageTitle title={t.shRcNew} sub={t.rcnSub}>
        <Button
          variant="ghost"
          pending={left === "back" && nav.isPending(LIST_HREF)}
          onClick={() => {
            setLeft("back");
            nav.replace(LIST_HREF);
          }}
        >
          <ArrowLeft />
          {t.back}
        </Button>
      </PageTitle>

      {/* Above the list panel: each glass panel is its own stacking context
          (backdrop-filter), so without this the employee dropdown opens
          underneath the panel that follows it. */}
      <Panel className="relative z-10">
        <Toolbar className="mb-4">
          <ToolbarTitle>{t.rcnDateEntries}</ToolbarTitle>
        </Toolbar>
        <div className="grid gap-4 md:grid-cols-[180px_1fr_200px_1fr_auto] md:items-start">
          <Field label={t.rcThDate} htmlFor="rcn-date" required>
            <Input
              id="rcn-date"
              type="date"
              value={date}
              onChange={(e) => {
                setDate(e.target.value || today);
                setIssues(new Map());
              }}
            />
          </Field>
          <Field
            label={t.rcnPerson}
            htmlFor="rcn-person"
            required
            error={!!errs.person}
            errorMessage={
              errs.person === "duplicate" ? t.rcnDupe : t.rcnPickPerson
            }
          >
            <AsyncSelect<RosterCorrectionPerson>
              id="rcn-person"
              ariaLabel={t.rcnPerson}
              value={person?.nik ?? ""}
              valueLabel={
                person
                  ? fmt(t.rcnPersonValue, {
                      name: person.name,
                      nik: person.nik,
                      code: person.code ?? t.rcEmptyCode,
                    })
                  : ""
              }
              placeholder={t.rcSearch}
              searchPlaceholder={t.rcnPersonSearch}
              emptyText={t.rcnNoPerson}
              load={loadPeople}
              onChange={(option) => {
                setPerson(option?.row ?? null);
                setErrs((prev) => ({ ...prev, person: undefined }));
              }}
            />
          </Field>
          <Field label={t.rcnChangeTo} htmlFor="rcn-code">
            <Select
              id="rcn-code"
              value={code}
              onChange={(e) => setCode(e.target.value as RosterCode)}
            >
              {ROSTER_CODES.map((c) => (
                <option key={c} value={c}>
                  {c} — {rosterCodeLabel(t, c)}
                </option>
              ))}
            </Select>
          </Field>
          <Field
            label={t.rcThReason}
            htmlFor="rcn-reason"
            required
            error={!!errs.reason}
            errorMessage={t.rcnReasonErr}
          >
            <Input
              id="rcn-reason"
              placeholder={t.rcnReasonPh}
              value={reason}
              maxLength={500}
              onChange={(e) => {
                setReason(e.target.value);
                setErrs((prev) => ({ ...prev, reason: undefined }));
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  addEntry();
                }
              }}
            />
          </Field>
          <Button className="md:mt-[26px]" onClick={addEntry}>
            <Plus />
            {t.cmAdd}
          </Button>
        </div>
      </Panel>

      <Panel>
        <Toolbar>
          <ToolbarTitle>{fmt(t.rcnListT, { date })}</ToolbarTitle>
        </Toolbar>
        {entries.length ? (
          <Table>
            <TableHeader>
              <tr>
                <TableHead style={{ width: 48 }}>{t.cmNo}</TableHead>
                <TableHead>{t.cmNik}</TableHead>
                <TableHead>{t.thNama}</TableHead>
                <TableHead>{t.thDept}</TableHead>
                <TableHead>{t.rcThRoster}</TableHead>
                <TableHead>{t.rcThReason}</TableHead>
                <TableHead style={{ width: 60 }}>{t.thAct}</TableHead>
              </tr>
            </TableHeader>
            <TableBody>
              {entries.map((e, i) => {
                const issue = issues.get(i);
                return (
                  <TableRow key={e.nik}>
                    <TableCell className="tabular-nums">{i + 1}</TableCell>
                    <TableCell className="font-mono">{e.nik}</TableCell>
                    <TableCell>
                      <span className="font-semibold">{e.name}</span>
                      {issue ? (
                        <div className="mt-1 text-xs text-(--color-danger-text)">
                          {issue}
                        </div>
                      ) : null}
                    </TableCell>
                    <TableCell>{e.departmentName}</TableCell>
                    <TableCell className="font-mono whitespace-nowrap">
                      {currentOf(i)} → <b>{e.code}</b>
                    </TableCell>
                    <TableCell className="max-w-[260px]">{e.reason}</TableCell>
                    <TableCell>
                      <IconButton
                        danger
                        aria-label={t.rcnRemove}
                        onClick={() => removeEntry(i)}
                      >
                        <Trash2 />
                      </IconButton>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        ) : (
          <StateBox
            icon={<CalendarClock className="text-(--color-primary-bright)" />}
            title={t.rcnEmptyT}
            body={t.rcnEmptyB}
          />
        )}
        <PanelFoot>
          <FootSum>
            <b>{entries.length}</b> {t.rcnSumA} <b>{date}</b>
          </FootSum>
          <Button
            disabled={!entries.length || save.isPending}
            onClick={() => setReviewOpen(true)}
          >
            <Save />
            {fmt(t.rcnSaveAllN, { n: entries.length })}
          </Button>
        </PanelFoot>
      </Panel>

      <Dialog
        open={reviewOpen}
        onClose={() => setReviewOpen(false)}
        labelledBy="rcn-t"
      >
        <DialogIcon variant="info">
          <CalendarClock />
        </DialogIcon>
        <DialogTitle id="rcn-t">
          {fmt(t.rcnReviewT, { n: entries.length, date })}
        </DialogTitle>
        <DialogBody>{t.rcnReviewB}</DialogBody>
        <ul className="mt-4 flex max-h-[280px] flex-col gap-1 overflow-y-auto text-sm">
          {entries.map((e, i) => (
            <li key={e.nik} className="flex justify-between gap-4">
              <span>
                {e.name} <span className="font-mono text-xs">({e.nik})</span>
              </span>
              <span className="font-mono whitespace-nowrap">
                {currentOf(i)} → <b>{e.code}</b>
              </span>
            </li>
          ))}
        </ul>
        <DialogActions>
          <Button variant="ghost" onClick={() => setReviewOpen(false)}>
            {t.btnCancel}
          </Button>
          {/* The save is done before the move to the list begins, so the
              button stays busy until that page arrives. */}
          <Button
            disabled={save.isPending}
            pending={
              !save.isPending && left === "save" && nav.isPending(LIST_HREF)
            }
            onClick={() => save.mutate()}
          >
            {t.rcnSaveAll}
          </Button>
        </DialogActions>
      </Dialog>
    </div>
  );
}
