"use client";

import * as React from "react";
import { Lock, Plus, X } from "lucide-react";

import {
  dateRangeError,
  type FilterDraft,
  type FilterFieldDef,
  type PillItem,
} from "@/lib/filters";
import { cn } from "@/lib/utils";

import { Button } from "./button";
import { Calendar } from "./calendar";
import {
  activePreset,
  NO_SELECTION,
  selectionOf,
  selectionToDraft,
  type Selection,
} from "./calendar-model";
import { CheckboxList } from "./checkbox-list";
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
 * Value editors are chosen by `field.type`. Text, choice, set and date exist; a new
 * type adds a case to `FilterValueEditor` and widens `FilterDraft.value`. A
 * `single` field edits one value: radios for a choice, a one-day calendar for
 * a date.
 */

/** Whether a draft says enough to apply. A date preset needs no value. */
function isComplete(field: FilterFieldDef, d: FilterDraft): boolean {
  if (dateRangeError(field, d)) return false;
  if (field.type === "date")
    return (
      field.date?.presets.some((p) => p.value === d.operator) ||
      (d.operator !== "" && d.value !== "")
    );
  if (field.operators.find((o) => o.value === d.operator)?.noValue) return true;
  return d.value.trim() !== "";
}

export type { FilterDraft };

/**
 * An applied filter. `text` is its whole sentence (tooltip, screen readers);
 * `parts` is what the pill draws.
 */
export type FilterItem = PillItem;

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
  activeFilters: string;
  /** Aria label for a pill's ×, from the field's label. */
  removeOne: (field: string) => string;
  /** Aria label for the × of a field with a default, which resets it. */
  resetOne?: (field: string) => string;
  /** Names the lock on a locked field's pill. */
  locked?: string;
  /** Aria label for a pill's body, from the field's label. */
  editOne: (field: string) => string;
  /** Copy for a choice field's checkbox list. */
  choice: {
    searchLabel: string;
    clearLabel: string;
    noMatchLabel: string;
    closeLabel: string;
  };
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
  field: FilterFieldDef;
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
      single={field.single}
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

function FilterValueEditor({
  field,
  value,
  onChange,
  onSubmit,
  label,
  choiceCopy,
}: {
  field: FilterFieldDef;
  value: string;
  onChange: (value: string) => void;
  onSubmit: () => void;
  label: string;
  choiceCopy: FilterBarLabels["choice"];
}) {
  switch (field.type) {
    case "date":
      return null; // `FilterEditor` renders `DateValueEditor` itself.
    case "choice":
    case "set":
      return (
        <CheckboxList
          inline
          single={field.single}
          label={label}
          options={[...(field.options ?? [])]}
          value={value ? value.split(",") : []}
          onChange={(next) => onChange(next.join(","))}
          {...choiceCopy}
        />
      );
    case "text":
      return (
        <Input
          autoFocus
          aria-label={label}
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
  className,
}: {
  field: FilterFieldDef;
  initial?: FilterDraft;
  labels: FilterBarLabels;
  onApply: (draft: FilterDraft) => void;
  onRemove?: () => void;
  onClose: () => void;
  className?: string;
}) {
  const isDate = field.type === "date";
  const [operator, setOperator] = React.useState(
    initial?.operator ?? (isDate ? "" : (field.operators[0]?.value ?? ""))
  );
  const [value, setValue] = React.useState(initial?.value ?? "");
  const noValue = field.operators.find((o) => o.value === operator)?.noValue;
  const empty = !isComplete(field, { operator, value });
  const rangeError = isDate ? dateRangeError(field, { operator, value }) : null;
  const submit = () => {
    if (!empty) onApply({ operator, value: noValue ? "" : value.trim() });
  };
  return (
    <DropMenu
      open
      role="dialog"
      aria-label={field.label}
      className={cn(
        panelClass,
        isDate && "w-auto max-w-[calc(100vw-2rem)]",
        "flex flex-col gap-3",
        className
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
          {/* A single-value field has one operator: nothing to choose. */}
          {field.single ? null : (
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
          )}
          {noValue ? null : (
            <FilterValueEditor
              field={field}
              value={value}
              onChange={setValue}
              onSubmit={submit}
              label={labels.value}
              choiceCopy={labels.choice}
            />
          )}
        </>
      )}
      {rangeError ? (
        <p role="alert" className="text-[13px] text-(--badge-danger-text)">
          {rangeError}
        </p>
      ) : null}
      <div className="flex items-center justify-end gap-2">
        {onRemove && !field.default ? (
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
  className,
}: {
  sections: readonly {
    section: "column" | "other";
    fields: FilterFieldDef[];
  }[];
  labels: FilterBarLabels;
  query: string;
  onQuery: (query: string) => void;
  onPick: (key: string) => void;
  onClose: () => void;
  className?: string;
}) {
  return (
    <DropMenu
      open
      className={cn(
        "right-auto left-0 max-h-96 w-64 overflow-y-auto",
        className
      )}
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

/* The parts of a pill's sentence: field, operator, value chips. */
function PillBody({ item, long }: { item: FilterItem; long?: boolean }) {
  return (
    <>
      <span className="flex-none font-semibold">{item.parts.field}</span>
      {item.parts.operator ? (
        <span
          className={cn(
            "flex-none text-xs font-normal",
            item.parts.negative
              ? "text-(--badge-warning-text)"
              : "text-(--text-tertiary)"
          )}
        >
          {item.parts.operator}
        </span>
      ) : null}
      {item.parts.values.map((v) => (
        <span
          key={v}
          className={cn(
            "min-w-0 truncate rounded-md bg-(--fill-subtle) px-1.5 text-xs",
            long ? "max-w-[420px]" : "max-w-[200px]"
          )}
        >
          {v}
        </span>
      ))}
      {item.parts.more > 0 ? (
        <span className="flex-none rounded-md bg-(--fill-subtle) px-1.5 text-xs text-(--text-secondary)">
          +{item.parts.more}
        </span>
      ) : null}
    </>
  );
}

/* A locked field's pill: it says what applies, with nothing to press. */
function LockedPill({ item, label }: { item: FilterItem; label?: string }) {
  return (
    <span
      data-slot="filter-pill"
      data-locked=""
      title={item.text}
      className="inline-flex h-8 max-w-full items-center gap-1.5 rounded-full border border-(--divider) bg-(--fill-subtle) px-3 text-[13px] font-medium text-(--text-secondary)"
    >
      <PillBody item={item} />
      {/* An image only when the screen names it: a role with no name is read
          out as a nameless graphic. */}
      <Lock
        {...(label
          ? { role: "img", "aria-label": label }
          : { "aria-hidden": true })}
        className="size-3.5 flex-none"
      />
    </span>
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
  field: FilterFieldDef;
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
        className="flex min-w-0 cursor-pointer items-center gap-1.5 rounded-l-full py-1 pr-1 pl-3 hover:bg-(--fill-hover) focus-visible:outline-2 focus-visible:outline-primary"
      >
        <PillBody item={item} long={field.longValues} />
      </button>
      <button
        type="button"
        aria-label={
          item.resettable && labels.resetOne
            ? labels.resetOne(field.label)
            : labels.removeOne(field.label)
        }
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
  addAlign = "start",
  className,
}: {
  /** Every field the screen declares, keyed lookups for pills and editors. */
  fields: readonly FilterFieldDef[];
  /** What the add-filter menu offers now (used fields already removed). */
  menu: (query: string) => {
    section: "column" | "other";
    fields: FilterFieldDef[];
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
  /** Which edge of + Tambah filter its menu and a new filter's editor keep:
      `end` where the button closes a row at the page's right edge. */
  addAlign?: "start" | "end";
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
  /* A screen whose fields are all applied by default or kept from this reader
     has nothing to add; a row of locked pills has nothing to clear. */
  const addable = fields.some((f) => !f.hidden && !f.default);
  const clearable = items.some((i) => !i.locked);
  /* A narrow screen stacks the row from the left, so only a wide one turns. */
  const addPanel = addAlign === "end" ? "sm:right-0 sm:left-auto" : undefined;

  return (
    <div
      ref={rootRef}
      data-slot="filter-bar"
      className={cn("mb-5 flex flex-col gap-3", className)}
    >
      <div className="flex flex-wrap items-center gap-2">
        {search}
        {addable ? (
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
                className={addPanel}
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
                className={addPanel}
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
        ) : null}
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
            if (item.locked)
              return (
                <LockedPill key={item.key} item={item} label={labels.locked} />
              );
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
                    // With nothing to add, the reset pill keeps the focus.
                    focusTrigger(rootRef.current, addable ? "add" : item.key);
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
          {clearable ? (
            <Button variant="ghost" size="sm" onClick={onClear}>
              {labels.clearAll}
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

export { FilterBar, FilterEditor, FilterFieldMenu, FilterPill };
