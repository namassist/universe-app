import { safeReturnTo } from "@/lib/employees-form-rules";
import { EmployeeForm } from "@/components/menus/employees-form";

export const metadata = { title: "Tambah Karyawan" };

/** Reads `returnTo` here, where the URL is known; the form gets a safe address. */
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ returnTo?: string | string[] }>;
}) {
  const { returnTo } = await searchParams;
  return <EmployeeForm returnTo={safeReturnTo(returnTo)} />;
}
