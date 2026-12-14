import type { WallScreenKind } from "@/lib/walls-url-state";
import {
  FormBarSkeleton,
  FormPanelSkeleton,
} from "@/components/ui/form-skeleton";
import { PageTitleSkeleton } from "@/components/ui/skeleton";

/**
 * The add and edit wall pages' shape, before they arrive: one section with the
 * ID, what the wall shows (a Display Fleet wall has its subject, layout, card
 * and picker), the dwell, the name, the running texts and the save bar. The
 * same gaps as `WallForm`.
 */
export function WallFormSkeleton({ kind }: { kind: WallScreenKind }) {
  return (
    <div className="flex flex-col gap-6" aria-busy="true">
      <PageTitleSkeleton sub titleClassName="w-48" />
      <div className="flex flex-col gap-6">
        <FormPanelSkeleton
          fields={[
            { helper: true },
            ...(kind === "fleet"
              ? [{}, {}, {}, { wide: true, control: 208, helper: true }]
              : []),
            { helper: true },
            {},
            { wide: true, control: 72 },
            { wide: true, control: 24 },
          ]}
        />
        <FormBarSkeleton />
      </div>
    </div>
  );
}
