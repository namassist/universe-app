import * as React from "react";

import { cn } from "@/lib/utils";
import { FormGrid } from "@/components/ui/field";
import { Panel } from "@/components/ui/panel";
import { Skeleton } from "@/components/ui/skeleton";

/* Placeholder form (add/edit) saat halaman datang: bentuknya sama dengan
   Panel + SectionTitle + FormGrid + Field asli, dengan ukuran yang sama,
   supaya halaman tidak melompat saat form sungguhan menggantikannya. */

type FieldSpec = {
  /** Spans both columns of the grid, like a free-text line. */
  wide?: boolean;
  /** The control's height in px: 40 for an input (default), more for a block. */
  control?: number;
  /** Draws the helper line under the control, as `Field`'s `helper` does. */
  helper?: boolean;
};

/** One field: its label line over its control, as `Field` and `Input` draw. */
function FieldSkeleton({
  wide,
  control = 40,
  helper,
  className,
}: FieldSpec & { className?: string }) {
  return (
    <div
      aria-hidden="true"
      className={cn("flex flex-col gap-2", wide && "col-span-full", className)}
    >
      <Skeleton className="h-5 w-28" />
      <Skeleton className="w-full" style={{ height: control }} />
      {helper ? <Skeleton className="h-4 w-56 max-w-full" /> : null}
    </div>
  );
}

/** A form section: a titled panel holding its fields in the form grid. */
function FormPanelSkeleton({
  fields,
  className,
  children,
}: {
  fields: FieldSpec[];
  className?: string;
  /** Whatever sits under the grid, such as a toggle row. */
  children?: React.ReactNode;
}) {
  return (
    <Panel aria-hidden="true" className={className}>
      <Skeleton className="mb-4 h-6 w-40" />
      <FormGrid>
        {fields.map((spec, i) => (
          <FieldSkeleton key={i} {...spec} />
        ))}
      </FormGrid>
      {children}
    </Panel>
  );
}

/** The save bar's frame: the panel strip with its action buttons. */
function FormBarSkeleton({ buttons = 2 }: { buttons?: number }) {
  return (
    <div
      aria-hidden="true"
      className="flex items-center justify-end gap-3 rounded-panel px-6 py-4 glass-panel"
    >
      {Array.from({ length: buttons }).map((_, i) => (
        <Skeleton key={i} className="h-10 w-28" />
      ))}
    </div>
  );
}

export { FieldSkeleton, FormBarSkeleton, FormPanelSkeleton };
export type { FieldSpec };
