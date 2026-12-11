import { Panel, PanelFoot, Toolbar } from "@/components/ui/panel";
import { PageTitleSkeleton, Skeleton } from "@/components/ui/skeleton";

/* Column widths of the stage table: name, time, action, shift, status, buttons. */
const COLUMNS = ["w-40", "w-14", "w-32", "w-20", "w-20", "w-16"];
const ROWS = 10;

/**
 * The timeline's shape, before the page arrives: its title with the two
 * actions, then a panel holding the toolbar, a stage table of ten rows, and
 * the footer with its pager. `ui/table` draws a 40px header (py-3 over text-xs)
 * and 61px rows (py-3 around the 36px icon buttons, plus the divider), matched here row for
 * row so the table does not shift when it replaces this.
 */
export function TimelineSkeleton() {
  return (
    <div className="flex flex-col gap-6" aria-busy="true">
      <PageTitleSkeleton sub>
        <div className="flex flex-wrap items-center gap-3">
          <Skeleton className="h-10 w-36" />
          <Skeleton className="h-10 w-36" />
        </div>
      </PageTitleSkeleton>

      <Panel aria-hidden="true">
        <Toolbar>
          <Skeleton className="h-7 w-40" />
          <div className="flex flex-wrap items-center justify-end gap-2">
            <Skeleton className="h-10 w-[240px]" />
            <Skeleton className="h-10 w-[160px]" />
          </div>
        </Toolbar>
        <div className="flex flex-col">
          <div className="flex h-10 items-center gap-6 px-4">
            {COLUMNS.map((w, i) => (
              <Skeleton key={i} className={`h-3 ${w}`} />
            ))}
          </div>
          {Array.from({ length: ROWS }).map((_, r) => (
            <div
              key={r}
              className="flex h-[61px] items-center gap-6 border-b border-(--divider) px-4"
            >
              {COLUMNS.map((w, i) => (
                <Skeleton key={i} className={`h-4 ${w}`} />
              ))}
            </div>
          ))}
        </div>
        <PanelFoot>
          <Skeleton className="h-5 w-56" />
          <Skeleton className="h-9 w-72" />
        </PanelFoot>
      </Panel>
    </div>
  );
}
