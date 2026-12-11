import { EmployeeFormSkeleton } from "@/components/menus/employees-form-skeleton";

/** The edit employee form's own loading state: sections of fields, not a table. */
export default function Loading() {
  return <EmployeeFormSkeleton />;
}
