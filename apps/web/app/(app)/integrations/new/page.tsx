import { safeReturnTo } from "@/lib/integrations-form-rules";
import { IntegrationForm } from "@/components/menus/integration-form";

export const metadata = { title: "Tambah Klien Integrasi API" };

/**
 * Reads `returnTo` here, where the URL is known: the form gets a safe address.
 * Nothing is prefetched, because the form needs no data to paint.
 */
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ returnTo?: string | string[] }>;
}) {
  const { returnTo } = await searchParams;
  return <IntegrationForm returnTo={safeReturnTo(returnTo)} />;
}
