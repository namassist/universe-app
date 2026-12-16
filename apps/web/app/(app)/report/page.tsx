import { redirect } from "next/navigation";

import { REPORT_KINDS } from "@universe/contracts";

/* Laporan has no page of its own: the menu opens the first report, and the
   others are a pick away from its title (spec #214, revised on review). */
export default function Page() {
  redirect(`/report/${REPORT_KINDS[0]}`);
}
