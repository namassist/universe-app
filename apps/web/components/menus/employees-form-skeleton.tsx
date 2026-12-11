import {
  FormBarSkeleton,
  FormPanelSkeleton,
} from "@/components/ui/form-skeleton";
import { Panel } from "@/components/ui/panel";
import { PageTitleSkeleton, Skeleton } from "@/components/ui/skeleton";

/**
 * The add/edit employee form's shape, before the form arrives: the photo card
 * beside the employment section, then the three sections under them and the
 * save bar. The same grid and gaps as `EmployeeFields`.
 */
export function EmployeeFormSkeleton() {
  return (
    <div className="flex flex-col gap-6" aria-busy="true">
      <PageTitleSkeleton sub titleClassName="w-80" />
      <div className="flex flex-col gap-6">
        <div className="grid grid-cols-[22rem_1fr] gap-6 max-[1100px]:grid-cols-1">
          <Panel aria-hidden="true">
            <Skeleton className="mb-4 h-6 w-32" />
            <div className="flex flex-col gap-4">
              <Skeleton className="aspect-square w-full rounded-card" />
              <Skeleton className="h-20 w-full" />
            </div>
          </Panel>
          <FormPanelSkeleton
            fields={[
              {},
              { helper: true },
              { helper: true },
              {},
              { helper: true },
              { helper: true },
              {},
              {},
            ]}
          />
        </div>
        <FormPanelSkeleton
          fields={[{}, {}, {}, { wide: true, control: 480, helper: true }, {}]}
        />
        <FormPanelSkeleton
          fields={[{}, {}, {}, { wide: true, control: 88, helper: true }]}
        />
        <FormPanelSkeleton fields={[{}, {}, {}, {}, { wide: true }]} />
        <FormBarSkeleton buttons={3} />
      </div>
    </div>
  );
}
