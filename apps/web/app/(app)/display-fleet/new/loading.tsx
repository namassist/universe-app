import { WallFormSkeleton } from "@/components/menus/wall-form-skeleton";

/** The wall form's own loading state: a form, not a table. */
export default function Loading() {
  return <WallFormSkeleton kind="fleet" />;
}
