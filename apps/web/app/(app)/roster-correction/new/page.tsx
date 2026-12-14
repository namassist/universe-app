import {
  rosterCorrectionReturnTo,
  siteToday,
} from "@/lib/roster-correction-form-rules";
import { RosterCorrectionNew } from "@/components/menus/roster-correction-new";

export const metadata = { title: "Tambah Koreksi Roster" };

/**
 * Reads `returnTo` here, where the URL is known, so the form gets a safe
 * address, and decides the site's today in the server render: the browser's
 * clock is not the site's.
 */
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ returnTo?: string | string[] }>;
}) {
  const { returnTo } = await searchParams;
  return (
    <RosterCorrectionNew
      today={siteToday(new Date())}
      returnTo={rosterCorrectionReturnTo(returnTo)}
    />
  );
}
