import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";

import { cn } from "@/lib/utils";

const buttonVariants = cva(
  "inline-flex flex-none cursor-pointer items-center justify-center gap-2 rounded-control border border-transparent text-sm font-semibold whitespace-nowrap text-(--text-primary) transition-[box-shadow,background-color,border-color,transform] duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:cursor-not-allowed [&_svg]:size-[15px] [&_svg]:flex-none",
  {
    variants: {
      variant: {
        primary:
          "bg-(image:--gradient-cta) font-bold text-on-cta shadow-(--glow-cta) hover:-translate-y-px hover:bg-(image:--gradient-cta-hover) hover:shadow-[0_10px_28px_rgba(0,212,255,.5)] disabled:translate-y-0 disabled:bg-(--fill-hover-strong) disabled:bg-none disabled:text-(--text-disabled) disabled:shadow-none",
        secondary:
          "border-(--border-btn-secondary) bg-(--fill-hover) font-medium backdrop-blur-xl hover:border-[rgba(0,212,255,.45)] hover:bg-(--divider)",
        destructive:
          "border-(--badge-danger-border) bg-(--badge-danger-fill) text-danger-text hover:border-[rgba(252,60,59,.6)] hover:bg-[rgba(252,60,59,.28)] disabled:border-[rgba(252,60,59,.15)] disabled:bg-[rgba(252,60,59,.06)] disabled:text-[rgba(255,122,121,.4)]",
        ghost:
          "bg-transparent font-medium text-(--text-secondary) hover:bg-(--fill-hover) hover:text-(--text-primary)",
      },
      size: {
        default: "h-10 px-4",
        sm: "h-9 px-4 text-[13px]",
        icon: "size-9 p-0",
      },
    },
    defaultVariants: {
      variant: "primary",
      size: "default",
    },
  }
);

export type ButtonProps = React.ComponentProps<"button"> &
  VariantProps<typeof buttonVariants> & {
    /** Busy: a spinner in place of the content, same size, clicks ignored. */
    pending?: boolean;
  };

/* The pending look and behaviour, shared by the buttons that take `pending`.
   The content stays in the layout but hidden, so the width does not change;
   the spinner is laid over it and only animates through CSS, so it keeps
   turning while the main thread is busy. A click is swallowed rather than the
   button disabled: it stays focusable and keeps its colours, and a submit
   button does not submit. */
function pendingProps(
  pending: boolean | undefined,
  onClick: React.MouseEventHandler<HTMLButtonElement> | undefined
) {
  return {
    "aria-busy": pending || undefined,
    "data-pending": pending || undefined,
    onClick: pending
      ? (e: React.MouseEvent<HTMLButtonElement>) => e.preventDefault()
      : onClick,
  };
}

function PendingContent({
  pending,
  children,
}: {
  pending: boolean | undefined;
  children: React.ReactNode;
}) {
  if (!pending) return children;
  return (
    <>
      <span className="invisible contents">{children}</span>
      <Spinner className="absolute inset-0 m-auto border-current/25 border-t-current" />
    </>
  );
}

function Button({
  className,
  variant,
  size,
  pending,
  onClick,
  children,
  ...props
}: ButtonProps) {
  return (
    <button
      data-slot="button"
      className={cn(
        buttonVariants({ variant, size }),
        pending && "relative cursor-progress",
        className
      )}
      {...props}
      {...pendingProps(pending, onClick)}
    >
      <PendingContent pending={pending}>{children}</PendingContent>
    </button>
  );
}

/* Tombol ikon 36px (btn-icon kit kontrol) — danger mengubah hover ke merah */
function IconButton({
  className,
  danger,
  pending,
  onClick,
  children,
  ...props
}: React.ComponentProps<"button"> & { danger?: boolean; pending?: boolean }) {
  return (
    <button
      data-slot="icon-button"
      className={cn(
        "inline-flex size-9 flex-none cursor-pointer items-center justify-center rounded-control border border-(--glass-1-border) bg-(--fill-subtle) transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary [&_svg]:size-4 [&_svg]:text-(--text-secondary)",
        danger
          ? "hover:border-(--badge-danger-border) hover:bg-(--badge-danger-fill) [&:hover_svg]:text-danger-text"
          : "hover:border-[rgba(0,212,255,.4)] hover:bg-[rgba(0,212,255,.14)] [&:hover_svg]:text-primary-bright",
        pending && "relative cursor-progress",
        className
      )}
      {...props}
      {...pendingProps(pending, onClick)}
    >
      <PendingContent pending={pending}>{children}</PendingContent>
    </button>
  );
}

function Spinner({ className }: { className?: string }) {
  return (
    <span
      className={cn(
        "size-[15px] flex-none animate-rot rounded-full border-2 border-(--border-btn-secondary) border-t-current",
        className
      )}
    />
  );
}

export { Button, IconButton, Spinner, buttonVariants };
