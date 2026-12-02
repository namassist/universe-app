"use client";

import * as React from "react";
import { Check } from "lucide-react";

import { cn } from "@/lib/utils";

/* Menu jatuh header (hdrop/fmenu) — overlay nyaris opaque, posisi kanan-bawah trigger.
   Wrapper harus relative; klik di luar & Escape menutup. */
function DropMenuWrap({
  open,
  onClose,
  className,
  children,
}: {
  open: boolean;
  onClose: () => void;
  className?: string;
  children: React.ReactNode;
}) {
  const ref = React.useRef<HTMLDivElement>(null);
  /* A click that travelled through this subtree in React's tree — which a
     portal's content does (an AsyncSelect panel lives in <body>) even though
     it is outside this div in the DOM. Cleared after the dispatch, so a click
     whose propagation was stopped before `document` cannot linger. */
  const clickedInTree = React.useRef(false);

  React.useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      // The path is fixed when the click is dispatched, so a click whose
      // target removed itself (a list item that swaps the menu for the next
      // step, a button that hides itself) still counts as inside — and a
      // self-removing button elsewhere still counts as outside.
      const inside =
        clickedInTree.current ||
        (ref.current !== null && e.composedPath().includes(ref.current));
      if (!inside) onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("click", onDoc);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("click", onDoc);
      document.removeEventListener("keydown", onKey);
    };
  }, [open, onClose]);

  return (
    <div
      ref={ref}
      onClickCapture={() => {
        clickedInTree.current = true;
        setTimeout(() => {
          clickedInTree.current = false;
        });
      }}
      className={cn("relative", className)}
    >
      {children}
    </div>
  );
}

/* `align` picks the trigger edge the menu hangs from: `end` (default) for the
   header menus at the right of the screen, `start` for a popover that opens
   under a control on the left, such as a Table Toolbar chip. */
function DropMenu({
  open,
  align = "end",
  className,
  role = "menu",
  ...props
}: React.ComponentProps<"div"> & { open: boolean; align?: "start" | "end" }) {
  if (!open) return null;
  return (
    <div
      role={role}
      data-slot="drop-menu"
      className={cn(
        "absolute top-[calc(100%+10px)] z-80 w-70 rounded-icon border border-(--glass-2-border) bg-(--overlay-fill) p-2 shadow-(--shadow-modal)",
        align === "start" ? "left-0" : "right-0",
        className
      )}
      {...props}
    />
  );
}

/* Item menu radio dengan tanda centang kanan */
function DropMenuRadio({
  checked,
  className,
  children,
  ...props
}: React.ComponentProps<"button"> & { checked?: boolean }) {
  return (
    <button
      role="menuitemradio"
      aria-checked={checked}
      className={cn(
        "flex h-9 w-full cursor-pointer items-center gap-3 rounded-lg px-3 text-left text-[13px] font-medium tracking-(--tracking-brand) text-(--text-secondary) hover:bg-(--fill-hover) hover:text-(--text-primary)",
        className
      )}
      {...props}
    >
      {children}
      <Check
        strokeWidth={2.5}
        className={cn(
          "ml-auto size-3.5 flex-none text-(--color-primary-bright)",
          checked ? "opacity-100" : "opacity-0"
        )}
      />
    </button>
  );
}

function DropMenuItem({ className, ...props }: React.ComponentProps<"button">) {
  return (
    <button
      role="menuitem"
      className={cn(
        "flex h-9.5 w-full cursor-pointer items-center gap-3 rounded-lg px-3 text-left text-[13px] font-medium tracking-(--tracking-brand) text-(--text-secondary) hover:bg-(--fill-hover) hover:text-(--text-primary) [&_svg]:size-[15px]",
        className
      )}
      {...props}
    />
  );
}

function DropMenuHeading({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      className={cn(
        "px-3 py-2 text-xs font-semibold tracking-[.05em] text-(--text-tertiary) uppercase",
        className
      )}
      {...props}
    />
  );
}

export { DropMenuWrap, DropMenu, DropMenuRadio, DropMenuItem, DropMenuHeading };
