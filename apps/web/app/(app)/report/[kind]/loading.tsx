import { REPORT_KINDS } from "@universe/contracts";

import { Panel } from "@/components/ui/panel";
import { PageTitleSkeleton, Skeleton } from "@/components/ui/skeleton";
import { TableSkeleton } from "@/components/ui/table-skeleton";

/* The report's shape: title, the row of tabs, then the panel. A tab is a page
   of its own, so this is what a click on one shows at once. */
export default function Loading() {
  return (
    <div className="flex flex-col gap-6">
      <PageTitleSkeleton sub />
      <div className="flex gap-3 overflow-hidden pb-3" aria-hidden>
        {REPORT_KINDS.map((kind) => (
          <Skeleton key={kind} className="h-7 w-44 flex-none" />
        ))}
      </div>
      <Panel aria-busy="true">
        <div className="mb-5 flex flex-col gap-2">
          <Skeleton className="h-7 w-56" />
          <Skeleton className="h-4 w-80 max-w-full" />
        </div>
        <Skeleton className="mb-3 h-10 w-full" />
        <TableSkeleton />
      </Panel>
    </div>
  );
}
