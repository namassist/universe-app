import { Suspense } from "react";

import { MenuPage } from "@/components/menus/registry";

export const metadata = { title: "Monitoring Tap" };

/* The Suspense boundary is required: the page keeps its filters in the URL
   (`useUrlFilters` reads `useSearchParams`). */
export default function Page() {
  return (
    <Suspense>
      <MenuPage slug="monitoring-tap" />
    </Suspense>
  );
}
