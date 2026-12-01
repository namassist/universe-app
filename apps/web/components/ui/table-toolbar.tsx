"use client";

import * as React from "react";
import {
  Calendar as CalendarIcon,
  ChevronDown,
  Download,
  List,
  ListFilter,
  Lock,
  Search,
  Type,
  X,
} from "lucide-react";

import { fmt, useI18n } from "@/lib/i18n";
import {
  addableFields,
  applyFilter,
  blankFilter,
  canClear,
  chipValue,
  clearFilters,
  isAtDefault,
  removeFilter,
  type Filter,
  type FilterField,
  type FilterType,
} from "@/lib/table-filter";
import { cn } from "@/lib/utils";

import { useRangeLabels } from "./calendar";
import { DropMenu, DropMenuWrap } from "./drop-menu";
import { FilterEditor, opLabel } from "./filter-editor";

/* Table Toolbar — baris filter di atas tabel daftar (owner, 2026-12-01).
   Zona kiri: [Tambah Filter] · chip "Kolom operator nilai ×" · Hapus semua.
   Zona kanan: aksi tabel (Export). Komponen ini controlled lewat
   `value`/`onChange` dan tidak tahu URL maupun data: halaman memegang filter
   (biasanya lewat `useUrlFilters`) dan menyaring barisnya sendiri. */

function TableToolbar({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="table-toolbar"
      className={cn("mb-5 flex items-start gap-3", className)}
      {...props}
    />
  );
}

function ToolbarActions({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="toolbar-actions"
      className={cn("flex flex-none items-center gap-2", className)}
      {...props}
    />
  );
}

const pillClass =
  "inline-flex h-9 cursor-pointer items-center gap-2 rounded-control border border-(--border-btn-secondary) bg-(--fill-hover) px-3.5 text-[13px] font-medium text-(--text-primary) backdrop-blur-xl transition-colors hover:border-[rgba(0,212,255,.45)] hover:bg-(--divider) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary [&_svg]:size-[15px] [&_svg]:text-(--text-secondary)";
const pillOnClass =
  "border-[rgba(0,212,255,.45)] bg-(--badge-info-fill) [&_svg]:text-primary-bright";

/** Gap kept between a popover and the viewport edge. */
const VIEWPORT_GAP = 12;

/**
 * A `DropMenu` hung from the start of its trigger, nudged back inside the
 * viewport when it would overflow on the right — a chip near the end of a
 * wrapped row, or the two-month calendar on a narrow screen. Re-measured
 * whenever its own size changes, because the editor inside can widen (a text
 * box, then a calendar) without the popover reopening or re-rendering.
 */
function Popover({
  open,
  label,
  className,
  children,
}: {
  open: boolean;
  label: string;
  className?: string;
  children: React.ReactNode;
}) {
  const ref = React.useRef<HTMLDivElement>(null);
  React.useLayoutEffect(() => {
    const el = ref.current;
    if (!open || !el) return;
    // The margin moves the box without resizing it, so the observer never
    // re-fires on its own adjustment.
    const fit = () => {
      el.style.marginLeft = "";
      const rect = el.getBoundingClientRect();
      const over = rect.right - (window.innerWidth - VIEWPORT_GAP);
      if (over > 0)
        el.style.marginLeft = `${-Math.min(over, rect.left - VIEWPORT_GAP)}px`;
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(el);
    window.addEventListener("resize", fit);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", fit);
    };
  }, [open]);
  return (
    <DropMenu
      ref={ref}
      open={open}
      align="start"
      role="dialog"
      aria-label={label}
      className={cn(
        "top-[calc(100%+8px)] w-max max-w-[calc(100vw-24px)] backdrop-blur-[25px] motion-safe:animate-rise-in",
        className
      )}
    >
      {children}
    </DropMenu>
  );
}

/** `pendingFocus` target for the add button; no field key starts with a dot. */
const ADD = ".add";

type OpenState =
  { kind: "pick" } | { kind: "edit"; key: string; isNew: boolean } | null;

type ToolbarFiltersProps = {
  fields: readonly FilterField[];
  value: readonly Filter[];
  onChange: (next: Filter[]) => void;
  /** Today as `YYYY-MM-DD`, for presets, "today" rings and labels. */
  today: string;
  /** Rows holding one option of a field, printed beside it in the list. */
  count?: (key: string, value: string) => number | undefined;
  className?: string;
};

function ToolbarFilters({
  fields,
  value,
  onChange,
  today,
  count,
  className,
}: ToolbarFiltersProps) {
  const { t } = useI18n();
  const labels = useRangeLabels();
  const [open, setOpen] = React.useState<OpenState>(null);
  const addRef = React.useRef<HTMLButtonElement>(null);
  const chipRefs = React.useRef(new Map<string, HTMLButtonElement>());

  const fieldOf = (key: string) => fields.find((f) => f.key === key);
  const addable = addableFields(fields, value);
  const newField =
    open?.kind === "edit" && open.isNew ? fieldOf(open.key) : undefined;

  /** Closes `which` only if it is still the one open: a click on another
      chip opens that one before this one's outside-click handler runs. */
  const closeIf = (which: (o: NonNullable<OpenState>) => boolean) =>
    setOpen((cur) => (cur && which(cur) ? null : cur));

  /**
   * Where focus goes once the popover has closed and the filters have landed:
   * a chip's key, or `ADD` for the add button. Held until that control is on
   * screen — a filter written to the URL comes back through `useSearchParams`,
   * which need not be the next frame — and dropped when something opens.
   */
  const pendingFocus = React.useRef<string | null>(null);
  React.useEffect(() => {
    const target = pendingFocus.current;
    if (!target) return;
    if (open) {
      pendingFocus.current = null;
      return;
    }
    const el = target === ADD ? addRef.current : chipRefs.current.get(target);
    if (!el) return;
    pendingFocus.current = null;
    el.focus();
  }, [value, open]);

  /** Closes the popover and hands focus to `target` (a chip key or `ADD`). */
  const closeTo = (target: string) => {
    pendingFocus.current = target;
    setOpen(null);
  };

  function apply(filter: Filter) {
    onChange(applyFilter(fields, value, filter));
    closeTo(filter.key);
  }

  function remove(key: string) {
    onChange(removeFilter(fields, value, key));
    // A required chip stays (back at its default); any other is gone, and
    // focus would otherwise land on a button about to unmount.
    closeTo(fieldOf(key)?.required ? key : ADD);
  }

  return (
    <div
      data-slot="toolbar-filters"
      className={cn(
        "flex min-w-0 flex-1 flex-wrap items-center gap-2",
        className
      )}
    >
      {addable.length ? (
        <DropMenuWrap
          open={open?.kind === "pick" || Boolean(newField)}
          onClose={() =>
            closeIf((o) => o.kind === "pick" || (o.kind === "edit" && o.isNew))
          }
        >
          <button
            ref={addRef}
            type="button"
            aria-haspopup="dialog"
            aria-expanded={open?.kind === "pick" || Boolean(newField)}
            onClick={() =>
              setOpen((cur) =>
                cur?.kind === "pick" || (cur?.kind === "edit" && cur.isNew)
                  ? null
                  : { kind: "pick" }
              )
            }
            className={cn(
              pillClass,
              (open?.kind === "pick" || newField) && pillOnClass
            )}
          >
            <ListFilter />
            {t.ttAdd}
          </button>
          <Popover open={open?.kind === "pick"} label={t.ttAdd}>
            <FieldPicker
              fields={addable}
              onPick={(key) => setOpen({ kind: "edit", key, isNew: true })}
              onCancel={() => closeTo(ADD)}
            />
          </Popover>
          <Popover open={Boolean(newField)} label={newField?.label ?? ""}>
            {newField ? (
              <FilterEditor
                key={newField.key}
                field={newField}
                initial={blankFilter(newField)}
                today={today}
                count={count && ((v) => count(newField.key, v))}
                onApply={apply}
                onCancel={() => closeTo(ADD)}
              />
            ) : null}
          </Popover>
        </DropMenuWrap>
      ) : null}

      {value.map((filter) => {
        const field = fieldOf(filter.key);
        if (!field) return null;
        const editing =
          open?.kind === "edit" && !open.isNew && open.key === filter.key;
        const removable =
          !field.locked && !(field.required && isAtDefault(field, filter));
        const op = opLabel(t, field, filter);
        const shown = chipValue(field, filter, { today, labels });
        return (
          <DropMenuWrap
            key={filter.key}
            open={editing}
            onClose={() =>
              closeIf(
                (o) => o.kind === "edit" && !o.isNew && o.key === filter.key
              )
            }
          >
            <span
              data-on={editing}
              className="inline-flex h-9 items-center overflow-hidden rounded-control border border-(--border-btn-secondary) bg-(--fill-hover) transition-colors hover:border-[rgba(0,212,255,.45)] data-[on=true]:border-[rgba(0,212,255,.45)] data-[on=true]:bg-(--badge-info-fill)"
            >
              <button
                ref={(el) => {
                  if (el) chipRefs.current.set(filter.key, el);
                  else chipRefs.current.delete(filter.key);
                }}
                type="button"
                disabled={field.locked}
                title={field.locked ? t.ttLocked : undefined}
                aria-label={
                  field.locked
                    ? undefined
                    : `${fmt(t.ttEdit, { field: field.label })}: ${op} ${shown}`
                }
                aria-haspopup={field.locked ? undefined : "dialog"}
                aria-expanded={field.locked ? undefined : editing}
                onClick={() =>
                  setOpen(
                    editing
                      ? null
                      : { kind: "edit", key: filter.key, isNew: false }
                  )
                }
                className="inline-flex h-full cursor-pointer items-center gap-1.5 px-3 text-[13px] whitespace-nowrap focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary disabled:cursor-default max-sm:px-2.5"
              >
                {field.locked ? (
                  <Lock className="size-3.5 text-(--text-disabled)" />
                ) : null}
                <span className="font-semibold">{field.label}</span>
                {op ? (
                  <span className="text-(--text-tertiary)">{op}</span>
                ) : null}
                {shown ? (
                  <span className="max-w-55 truncate font-semibold text-primary-bright">
                    {shown}
                  </span>
                ) : null}
              </button>
              {removable ? (
                <button
                  type="button"
                  aria-label={fmt(t.ttRemove, { field: field.label })}
                  onClick={() => remove(filter.key)}
                  className="grid h-full cursor-pointer place-items-center border-l border-(--divider) px-2.5 text-(--text-tertiary) hover:bg-(--fill-hover) hover:text-(--text-primary) focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary [&_svg]:size-[15px]"
                >
                  <X />
                </button>
              ) : null}
            </span>
            <Popover open={editing} label={field.label}>
              {editing ? (
                <FilterEditor
                  field={field}
                  initial={filter}
                  today={today}
                  count={count && ((v) => count(field.key, v))}
                  onApply={apply}
                  onCancel={() => closeTo(filter.key)}
                />
              ) : null}
            </Popover>
          </DropMenuWrap>
        );
      })}

      {canClear(fields, value) ? (
        <button
          type="button"
          onClick={() => {
            onChange(clearFilters(fields));
            setOpen(null);
          }}
          className="h-9 cursor-pointer rounded-control px-2.5 text-[13px] font-semibold text-(--text-tertiary) hover:bg-(--fill-hover) hover:text-(--text-primary) focus-visible:outline-2 focus-visible:outline-primary"
        >
          {t.ttClearAll}
        </button>
      ) : null}
    </div>
  );
}

const TYPE_ICON: Record<
  FilterType,
  React.ComponentType<{ className?: string }>
> = { text: Type, date: CalendarIcon, multi: List };
const TYPE_LABEL = {
  text: "ttTypeText",
  date: "ttTypeDate",
  multi: "ttTypeMulti",
} as const;

/** "Tambah Filter": the fields not filtered yet, searchable, arrow keys. */
function FieldPicker({
  fields,
  onPick,
  onCancel,
}: {
  fields: readonly FilterField[];
  onPick: (key: string) => void;
  onCancel: () => void;
}) {
  const { t } = useI18n();
  const [q, setQ] = React.useState("");
  const [hi, setHi] = React.useState(0);
  const list = fields.filter((f) =>
    f.label.toLowerCase().includes(q.trim().toLowerCase())
  );
  const active = Math.min(hi, Math.max(0, list.length - 1));
  const listId = React.useId();

  function onKey(e: React.KeyboardEvent) {
    if (e.key === "Escape") {
      e.stopPropagation();
      onCancel();
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const by = e.key === "ArrowDown" ? 1 : -1;
      setHi((active + by + list.length) % Math.max(1, list.length));
    } else if (e.key === "Enter" && list[active]) {
      e.preventDefault();
      onPick(list[active].key);
    }
  }

  return (
    <div className="w-71" onKeyDown={onKey}>
      <label className="-mt-0.5 mb-1.5 flex h-9.5 items-center gap-2 border-b border-(--divider) px-2.5 text-(--text-tertiary)">
        <Search className="size-[15px] flex-none" />
        <input
          autoFocus
          role="combobox"
          aria-autocomplete="list"
          aria-expanded="true"
          aria-controls={listId}
          aria-activedescendant={
            list[active] ? `${listId}-${list[active].key}` : undefined
          }
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setHi(0);
          }}
          placeholder={t.ttFilterBy}
          aria-label={t.ttFilterBy}
          autoComplete="off"
          className="min-w-0 flex-1 bg-transparent text-sm text-(--text-primary) outline-none placeholder:text-(--text-tertiary)"
        />
      </label>
      <div id={listId} role="listbox" aria-label={t.ttAdd}>
        {list.map((field, i) => {
          const Icon = TYPE_ICON[field.type];
          return (
            <button
              key={field.key}
              id={`${listId}-${field.key}`}
              type="button"
              role="option"
              aria-selected={i === active}
              tabIndex={-1}
              onMouseEnter={() => setHi(i)}
              onClick={() => onPick(field.key)}
              className={cn(
                "flex h-9.5 w-full cursor-pointer items-center gap-2.5 rounded-lg px-2.5 text-left text-[13px] font-medium text-(--text-secondary) [&_svg]:size-[15px]",
                i === active && "bg-(--fill-hover) text-(--text-primary)"
              )}
            >
              <Icon />
              {field.label}
              <span className="ml-auto text-[11px] text-(--text-tertiary)">
                {t[TYPE_LABEL[field.type]]}
              </span>
            </button>
          );
        })}
      </div>
      {list.length ? null : (
        <div className="px-2.5 py-3.5 text-[13px] text-(--text-tertiary)">
          {t.ttNoField}
        </div>
      )}
    </div>
  );
}

type ExportFormat = "xlsx" | "csv" | "pdf";

const FORMAT_META: Record<ExportFormat, { label: string; tile: string }> = {
  xlsx: {
    label: "Excel",
    tile: "border-(--badge-success-border) bg-(--badge-success-fill) text-(--badge-success-text)",
  },
  csv: {
    label: "CSV",
    tile: "border-(--badge-info-border) bg-(--badge-info-fill) text-(--badge-info-text)",
  },
  pdf: {
    label: "PDF",
    tile: "border-(--badge-danger-border) bg-(--badge-danger-fill) text-(--badge-danger-text)",
  },
};

/** "Export ▾": the formats on offer, for the rows the filters leave. */
function ToolbarExport({
  rows,
  formats = ["xlsx", "csv", "pdf"],
  busy,
  onExport,
}: {
  /** Rows the export will hold — the filtered set, not the page. */
  rows: number;
  formats?: readonly ExportFormat[];
  busy?: boolean;
  onExport: (format: ExportFormat) => void;
}) {
  const { t } = useI18n();
  const [open, setOpen] = React.useState(false);
  const triggerRef = React.useRef<HTMLButtonElement>(null);
  const close = React.useCallback(() => setOpen(false), []);
  // The count is bold inside the sentence, wherever the language puts it.
  const [rowsBefore = "", rowsAfter = ""] = t.ttRows.split("{n}");
  return (
    <DropMenuWrap open={open} onClose={close}>
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={busy}
        onClick={() => setOpen(!open)}
        className={cn(
          pillClass,
          "pr-2.5 disabled:cursor-wait",
          open && pillOnClass
        )}
      >
        <Download />
        {t.export}
        <ChevronDown />
      </button>
      <DropMenu
        open={open}
        className="w-45 backdrop-blur-[25px] motion-safe:animate-rise-in"
        onKeyDown={(e) => {
          if (e.key !== "Escape") return;
          e.stopPropagation();
          setOpen(false);
          triggerRef.current?.focus();
        }}
      >
        <div className="px-2 pt-1.5 pb-2 text-xs text-(--text-tertiary)">
          {rowsBefore}
          <b className="font-mono text-(--text-primary)">{rows}</b>
          {rowsAfter}
        </div>
        {formats.map((format) => (
          <button
            key={format}
            type="button"
            role="menuitem"
            disabled={!rows}
            onClick={() => {
              setOpen(false);
              onExport(format);
            }}
            className="flex w-full cursor-pointer items-center gap-3 rounded-[10px] py-1.5 pr-2.5 pl-1.5 text-left hover:bg-(--fill-hover) focus-visible:outline-2 focus-visible:outline-primary disabled:cursor-not-allowed disabled:opacity-45 disabled:hover:bg-transparent"
          >
            <span
              className={cn(
                "grid size-8 flex-none place-items-center rounded-[10px] border font-mono text-[10px] leading-none font-semibold tracking-[.04em]",
                FORMAT_META[format].tile
              )}
            >
              {format.toUpperCase()}
            </span>
            <b className="text-[13px] font-semibold text-(--text-primary)">
              {FORMAT_META[format].label}
            </b>
          </button>
        ))}
        {rows ? null : (
          <div className="-mx-2 mt-1.5 -mb-2 rounded-b-icon border-t border-(--divider) px-4 py-2.5 text-xs text-(--text-tertiary)">
            {t.ttNoRows}
          </div>
        )}
      </DropMenu>
    </DropMenuWrap>
  );
}

export {
  TableToolbar,
  ToolbarFilters,
  ToolbarActions,
  ToolbarExport,
  type ExportFormat,
};
