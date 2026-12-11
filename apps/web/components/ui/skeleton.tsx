import * as React from "react";

import { cn } from "@/lib/utils";
import { PageTitle } from "@/components/ui/panel";

/* Shimmer skeleton (sk) */
function Skeleton({ className, ...props }: React.ComponentProps<"span">) {
  return (
    <span
      data-slot="skeleton"
      className={cn(
        "block animate-shimmer rounded-[7px] bg-[linear-gradient(90deg,var(--sk-base)_25%,var(--sk-hi)_50%,var(--sk-base)_75%)] bg-size-[200%_100%]",
        className
      )}
      {...props}
    />
  );
}

/**
 * A page title's frame in the skeleton tone: the heading line, optionally the
 * sub line under it, and whatever the page keeps on the right. The lines are
 * the real title's own heights (text-2xl, text-sm) so nothing below shifts when
 * the real title replaces this.
 */
function PageTitleSkeleton({
  sub = false,
  titleClassName = "w-56",
  children,
}: {
  sub?: boolean;
  titleClassName?: string;
  children?: React.ReactNode;
}) {
  return (
    <PageTitle
      aria-hidden="true"
      title={<Skeleton className={cn("h-8", titleClassName)} />}
      sub={sub ? <Skeleton className="h-5 w-72" /> : undefined}
    >
      {children}
    </PageTitle>
  );
}

export { PageTitleSkeleton, Skeleton };
