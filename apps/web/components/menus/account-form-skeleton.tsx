import {
  FieldSkeleton,
  FormBarSkeleton,
  FormPanelSkeleton,
} from "@/components/ui/form-skeleton";
import { PageTitleSkeleton, Skeleton } from "@/components/ui/skeleton";

/**
 * The add/edit account form's shape, before the form arrives: the identity
 * section (Nama, Email, NIK), the role section (the checklist, Aktif) and the
 * save bar. The same gaps as `AccountForm`.
 */
export function AccountFormSkeleton() {
  return (
    <div className="flex flex-col gap-6" aria-busy="true">
      <PageTitleSkeleton sub titleClassName="w-64" />
      <div className="flex flex-col gap-6">
        <FormPanelSkeleton fields={[{ wide: true }, { helper: true }, {}]} />
        <FormPanelSkeleton fields={[]}>
          <FieldSkeleton control={132} helper />
          <Skeleton className="mt-4 h-5 w-36" />
        </FormPanelSkeleton>
        <FormBarSkeleton />
      </div>
    </div>
  );
}
