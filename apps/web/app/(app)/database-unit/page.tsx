import { Suspense } from "react";

import { MenuPage } from "@/components/menus/registry";

export const metadata = { title: "Database Unit" };

/* The Suspense boundary is required: the page keeps its filters in the URL
   (`useUrlFilters` reads `useSearchParams`). */
export default function Page() {
  return (
    <Suspense>
      <MenuPage slug="database-unit" />
    </Suspense>
  );
}
