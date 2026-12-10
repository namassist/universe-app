"use client";

import * as React from "react";
import { Plus, X } from "lucide-react";

import { cn } from "@/lib/utils";

import { Button } from "./button";
import { Calendar, type CalendarLabels, type CalendarPreset } from "./calendar";
import {
  activePreset,
  NO_SELECTION,
  selectionOf,
  selectionToDraft,
  type Selection,
} from "./calendar-model";
import { Checkbox } from "./checkbox";
import { DropMenu, DropMenuHeading, DropMenuWrap } from "./drop-menu";
import { Input } from "./input";
import { Select } from "./select";

/*
 * The list filter pattern (ADR-0013): a search slot and "+ Tambah filter" on
 * the left, a slot for actions over the rows at the right, and beneath them a
 * pill row that exists only while a filter is applied. It holds no data and no
 * wording: a screen hands over field definitions, the applied filters (with
 * their pill sentence already written) and its labels, and gets changes back.
 *
 * Value editors are chosen by `field.type`: "text" (one box), "date" (a
 * calendar) and "set" (a searchable checkbox list). A new type adds a case to
 * `FilterValueEditor`. A set writes its ids into the draft comma-joined.
 */

export type FilterOperator = {
  value: string;
  label: string;
  /** No value to pick (a set's "empty"): the editor hides it. */
  noValue?: boolean;
};

export type FilterField = {
  key: string;
  label: string;
  type: "text" | "date" | "set";
  /** The values a set field offers. */
  options?: readonly { value: string; label: string }[];
  /** "column" fields list first; "other" ones follow under their own heading. */
  section: "column" | "other";
  operators: readonly FilterOperator[];
  /** A date field's calendar: its presets (value-less operators) and copy. */
  date?: {
    presets: readonly CalendarPreset[];
    labels: CalendarLabels;
    min?: string;
    max?: string;
    today?: string;
  };
};

/** Whether a draft says enough to apply. A date preset needs no value. */
function isComplete(field: FilterField, d: FilterDraft): boolean {
  if (field.type === "date")
    return (
      field.date?.presets.some((p) => p.value === d.operator) ||
      (d.operator !== "" && d.value !== "")
    );
  if (field.operators.find((o) => o.value === d.operator)?.noValue) return true;
  return d.value.trim() !== "";
}

/** What an editor hands back. */
export type FilterDraft = { operator: string; value: string };

/** An applied filter, with the sentence its pill shows. */
export type FilterItem = FilterDraft & { key: string; text: string };

export type FilterBarLabels = {
  add: string;
  searchFields: string;
  other: string;
  noField: string;
  clearAll: string;
  apply: string;
  remove: string;
  operator: string;
  value: string;
  optionSearch: string;
  optionNoMatch: string;
  optionClear: string;
  activeFilters: string;
  /** Aria label for a pill's ×, from the field's label. */
  removeOne: (field: string) => string;
  /** Aria label for a pill's body, from the field's label. */
  editOne: (field: string) => string;
};

type Editing = { key: string; isNew: boolean } | null;

const panelClass = "right-auto left-0 w-72";

function focusTrigger(root: HTMLElement | null, key: string) {
  // After the editor unmounts, so the focus is not lost to the page.
  requestAnimationFrame(() =>
    root?.querySelector<HTMLElement>(`[data-filter-trigger="${key}"]`)?.focus()
  );
}

/** Arrow keys walk the focus through the menu's items and its search box. */
function walkMenu(e: React.KeyboardEvent<HTMLElement>) {
  if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
  const items = Array.from(
    e.currentTarget.querySelectorAll<HTMLElement>("input, [role=menuitem]")
  );
  const at = items.indexOf(document.activeElement as HTMLElement);
  const next = items[at + (e.key === "ArrowDown" ? 1 : -1)];
  if (next) {
    e.preventDefault();
    next.focus();
  }
}

/* The calendar as a value editor. It keeps the click state (a pending start has
   no value of its own) and reports the draft: a day or range as `on` and
   `between`, a preset as its own operator, nothing picked as an empty one. */
function DateValueEditor({
  field,
  draft,
  onDraft,
}: {
  field: FilterField;
  draft: FilterDraft;
  onDraft: (draft: FilterDraft) => void;
}) {
  const date = field.date;
  const [selection, setSelection] = React.useState<Selection>(() =>
    selectionOf(draft.operator, draft.value)
  );
  if (!date) return null;
  return (
    <Calendar
      selection={selection}
      onSelectionChange={(next) => {
        setSelection(next);
        onDraft(selectionToDraft(next) ?? { operator: "", value: "" });
      }}
      presets={date.presets}
      activePreset={activePreset(
        draft.operator,
        date.presets.map((p) => p.value)
      )}
      onPreset={(value) => {
        setSelection(NO_SELECTION);
        onDraft({ operator: value, value: "" });
      }}
      min={date.min}
      max={date.max}
      today={date.today}
      labels={date.labels}
    />
  );
}

/* A set's value: a search box over the options and one checkbox per option.
   Ticks are kept while the search narrows the list. */
function SetValueEditor({
  options,
  value,
  onChange,
  labels,
}: {
  options: readonly { value: string; label: string }[];
  value: string;
  onChange: (value: string) => void;
  labels: FilterBarLabels;
}) {
  const [q, setQ] = React.useState("");
  const ticked = value ? value.split(",") : [];
  const needle = q.trim().toLowerCase();
  const shown = needle
    ? options.filter((o) => o.label.toLowerCase().includes(needle))
    : options;
  const toggle = (v: string) =>
    onChange(
      (ticked.includes(v)
        ? ticked.filter((x) => x !== v)
        : [...ticked, v]
      ).join(",")
    );
  return (
    <div className="flex flex-col gap-1">
      <Input
        autoFocus
        type="search"
        aria-label={labels.optionSearch}
        placeholder={labels.optionSearch}
        value={q}
        onChange={(e) => setQ(e.target.value)}
        className="[&::-webkit-search-cancel-button]:hidden"
      />
      {ticked.length ? (
        <button
          type="button"
          onClick={() => onChange("")}
          className="w-full cursor-pointer rounded-lg px-2 py-1 text-left text-xs text-(--text-tertiary) hover:text-(--text-primary)"
        >
          {labels.optionClear} ({ticked.length})
        </button>
      ) : null}
      <div
        role="group"
        aria-label={labels.value}
        className="max-h-56 overflow-y-auto"
      >
        {shown.map((o) => (
          <label
            key={o.value}
            className="flex cursor-pointer items-center gap-2.5 rounded-lg px-2 py-1.5 hover:bg-(--fill-hover)"
          >
            <Checkbox
              checked={ticked.includes(o.value)}
              onChange={() => toggle(o.value)}
            />
            <span className="min-w-0 flex-1 truncate text-sm">{o.label}</span>
          </label>
        ))}
        {!shown.length ? (
          <p className="px-2 py-3 text-center text-xs text-(--text-tertiary)">
            {labels.optionNoMatch}
          </p>
        ) : null}
      </div>
    </div>
  );
}

function FilterValueEditor({
  field,
  value,
  onChange,
  onSubmit,
  labels,
}: {
  field: FilterField;
  value: string;
  onChange: (value: string) => void;
  onSubmit: () => void;
  labels: FilterBarLabels;
}) {
  switch (field.type) {
    case "set":
      return (
        <SetValueEditor
          options={field.options ?? []}
          value={value}
          onChange={onChange}
          labels={labels}
        />
      );
    case "date":
      return null; // `FilterEditor` renders `DateValueEditor` itself.
    case "text":
      return (
        <Input
          autoFocus
          aria-label={labels.value}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              onSubmit();
            }
          }}
        />
      );
  }
}

/* The editor: an operator, a value by field type, Terapkan and (for an applied
   filter) Hapus. It never applies on its own: closing it discards the draft. */
function FilterEditor({
  field,
  initial,
  labels,
  onApply,
  onRemove,
  onClose,
}: {
  field: FilterField;
  initial?: FilterDraft;
  labels: FilterBarLabels;
  onApply: (draft: FilterDraft) => void;
  onRemove?: () => void;
  onClose: () => void;
}) {
  const isDate = field.type === "date";
  const [operator, setOperator] = React.useState(
    initial?.operator ?? (isDate ? "" : (field.operators[0]?.value ?? ""))
  );
  const [value, setValue] = React.useState(initial?.value ?? "");
  const noValue = field.operators.find((o) => o.value === operator)?.noValue;
  const empty = !isComplete(field, { operator, value });
  const submit = () => {
    if (!empty)
      onApply({
        operator,
        value: noValue ? "" : value.trim(),
      });
  };
  return (
    <DropMenu
      open
      role="dialog"
      aria-label={field.label}
      className={cn(
        panelClass,
        isDate && "w-auto max-w-[calc(100vw-2rem)]",
        "flex flex-col gap-3"
      )}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.stopPropagation();
          onClose();
        }
      }}
    >
      <DropMenuHeading className="p-0">{field.label}</DropMenuHeading>
      {isDate ? (
        <DateValueEditor
          field={field}
          draft={{ operator, value }}
          onDraft={(d) => {
            setOperator(d.operator);
            setValue(d.value);
          }}
        />
      ) : (
        <>
          <Select
            aria-label={labels.operator}
            value={operator}
            onChange={(e) => setOperator(e.target.value)}
          >
            {field.operators.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </Select>
          {noValue ? null : (
            <FilterValueEditor
              field={field}
              value={value}
              onChange={setValue}
              onSubmit={submit}
              labels={labels}
            />
          )}
        </>
      )}
      <div className="flex items-center justify-end gap-2">
        {onRemove ? (
          <Button variant="ghost" size="sm" onClick={onRemove}>
            {labels.remove}
          </Button>
        ) : null}
        <Button size="sm" disabled={empty} onClick={submit}>
          {labels.apply}
        </Button>
      </div>
    </DropMenu>
  );
}

/* The field menu: a search box over the fields, in sections. */
function FilterFieldMenu({
  sections,
  labels,
  query,
  onQuery,
  onPick,
  onClose,
}: {
  sections: readonly { section: "column" | "other"; fields: FilterField[] }[];
  labels: FilterBarLabels;
  query: string;
  onQuery: (query: string) => void;
  onPick: (key: string) => void;
  onClose: () => void;
}) {
  return (
    <DropMenu
      open
      className="right-auto left-0 max-h-96 w-64 overflow-y-auto"
      onKeyDown={(e) => {
        walkMenu(e);
        if (e.key === "Escape") {
          e.stopPropagation();
          onClose();
        }
      }}
    >
      <Input
        autoFocus
        type="search"
        aria-label={labels.searchFields}
        placeholder={labels.searchFields}
        value={query}
        onChange={(e) => onQuery(e.target.value)}
        onKeyDown={(e) => {
          const first = sections[0]?.fields[0];
          if (e.key === "Enter" && first) {
            e.preventDefault();
            onPick(first.key);
          }
        }}
        className="mb-1 [&::-webkit-search-cancel-button]:hidden"
      />
      {sections.length === 0 ? (
        <p className="px-3 py-2 text-[13px] text-(--text-tertiary)">
          {labels.noField}
        </p>
      ) : null}
      {sections.map((s) => (
        <div key={s.section} role="group">
          {s.section === "other" ? (
            <DropMenuHeading>{labels.other}</DropMenuHeading>
          ) : null}
          {s.fields.map((f) => (
            <button
              key={f.key}
              type="button"
              role="menuitem"
              onClick={() => onPick(f.key)}
              className="flex h-9.5 w-full cursor-pointer items-center rounded-lg px-3 text-left text-[13px] font-medium tracking-(--tracking-brand) text-(--text-secondary) hover:bg-(--fill-hover) hover:text-(--text-primary) focus-visible:bg-(--fill-hover) focus-visible:text-(--text-primary) focus-visible:outline-none"
            >
              {f.label}
            </button>
          ))}
        </div>
      ))}
    </DropMenu>
  );
}

function FilterPill({
  item,
  field,
  labels,
  onEdit,
  onRemove,
}: {
  item: FilterItem;
  field: FilterField;
  labels: FilterBarLabels;
  onEdit: () => void;
  onRemove: () => void;
}) {
  return (
    <span
      data-slot="filter-pill"
      className="inline-flex h-8 max-w-full items-center rounded-full border border-(--badge-info-border) bg-(--badge-info-fill) text-[13px] font-medium text-(--text-primary)"
    >
      <button
        type="button"
        data-filter-trigger={item.key}
        aria-label={labels.editOne(field.label)}
        title={item.text}
        onClick={onEdit}
        className="min-w-0 cursor-pointer truncate rounded-l-full py-1 pr-1 pl-3 hover:underline focus-visible:outline-2 focus-visible:outline-primary"
      >
        {item.text}
      </button>
      <button
        type="button"
        aria-label={labels.removeOne(field.label)}
        onClick={onRemove}
        className="grid size-7 flex-none cursor-pointer place-items-center rounded-full text-(--text-secondary) hover:text-(--text-primary) focus-visible:outline-2 focus-visible:outline-primary [&_svg]:size-3.5"
      >
        <X />
      </button>
    </span>
  );
}

function FilterBar({
  fields,
  menu,
  items,
  labels,
  onApply,
  onRemove,
  onClear,
  search,
  extras,
  actions,
  className,
}: {
  /** Every field the screen declares, keyed lookups for pills and editors. */
  fields: readonly FilterField[];
  /** What the add-filter menu offers now (used fields already removed). */
  menu: (query: string) => {
    section: "column" | "other";
    fields: FilterField[];
  }[];
  items: readonly FilterItem[];
  labels: FilterBarLabels;
  onApply: (key: string, draft: FilterDraft) => void;
  onRemove: (key: string) => void;
  onClear: () => void;
  /** The search box: first control of the row. */
  search?: React.ReactNode;
  /** Controls not yet migrated into the filter menu, beside + Tambah filter. */
  extras?: React.ReactNode;
  /** Actions over the rows on screen (export), at the right. */
  actions?: React.ReactNode;
  className?: string;
}) {
  const rootRef = React.useRef<HTMLDivElement>(null);
  const [menuOpen, setMenuOpen] = React.useState(false);
  const [query, setQuery] = React.useState("");
  const [editing, setEditing] = React.useState<Editing>(null);
  const fieldOf = (key: string) => fields.find((f) => f.key === key);

  const closeEditor = (key: string, refocus: boolean) => {
    setEditing((cur) => (cur?.key === key ? null : cur));
    if (refocus) focusTrigger(rootRef.current, key);
  };

  const newField = editing?.isNew ? fieldOf(editing.key) : undefined;

  return (
    <div
      ref={rootRef}
      data-slot="filter-bar"
      className={cn("mb-5 flex flex-col gap-3", className)}
    >
      <div className="flex flex-wrap items-center gap-2">
        {search}
        <DropMenuWrap
          open={menuOpen || !!newField}
          onClose={() => {
            setMenuOpen(false);
            setEditing((cur) => (cur?.isNew ? null : cur));
          }}
        >
          <Button
            variant="secondary"
            data-filter-trigger="add"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            onClick={() => {
              setEditing((cur) => (cur?.isNew ? null : cur));
              setQuery("");
              setMenuOpen((o) => !o);
            }}
          >
            <Plus />
            {labels.add}
          </Button>
          {menuOpen ? (
            <FilterFieldMenu
              sections={menu(query)}
              labels={labels}
              query={query}
              onQuery={setQuery}
              onPick={(key) => {
                setMenuOpen(false);
                setEditing({ key, isNew: true });
              }}
              onClose={() => {
                setMenuOpen(false);
                focusTrigger(rootRef.current, "add");
              }}
            />
          ) : null}
          {newField ? (
            <FilterEditor
              field={newField}
              labels={labels}
              onApply={(draft) => {
                onApply(newField.key, draft);
                closeEditor(newField.key, true);
              }}
              onClose={() => {
                setEditing(null);
                focusTrigger(rootRef.current, "add");
              }}
            />
          ) : null}
        </DropMenuWrap>
        {extras}
        {actions ? (
          <div className="ml-auto flex flex-wrap items-center gap-2">
            {actions}
          </div>
        ) : null}
      </div>

      {items.length ? (
        <div
          role="group"
          aria-label={labels.activeFilters}
          className="flex flex-wrap items-center gap-2"
        >
          {items.map((item) => {
            const field = fieldOf(item.key);
            if (!field) return null;
            const open = editing?.key === item.key && !editing.isNew;
            return (
              <DropMenuWrap
                key={item.key}
                open={open}
                className="max-w-full"
                onClose={() => closeEditor(item.key, false)}
              >
                <FilterPill
                  item={item}
                  field={field}
                  labels={labels}
                  onEdit={() =>
                    setEditing(open ? null : { key: item.key, isNew: false })
                  }
                  onRemove={() => {
                    onRemove(item.key);
                    closeEditor(item.key, false);
                    focusTrigger(rootRef.current, "add");
                  }}
                />
                {open ? (
                  <FilterEditor
                    field={field}
                    initial={item}
                    labels={labels}
                    onApply={(draft) => {
                      onApply(item.key, draft);
                      closeEditor(item.key, true);
                    }}
                    onRemove={() => {
                      onRemove(item.key);
                      closeEditor(item.key, false);
                      focusTrigger(rootRef.current, "add");
                    }}
                    onClose={() => closeEditor(item.key, true)}
                  />
                ) : null}
              </DropMenuWrap>
            );
          })}
          <Button variant="ghost" size="sm" onClick={onClear}>
            {labels.clearAll}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

export { FilterBar, FilterEditor, FilterFieldMenu, FilterPill };
