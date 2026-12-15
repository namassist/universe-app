import {
  FormBarSkeleton,
  FormPanelSkeleton,
} from "@/components/ui/form-skeleton";
import { PageTitleSkeleton, Skeleton } from "@/components/ui/skeleton";

/**
 * The add/edit fleet form's shape, before the form arrives: leader and work
 * area side by side, the member checklist, the rides and the save bar. The same
 * gaps as `FleetForm`.
 */
export function FleetFormSkeleton() {
  return (
    <div className="flex flex-col gap-6" aria-busy="true">
      <PageTitleSkeleton sub titleClassName="w-72" />
      <div className="flex flex-col gap-6">
        <FormPanelSkeleton
          fields={[
            {},
            {},
            { wide: true, control: 224, helper: true },
            { wide: true, control: 96 },
          ]}
        >
          <Skeleton className="mt-4 h-5 w-36" />
        </FormPanelSkeleton>
        <FormBarSkeleton />
      </div>
    </div>
  );
}
