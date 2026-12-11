import {
  FormBarSkeleton,
  FormPanelSkeleton,
} from "@/components/ui/form-skeleton";
import { PageTitleSkeleton, Skeleton } from "@/components/ui/skeleton";

/**
 * The add/edit unit form's shape, before the form arrives: one section of
 * fields (code, the six pickers, serial, engine, description) and the save
 * bar. The same gaps as `UnitForm`.
 */
export function UnitFormSkeleton() {
  return (
    <div className="flex flex-col gap-6" aria-busy="true">
      <PageTitleSkeleton sub titleClassName="w-72" />
      <div className="flex flex-col gap-6">
        <FormPanelSkeleton fields={Array.from({ length: 10 }, () => ({}))}>
          <Skeleton className="mt-4 h-5 w-48" />
          <Skeleton className="mt-2 h-5 w-36" />
        </FormPanelSkeleton>
        <FormBarSkeleton />
      </div>
    </div>
  );
}
