import { Panel } from "@/components/ui/panel";
import { PageTitleSkeleton, Skeleton } from "@/components/ui/skeleton";
import { TableSkeleton } from "@/components/ui/table-skeleton";

/* The report's shape: its title and description, then the panel. Picking
   another report opens a page of its own, so this is what that shows at once. */
export default function Loading() {
  return (
    <div className="flex flex-col gap-6">
      <PageTitleSkeleton sub />
      <Panel aria-busy="true">
        <Skeleton className="mb-3 h-10 w-full" />
        <TableSkeleton />
      </Panel>
    </div>
  );
}
