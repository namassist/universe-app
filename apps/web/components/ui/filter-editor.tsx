"use client";

import * as React from "react";
import { Search } from "lucide-react";

import { formatRange, rangeIssue, type PresetKey } from "@/lib/date-range";
import { fmt, useI18n, type Dict } from "@/lib/i18n";
import {
  FILTER_TEXT_MAX,
  FILTER_VALUES_MAX,
  isComplete,
  needsValue,
  normalize,
  opsFor,
  withOp,
  type DateField,
  type Filter,
  type FilterField,
  type FilterOp,
  type MultiField,
} from "@/lib/table-filter";
import { cn } from "@/lib/utils";

import { Button } from "./button";
import { Calendar, useRangeLabels } from "./calendar";
import { Checkbox } from "./checkbox";
import { Input } from "./input";
import { Select } from "./select";

/* Isi popover satu filter Table Toolbar: judul kolom, operator (select native
   bila lebih dari satu), nilai sesuai tipe, lalu Terapkan. Draft hidup di
   sini; toolbar baru berubah saat Terapkan. */

const OP_LABEL = {
  contains: "ttOpContains",
  ncontains: "ttOpNcontains",
  is: "ttOpIs",
  empty: "ttOpEmpty",
  filled: "ttOpFilled",
  range: "ttOpRange",
  any: "ttOpAny",
  none: "ttOpNone",
} as const satisfies Record<FilterOp, keyof Dict>;

/** A list longer than this gets a search box above it. */
const MULTI_SEARCH_MIN = 5;

const DEFAULT_PRESETS: Record<"range" | "day", readonly PresetKey[]> = {
  range: ["today", "last7", "last30", "thisMonth"],
  day: ["today"],
};

/**
 * The operator as the chip and the editor read it. A date names its shape
 * rather than "between" when it is not a two-ended range: "pada 1 Des", and
 * no word at all before "sejak 24 Nov" or a month.
 */
function opLabel(t: Dict, field: FilterField, filter: Filter): string {
  if (filter.op !== "range" || field.type !== "date")
    return t[OP_LABEL[filter.op]];
  const { from, to } = filter.value;
  if (field.mode === "month" || !from || !to) return "";
  return from === to ? t.ttOpOn : t.ttOpRange;
}

/** The same, for the operator select, where no value exists yet. */
function opName(t: Dict, field: FilterField, op: FilterOp): string {
  if (op === "range" && field.type === "date" && field.mode === "day")
    return t.ttOpOn;
  return t[OP_LABEL[op]];
}

type FilterEditorProps = {
  field: FilterField;
  initial: Filter;
  today: string;
  /** How many rows hold each option, printed beside it. */
  count?: (value: string) => number | undefined;
  onApply: (filter: Filter) => void;
  onCancel: () => void;
};

function FilterEditor({
  field,
  initial,
  today,
  count,
  onApply,
  onCancel,
}: FilterEditorProps) {
  const { t } = useI18n();
  const labels = useRangeLabels();
  const [draft, setDraft] = React.useState<Filter>(initial);
  const ops = opsFor(field);
  const ready = isComplete(field, draft);
  const wide =
    field.type === "date" && needsValue(draft.op) && field.mode !== "month";

  function apply() {
    if (ready) onApply(normalize(field, draft));
  }

  /* Focus starts inside the editor: on the text box or list when they take
     it (`autoFocus`, which runs first), else on the editor itself — a date
     field has no single control to start on, and focus must not be left on
     the field-list item that just unmounted, or Escape would never reach
     the handler below. */
  const rootRef = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    const root = rootRef.current;
    if (root && !root.contains(document.activeElement)) root.focus();
  }, []);

  return (
    <div
      ref={rootRef}
      tabIndex={-1}
      className={cn("outline-none", wide ? "w-auto" : "w-71")}
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        // Handled here so the toolbar can hand focus back to the chip; the
        // document-level close in DropMenuWrap never sees it.
        e.stopPropagation();
        onCancel();
      }}
    >
      <div className="flex items-center gap-2 px-2 pt-1.5 pb-2.5 text-[13px] font-semibold">
        {field.label}
        {ops.length === 1 ? (
          <span className="font-medium text-(--text-tertiary)">
            {opName(t, field, ops[0] as FilterOp)}
          </span>
        ) : null}
      </div>

      {ops.length > 1 ? (
        <Select
          aria-label={t.ttOperator}
          wrapperClassName="mb-2"
          value={draft.op}
          onChange={(e) =>
            setDraft(withOp(field, draft, e.target.value as FilterOp))
          }
        >
          {ops.map((op) => (
            <option key={op} value={op}>
              {opName(t, field, op)}
            </option>
          ))}
        </Select>
      ) : null}

      {needsValue(draft.op) ? (
        <EditorBody
          field={field}
          draft={draft}
          today={today}
          count={count}
          onDraft={setDraft}
          onSubmit={apply}
        />
      ) : null}

      <div className="flex items-center justify-between gap-2 px-0.5 pt-1.5 pb-0.5">
        <EditorHint field={field} draft={draft} today={today} labels={labels} />
        <span className="flex gap-1.5">
          {/* A single choice is changed, never emptied. */}
          {(draft.op === "any" || draft.op === "none") &&
          !(field.type === "multi" && field.single) ? (
            draft.value.length ? (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setDraft({ ...draft, value: [] })}
              >
                {t.ttDeselect}
              </Button>
            ) : null
          ) : null}
          <Button size="sm" disabled={!ready} onClick={apply}>
            {t.ttApply}
          </Button>
        </span>
      </div>
    </div>
  );
}

function EditorBody({
  field,
  draft,
  today,
  count,
  onDraft,
  onSubmit,
}: {
  field: FilterField;
  draft: Filter;
  today: string;
  count?: (value: string) => number | undefined;
  onDraft: (next: Filter) => void;
  onSubmit: () => void;
}) {
  const { t } = useI18n();
  if (typeof draft.value === "string")
    return (
      <Input
        autoFocus
        aria-label={t.ttValue}
        maxLength={FILTER_TEXT_MAX}
        className="mb-2"
        placeholder={field.type === "text" ? field.placeholder : undefined}
        autoComplete="off"
        value={draft.value}
        onChange={(e) => onDraft({ ...draft, value: e.target.value } as Filter)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            onSubmit();
          }
        }}
      />
    );
  if (Array.isArray(draft.value) && field.type === "multi")
    return (
      <ChoiceList
        field={field}
        chosen={draft.value}
        count={count}
        onChange={(value) => onDraft({ ...draft, value } as Filter)}
      />
    );
  if (draft.op === "range" && field.type === "date") {
    const mode = field.mode ?? "range";
    return (
      <Calendar
        mode={mode}
        value={draft.value}
        onChange={(value) => onDraft({ ...draft, value })}
        today={today}
        max={field.max}
        min={field.min}
        maxSpanDays={field.maxSpanDays}
        presets={
          field.presets ??
          (mode === "month" ? undefined : DEFAULT_PRESETS[mode])
        }
      />
    );
  }
  return null;
}

function ChoiceList({
  field,
  chosen,
  count,
  onChange,
}: {
  field: MultiField;
  chosen: string[];
  count?: (value: string) => number | undefined;
  onChange: (next: string[]) => void;
}) {
  const { t } = useI18n();
  const [q, setQ] = React.useState("");
  const needle = q.trim().toLowerCase();
  const shown = field.options.filter((o) =>
    o.label.toLowerCase().includes(needle)
  );
  const searchable = field.options.length > MULTI_SEARCH_MIN;
  /* At the cap the rest wait: what is picked is what is sent, not a list
     cut short without saying so. */
  const full = !field.single && chosen.length >= FILTER_VALUES_MAX;
  const toggle = (value: string) =>
    onChange(
      field.single
        ? [value]
        : chosen.includes(value)
          ? chosen.filter((v) => v !== value)
          : [...chosen, value]
    );

  return (
    <>
      {searchable ? (
        <label className="-mt-0.5 mb-1.5 flex h-9.5 items-center gap-2 border-b border-(--divider) px-2.5 text-(--text-tertiary)">
          <Search className="size-[15px] flex-none" />
          <input
            autoFocus
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={t.ttSearch}
            aria-label={`${t.ttSearch} ${field.label}`}
            autoComplete="off"
            className="min-w-0 flex-1 bg-transparent text-sm text-(--text-primary) outline-none placeholder:text-(--text-tertiary)"
          />
        </label>
      ) : null}
      {/* One of several is a radio group: announced as such, and the arrow
          keys move the choice, as the browser does for a shared `name`. */}
      <div
        role={field.single ? "radiogroup" : "group"}
        aria-label={field.label}
        className="mb-1.5 max-h-58 overflow-auto"
      >
        {shown.length ? (
          shown.map((option, i) => {
            const heading =
              option.group && option.group !== shown[i - 1]?.group
                ? option.group
                : null;
            const n = count?.(option.value);
            return (
              <React.Fragment key={option.value}>
                {heading ? (
                  <div className="px-2.5 pt-2 pb-1 text-[11px] font-semibold tracking-[.05em] text-(--text-tertiary) uppercase">
                    {heading}
                  </div>
                ) : null}
                <label className="flex h-9.5 cursor-pointer items-center gap-2.5 rounded-lg px-2.5 text-[13px] font-medium text-(--text-secondary) hover:bg-(--fill-hover) hover:text-(--text-primary)">
                  <Checkbox
                    radio={field.single}
                    disabled={full && !chosen.includes(option.value)}
                    name={field.single ? `filter-${field.key}` : undefined}
                    checked={chosen.includes(option.value)}
                    onChange={() => toggle(option.value)}
                    autoFocus={
                      !searchable &&
                      (field.single
                        ? chosen.includes(option.value) ||
                          (!chosen.length && i === 0)
                        : i === 0)
                    }
                  />
                  <span className="min-w-0 flex-1 truncate">
                    {option.label}
                  </span>
                  {n === undefined ? null : (
                    <span className="font-mono text-xs text-(--text-tertiary)">
                      {n}
                    </span>
                  )}
                </label>
              </React.Fragment>
            );
          })
        ) : (
          <div className="px-2.5 py-3.5 text-[13px] text-(--text-tertiary)">
            {t.ttNoOption}
          </div>
        )}
      </div>
    </>
  );
}

function EditorHint({
  field,
  draft,
  today,
  labels,
}: {
  field: FilterField;
  draft: Filter;
  today: string;
  labels: ReturnType<typeof useRangeLabels>;
}) {
  const { t } = useI18n();
  const hint = "text-xs text-(--text-tertiary)";
  if (draft.op === "any" || draft.op === "none")
    return (
      <span className={hint}>
        {draft.value.length
          ? fmt(
              draft.value.length >= FILTER_VALUES_MAX
                ? t.ttSelectedMax
                : t.ttSelected,
              { n: draft.value.length }
            )
          : ""}
      </span>
    );
  if (draft.op !== "range" || field.type !== "date") return <span />;
  return (
    <RangeHint field={field} draft={draft} today={today} labels={labels} />
  );
}

function RangeHint({
  field,
  draft,
  today,
  labels,
}: {
  field: DateField;
  draft: Extract<Filter, { op: "range" }>;
  today: string;
  labels: ReturnType<typeof useRangeLabels>;
}) {
  const { t } = useI18n();
  const { from, to } = draft.value;
  if (!from && !to) return <span />;
  const mode = field.mode ?? "range";
  const tooLong =
    rangeIssue(draft.value, { maxSpanDays: field.maxSpanDays }) === "tooLong";
  if (tooLong)
    return (
      <span className="text-xs font-semibold text-(--badge-danger-text)">
        {fmt(t.ttMaxSpan, { n: field.maxSpanDays as number })}
      </span>
    );
  const awaitingEnd = mode === "range" && from && !to && !field.openEnded;
  return (
    <span className="text-xs text-(--text-secondary)">
      {awaitingEnd ? `${t.ttPickEnd} · ` : ""}
      <b className="text-(--text-primary)">
        {formatRange(
          awaitingEnd ? { from, to: from } : draft.value,
          mode,
          today,
          labels
        )}
      </b>
    </span>
  );
}

export { FilterEditor, opLabel };
