import { PageTitle, Panel, Toolbar } from "@/components/ui/panel";
import { Skeleton } from "@/components/ui/skeleton";
import { TableSkeleton } from "@/components/ui/table-skeleton";

/**
 * The loading boundary for every admin page. The shell layout stays mounted;
 * only the content area swaps to this shape the moment a navigation starts,
 * and the real page streams in over it. A page title over a list panel, built
 * at the real components' measurements so the swap does not jump.
 */
export default function Loading() {
  return (
    <>
      <PageTitle title={<Skeleton className="h-8 w-56" />} />
      <Panel aria-busy="true">
        <Toolbar>
          <Skeleton className="h-7 w-40" />
          <Skeleton className="h-9 w-64" />
        </Toolbar>
        <TableSkeleton />
      </Panel>
    </>
  );
}
