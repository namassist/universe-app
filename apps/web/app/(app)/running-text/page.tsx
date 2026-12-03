import { Suspense } from "react";

import { MenuPage } from "@/components/menus/registry";

export const metadata = { title: "Running Text" };

/* The Suspense boundary is required: the page keeps its filters in the URL
   (`useUrlFilters` reads `useSearchParams`). */
export default function Page() {
  return (
    <Suspense>
      <MenuPage slug="running-text" />
    </Suspense>
  );
}
