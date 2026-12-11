import { DashboardSkeleton } from "@/components/menus/dashboard-skeleton";

/** The dashboard's own loading state: its cards and charts, not a table. */
export default function Loading() {
  return <DashboardSkeleton />;
}
