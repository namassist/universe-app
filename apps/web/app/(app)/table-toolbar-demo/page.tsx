import { Suspense } from "react";

import { TableToolbarDemo } from "@/components/menus/table-toolbar-demo";

export const metadata = { title: "Table Toolbar" };

/* A development page, not a menu: no sidebar entry and no access slug. It is
   still behind the (app) layout's session check, and it reads no API. To be
   deleted when the first real table moves to the toolbar. The Suspense
   boundary is required: the demo reads `useSearchParams`. */
export default function Page() {
  return (
    <Suspense>
      <TableToolbarDemo />
    </Suspense>
  );
}
