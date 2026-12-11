import { PageTitleSkeleton, Skeleton } from "@/components/ui/skeleton";

const CARDS = 9;

/** One unit card: code and badges, the requirement badges, the empty crew slot and its action row. */
function UnitCardSkeleton() {
  return (
    <div
      aria-hidden="true"
      className="flex flex-col gap-4 rounded-card p-5 glass-card"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <Skeleton className="h-6 w-20" />
          <Skeleton className="mt-px h-4 w-28" />
        </div>
        <Skeleton className="h-6 w-20" />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Skeleton className="h-6 w-14" />
        <Skeleton className="h-6 w-16" />
      </div>
      <Skeleton className="h-[62px] w-full rounded-icon" />
      <Skeleton className="h-[34px] w-full" />
    </div>
  );
}

/**
 * The allocation board's shape, before the page arrives: the title with its
 * mode switch, the board's reading as one large figure over a hint, the view
 * controls, and the grid of unit cards at the cards' own minimum width. The
 * same gaps as `FleetAllocationInner` and `AllocBoard`.
 */
export function AllocBoardSkeleton() {
  return (
    <div className="flex flex-col gap-6" aria-busy="true">
      <PageTitleSkeleton>
        <Skeleton className="h-[46px] w-48 rounded-control" />
      </PageTitleSkeleton>

      <div className="flex flex-col gap-6" aria-hidden="true">
        <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
          <div className="min-w-0">
            <Skeleton className="h-8 w-64" />
            <Skeleton className="mt-2 h-4 w-96 max-w-full" />
          </div>
          <div className="flex flex-col items-end gap-2">
            <Skeleton className="h-10 w-72" />
            <Skeleton className="h-4 w-80 max-w-full" />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-(--divider) pt-5">
          <div className="flex flex-wrap items-center gap-2">
            <Skeleton className="h-11 w-[780px] max-w-full rounded-control" />
            <Skeleton className="h-10 w-[300px] max-w-full" />
            <Skeleton className="h-10 w-32" />
          </div>
          <Skeleton className="h-10 w-55" />
        </div>

        <div className="grid grid-cols-[repeat(auto-fill,minmax(300px,1fr))] gap-4">
          {Array.from({ length: CARDS }).map((_, i) => (
            <UnitCardSkeleton key={i} />
          ))}
        </div>
      </div>
    </div>
  );
}
