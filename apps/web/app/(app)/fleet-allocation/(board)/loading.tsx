import { AllocBoardSkeleton } from "@/components/menus/fleet-allocation/board-skeleton";

/**
 * The allocation board's own loading state. The page sits in a route group so
 * the boundary stops at it: the roster detail and import pages beside it are
 * not boards and keep the generic list shape.
 */
export default function Loading() {
  return <AllocBoardSkeleton />;
}
