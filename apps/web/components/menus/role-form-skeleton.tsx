import {
  FormBarSkeleton,
  FormPanelSkeleton,
} from "@/components/ui/form-skeleton";
import { PageTitleSkeleton, Skeleton } from "@/components/ui/skeleton";

/**
 * The add/edit role form's shape, before the form arrives: the name and
 * description, the scope row, a panel of permission rows, and the save bar. The
 * same gaps as `RoleForm`.
 */
export function RoleFormSkeleton() {
  return (
    <div className="flex flex-col gap-6" aria-busy="true">
      <PageTitleSkeleton sub titleClassName="w-72" />
      <div className="flex flex-col gap-6">
        <FormPanelSkeleton fields={[{}, {}]}>
          <Skeleton className="mt-5 h-9 w-full" />
        </FormPanelSkeleton>
        <FormPanelSkeleton fields={[]}>
          <div className="flex flex-col gap-1">
            {Array.from({ length: 10 }, (_, i) => (
              <Skeleton key={i} className="h-10 w-full" />
            ))}
          </div>
        </FormPanelSkeleton>
        <FormBarSkeleton />
      </div>
    </div>
  );
}
