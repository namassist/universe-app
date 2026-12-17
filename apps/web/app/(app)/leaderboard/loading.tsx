import { Panel, Toolbar } from "@/components/ui/panel";
import { PageTitleSkeleton, Skeleton } from "@/components/ui/skeleton";
import { TableSkeleton } from "@/components/ui/table-skeleton";

/* The leaderboard's shape: the title with its period controls, then the panel
   of unit type tabs, the podium (second, first, third) and the ranked table. */
export default function Loading() {
  return (
    <div className="flex flex-col gap-6">
      <PageTitleSkeleton sub>
        <Skeleton className="h-9 w-72" />
      </PageTitleSkeleton>
      <Panel aria-busy="true">
        <Skeleton className="-mt-2 mb-6 h-9 w-full" />
        <div className="mb-8 flex flex-col gap-10 md:grid md:grid-cols-3 md:items-end md:gap-0 md:pt-2">
          <Skeleton className="h-96 md:order-2 md:h-[34rem]" />
          <Skeleton className="h-96 md:order-1 md:h-[30rem]" />
          <Skeleton className="h-96 md:order-3 md:h-[27rem]" />
        </div>
        <Toolbar>
          <Skeleton className="h-7 w-40" />
          <Skeleton className="h-9 w-full sm:w-65" />
        </Toolbar>
        <TableSkeleton />
      </Panel>
    </div>
  );
}
