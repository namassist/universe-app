"use client";

import * as React from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";

import { cn } from "@/lib/utils";

import {
  addDays,
  clickDay,
  dayMark,
  isDisabled,
  monthGrid,
  monthOf,
  shiftMonth,
  stepOf,
  type Month,
  type Selection,
} from "./calendar-model";

/*
 * A two-month calendar for picking one day or a range, with a column of
 * presets the caller supplies. It knows no data and no language: month and day
 * names, the hint and the aria labels come in as props, and the click logic is
 * `calendar-model.ts`. Apply and clear live in the caller (the filter editor's
 * Terapkan), so this only reports the selection and the chosen preset.
 *
 * Keyboard: Tab enters the grid on one day; arrows move by a day or a week,
 * Home/End to the week's ends, PageUp/PageDown by a month; Enter or Space
 * picks. The months follow the focus.
 */

export type CalendarLabels = {
  /** January first, twelve entries. */
  months: readonly string[];
  /** Monday first, seven short names. */
  days: readonly string[];
  prev: string;
  next: string;
  /** What the next click does, by click state. */
  hint: { start: string; end: string; apply: string };
};

export type CalendarPreset = { value: string; label: string };

function Calendar({
  selection,
  onSelectionChange,
  presets = [],
  activePreset = null,
  onPreset,
  min,
  max,
  today,
  labels,
  className,
}: {
  selection: Selection;
  onSelectionChange: (next: Selection) => void;
  presets?: readonly CalendarPreset[];
  /** The preset that is on now, highlighted. */
  activePreset?: string | null;
  onPreset?: (value: string) => void;
  /** ISO dates; days outside them cannot be picked. */
  min?: string;
  max?: string;
  /** An ISO date marked as today, and where the view opens with no selection. */
  today?: string;
  labels: CalendarLabels;
  className?: string;
}) {
  const anchor = selection.start ?? today ?? "1970-01-01";
  const [view, setView] = React.useState<Month>(monthOf(anchor));
  const [focus, setFocus] = React.useState<string>(anchor);
  const rootRef = React.useRef<HTMLDivElement>(null);
  const moved = React.useRef(false);

  // After a keyboard move, the newly focused day takes the real focus.
  React.useEffect(() => {
    if (!moved.current) return;
    moved.current = false;
    rootRef.current
      ?.querySelector<HTMLElement>(`[data-iso="${focus}"]:not([data-out])`)
      ?.focus();
  }, [focus, view]);

  const move = (iso: string) => {
    moved.current = true;
    setFocus(iso);
    const m = monthOf(iso);
    const at = (v: Month) => v.year * 12 + v.month;
    if (at(m) < at(view)) setView(m);
    else if (at(m) > at(view) + 1) setView(shiftMonth(m, -1));
  };

  const onKey = (e: React.KeyboardEvent<HTMLButtonElement>, iso: string) => {
    const dow = (new Date(`${iso}T00:00:00Z`).getUTCDay() + 6) % 7;
    const step: Record<string, string> = {
      ArrowLeft: addDays(iso, -1),
      ArrowRight: addDays(iso, 1),
      ArrowUp: addDays(iso, -7),
      ArrowDown: addDays(iso, 7),
      Home: addDays(iso, -dow),
      End: addDays(iso, 6 - dow),
      PageUp: monthStep(iso, -1),
      PageDown: monthStep(iso, 1),
    };
    const to = step[e.key];
    if (!to) return;
    e.preventDefault();
    move(to);
  };

  const shown = [view, shiftMonth(view, 1)];
  const stepKey = stepOf(selection);

  return (
    <div
      ref={rootRef}
      data-slot="calendar"
      className={cn("flex gap-4", className)}
    >
      {presets.length ? (
        <div
          role="group"
          className="flex w-44 flex-none flex-col gap-1 border-r border-(--divider) pr-3"
        >
          {presets.map((p) => (
            <button
              key={p.value}
              type="button"
              aria-pressed={activePreset === p.value}
              onClick={() => onPreset?.(p.value)}
              className={cn(
                "h-9 cursor-pointer rounded-lg px-3 text-left text-[13px] font-medium whitespace-nowrap text-(--text-secondary) hover:bg-(--fill-hover) hover:text-(--text-primary) focus-visible:outline-2 focus-visible:outline-primary",
                activePreset === p.value &&
                  "border border-(--badge-info-border) bg-(--badge-info-fill) text-(--text-primary)"
              )}
            >
              {p.label}
            </button>
          ))}
        </div>
      ) : null}

      <div className="flex flex-col gap-3">
        <div className="flex gap-6">
          {shown.map((m, i) => (
            <div key={`${m.year}-${m.month}`} className="w-56">
              <div className="mb-2 flex h-8 items-center justify-between">
                {i === 0 ? (
                  <NavButton
                    label={labels.prev}
                    onClick={() => setView(shiftMonth(view, -1))}
                  >
                    <ChevronLeft />
                  </NavButton>
                ) : (
                  <span className="size-8" />
                )}
                <span
                  aria-live="polite"
                  className="text-[13px] font-semibold text-(--text-primary)"
                >
                  {labels.months[m.month]} {m.year}
                </span>
                {i === 1 ? (
                  <NavButton
                    label={labels.next}
                    onClick={() => setView(shiftMonth(view, 1))}
                  >
                    <ChevronRight />
                  </NavButton>
                ) : (
                  <span className="size-8" />
                )}
              </div>
              <div
                role="grid"
                aria-label={`${labels.months[m.month]} ${m.year}`}
              >
                <div role="row" className="grid grid-cols-7">
                  {labels.days.map((d) => (
                    <span
                      key={d}
                      role="columnheader"
                      className="grid h-8 place-items-center text-[11px] font-medium text-(--text-tertiary)"
                    >
                      {d}
                    </span>
                  ))}
                </div>
                {monthGrid(m).map((week) => (
                  <div
                    key={week[0]!.iso}
                    role="row"
                    className="grid grid-cols-7"
                  >
                    {week.map((c) => {
                      if (!c.inMonth)
                        return (
                          <span
                            key={c.iso}
                            role="gridcell"
                            data-iso={c.iso}
                            data-out=""
                            className="h-8"
                          />
                        );
                      const mark = dayMark(selection, c.iso);
                      const off = isDisabled(c.iso, min, max);
                      const chosen = mark.start || mark.end;
                      return (
                        <span key={c.iso} role="gridcell" className="grid">
                          <button
                            type="button"
                            data-iso={c.iso}
                            disabled={off}
                            tabIndex={c.iso === focus ? 0 : -1}
                            aria-pressed={chosen || mark.inside}
                            aria-current={c.iso === today ? "date" : undefined}
                            onFocus={() => setFocus(c.iso)}
                            onKeyDown={(e) => onKey(e, c.iso)}
                            onClick={() => {
                              setFocus(c.iso);
                              onSelectionChange(
                                clickDay(selection, c.iso, min, max)
                              );
                            }}
                            className={cn(
                              "h-8 cursor-pointer text-[13px] text-(--text-primary) hover:bg-(--fill-hover) focus-visible:outline-2 focus-visible:outline-primary disabled:cursor-not-allowed disabled:text-(--text-disabled) disabled:hover:bg-transparent",
                              c.iso === today &&
                                "font-bold text-primary-bright",
                              mark.inside &&
                                "bg-(--badge-info-fill) hover:bg-(--badge-info-fill)",
                              chosen &&
                                "rounded-lg bg-(image:--gradient-cta) font-bold text-on-cta hover:bg-(image:--gradient-cta)"
                            )}
                          >
                            {c.day}
                          </button>
                        </span>
                      );
                    })}
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
        <p
          aria-live="polite"
          className="text-[12px] text-(--text-tertiary)"
          data-step={stepKey}
        >
          {labels.hint[stepKey]}
        </p>
      </div>
    </div>
  );
}

function NavButton({
  label,
  onClick,
  children,
}: {
  label: string;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      className="grid size-8 cursor-pointer place-items-center rounded-lg text-(--text-secondary) hover:bg-(--fill-hover) hover:text-(--text-primary) focus-visible:outline-2 focus-visible:outline-primary [&_svg]:size-4"
    >
      {children}
    </button>
  );
}

/** The ISO date at the same day of the month `n` months on, clamped. */
function monthStep(iso: string, n: number): string {
  const m = shiftMonth(monthOf(iso), n);
  const last = new Date(Date.UTC(m.year, m.month + 1, 0)).getUTCDate();
  const day = Math.min(Number(iso.slice(8, 10)), last);
  return `${m.year}-${String(m.month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

export { Calendar };
