import * as React from "react";

import { cn } from "@/lib/utils";

/* Panel kaca G1 — sidebar, TableCard, section.
   backdrop-filter membuat stacking context; `relative` + z-30 saat ada
   combobox terbuka mengangkat panel itu di atas panel saudara di bawahnya,
   supaya menu (z-80 di dalam panelnya) tidak tertutup. */
function Panel({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="panel"
      className={cn(
        "relative rounded-panel p-6 glass-panel has-[[aria-expanded=true]]:z-30",
        className
      )}
      {...props}
    />
  );
}

/* Toolbar panel: judul kiri + grup kontrol kanan */
function Toolbar({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="toolbar"
      className={cn(
        "mb-5 flex flex-wrap items-center justify-between gap-3",
        className
      )}
      {...props}
    />
  );
}

function ToolbarTitle({ className, ...props }: React.ComponentProps<"h2">) {
  return (
    <h2
      data-slot="toolbar-title"
      className={cn("mr-auto text-xl font-semibold", className)}
      {...props}
    />
  );
}

/* min-w-0: on a narrow screen the group wraps its controls instead of
   holding the toolbar (and the page) at the width of its widest one (#210). */
function ToolbarGroup({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="toolbar-group"
      className={cn(
        "flex min-w-0 flex-wrap items-center justify-end gap-2",
        className
      )}
      {...props}
    />
  );
}

/* Footer panel: ringkasan + aksi/pagination */
function PanelFoot({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="panel-foot"
      className={cn(
        "mt-5 flex flex-wrap items-center justify-between gap-3",
        className
      )}
      {...props}
    />
  );
}

function FootSum({ className, ...props }: React.ComponentProps<"span">) {
  return (
    <span
      data-slot="foot-sum"
      className={cn(
        "text-sm text-(--text-secondary) [&_b]:font-semibold [&_b]:text-(--text-primary)",
        className
      )}
      {...props}
    />
  );
}

/* Judul section (panel .sect h2) dengan ikon cyan */
function SectionTitle({ className, ...props }: React.ComponentProps<"h2">) {
  return (
    <h2
      data-slot="section-title"
      className={cn(
        "mb-4 flex items-center gap-2 text-base font-semibold [&_svg]:size-4 [&_svg]:text-primary-bright",
        className
      )}
      {...props}
    />
  );
}

/* Judul halaman + subjudul */
function PageTitle({
  className,
  title,
  titleAction,
  sub,
  children,
  ...props
}: Omit<React.ComponentProps<"div">, "title"> & {
  title: React.ReactNode;
  /** A control that belongs to the title itself, beside it (not in the h1). */
  titleAction?: React.ReactNode;
  sub?: React.ReactNode;
}) {
  return (
    <div
      data-slot="page-title"
      className={cn(
        "flex flex-wrap items-end justify-between gap-4",
        className
      )}
      {...props}
    >
      <div>
        {titleAction ? (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <h1 className="text-2xl font-bold">{title}</h1>
            {titleAction}
          </div>
        ) : (
          <h1 className="text-2xl font-bold">{title}</h1>
        )}
        {sub ? (
          <p className="mt-0.5 text-sm text-(--text-secondary)">{sub}</p>
        ) : null}
      </div>
      {children}
    </div>
  );
}

/* Indikator kesegaran data (fresh + fdot) */
function Fresh({
  className,
  children,
  tone = "live",
  ...props
}: React.ComponentProps<"div"> & {
  /** "stale": the data shown is older than it should be — amber, no glow. */
  tone?: "live" | "stale";
}) {
  return (
    <div
      data-slot="fresh"
      className={cn(
        "flex items-center gap-2 text-xs text-(--text-tertiary)",
        className
      )}
      {...props}
    >
      <span
        className={cn(
          "size-[7px] rounded-full",
          tone === "stale"
            ? "bg-warning"
            : "bg-success shadow-[0_0_6px_rgba(23,206,100,.8)]"
        )}
      />
      {children}
    </div>
  );
}

/* Catatan keterkaitan (dnote) */
function DNote({
  className,
  title,
  children,
  ...props
}: React.ComponentProps<"div"> & { title: React.ReactNode }) {
  return (
    <div
      data-slot="dnote"
      className={cn(
        "rounded-card border border-(--divider) bg-(--fill-subtle) p-4",
        className
      )}
      {...props}
    >
      <b className="mb-1 block text-[13px] font-semibold">{title}</b>
      <p className="text-xs leading-relaxed text-(--text-secondary)">
        {children}
      </p>
    </div>
  );
}

export {
  Panel,
  Toolbar,
  ToolbarTitle,
  ToolbarGroup,
  PanelFoot,
  FootSum,
  SectionTitle,
  PageTitle,
  Fresh,
  DNote,
};
