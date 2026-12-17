"use client";

import type { MenuSlug } from "@/lib/access";
import { useRole } from "@/components/providers/role-context";
import { Panel } from "@/components/ui/panel";
import { PageTitleSkeleton, Skeleton } from "@/components/ui/skeleton";
import { StatCardSkeleton } from "@/components/ui/stat-card";

import { DashboardChartsSkeleton } from "./dashboard-charts";

/** The personal strip's shape: a name, a NIK, and the four facts. */
function MeSkeleton() {
  return (
    <Panel aria-hidden="true" className="px-6 py-5">
      <div className="flex flex-wrap items-center gap-x-8 gap-y-4">
        <div className="min-w-0">
          <Skeleton className="h-7 w-44" />
          <Skeleton className="mt-1 h-4 w-20" />
        </div>
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="min-w-0">
            <Skeleton className="h-4 w-20" />
            <Skeleton className="mt-1 h-6 w-24" />
          </div>
        ))}
      </div>
    </Panel>
  );
}

/**
 * What the dashboard will hold, predicted before the payload says so.
 *
 * The request takes 300–600 ms, and for that long the page used to be a
 * title over nothing: every card, the strip and the charts are rendered
 * only once their section has arrived. A placeholder fixes that, but only
 * if it has the page's eventual *shape* — an operator whose whole dashboard
 * is the personal strip must not watch seven cards and four charts appear
 * and then vanish.
 *
 * So the shape is predicted from the grants the shell already holds, which
 * are the same grants the API gates each section on. This is a prediction
 * and nothing more: it decides where grey blocks go for half a second, and
 * the real cards still gate on the payload, never on this. If the two
 * ever disagree the page corrects itself when the data lands — a brief
 * reshape, not a wrong number.
 */
export function DashboardBodySkeleton() {
  const { principal, access, scope } = useRole();
  /* A `self` account is sent its own day and nothing else, whatever its role
     grants, so the strip is the whole prediction. A department without any
     Operator cannot be told apart from here (the people cards are withheld
     for it); it may briefly show their placeholders, which is accepted. */
  const own = scope === "self";
  const holds = (...slugs: MenuSlug[]) =>
    !own && slugs.every((slug) => access(slug));
  const expected = {
    me: principal.kind === "user" && Boolean(principal.nik),
    cards:
      (holds("fit-to-work") ? 2 : 0) +
      (holds("attendance") ? 1 : 0) +
      (holds("fleet-allocation") ? 3 : 0) +
      (holds("unit-status") ? 1 : 0),
    charts: holds("fleet-allocation", "attendance", "fit-to-work"),
  };

  return (
    <>
      {expected.me ? <MeSkeleton /> : null}
      {expected.cards ? (
        <div
          aria-busy="true"
          className="grid grid-cols-4 gap-4 max-xl:grid-cols-2"
        >
          {Array.from({ length: expected.cards }).map((_, i) => (
            <StatCardSkeleton key={i} />
          ))}
        </div>
      ) : null}
      {expected.charts ? <DashboardChartsSkeleton /> : null}
    </>
  );
}

/**
 * The dashboard's shape for the route's loading boundary: its title (the
 * greeting line, the date line and the freshness mark, as skeleton) over the
 * body the page itself draws while its first payload is on the way.
 */
export function DashboardSkeleton() {
  return (
    <div className="flex flex-col gap-6" aria-busy="true">
      <PageTitleSkeleton sub titleClassName="w-96">
        <Skeleton className="h-7 w-40" />
      </PageTitleSkeleton>
      <DashboardBodySkeleton />
    </div>
  );
}
