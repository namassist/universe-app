import { Panel } from "@/components/ui/panel";
import { PageTitleSkeleton, Skeleton } from "@/components/ui/skeleton";
import { TableSkeleton } from "@/components/ui/table-skeleton";

/* Rincian Poin's shape: the title, the operator's header, then the shifts.
   Without it this route would show the leaderboard's own skeleton. */
export default function Loading() {
  return (
    <div className="flex flex-col gap-6">
      <PageTitleSkeleton sub>
        <Skeleton className="h-9 w-44" />
      </PageTitleSkeleton>
      <Panel aria-busy="true">
        <Skeleton className="h-24 w-full" />
      </Panel>
      <Panel aria-busy="true">
        <TableSkeleton />
      </Panel>
    </div>
  );
}
