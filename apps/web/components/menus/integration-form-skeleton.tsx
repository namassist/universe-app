import {
  FormBarSkeleton,
  FormPanelSkeleton,
} from "@/components/ui/form-skeleton";
import { PageTitleSkeleton } from "@/components/ui/skeleton";

/**
 * The add integration client page's shape, before it arrives: one section with
 * the name, the access list, the addresses and the dates, and the save bar.
 * The same gaps as `IntegrationForm`.
 */
export function IntegrationFormSkeleton() {
  return (
    <div className="flex flex-col gap-6" aria-busy="true">
      <PageTitleSkeleton sub titleClassName="w-60" />
      <div className="flex flex-col gap-6">
        <FormPanelSkeleton
          fields={[
            { wide: true },
            { wide: true, control: 96 },
            { wide: true, helper: true },
            { wide: true, control: 40 },
          ]}
        />
        <FormBarSkeleton />
      </div>
    </div>
  );
}
