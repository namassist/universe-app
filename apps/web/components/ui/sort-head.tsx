import * as React from "react";
import { ChevronDown, ChevronsUpDown, ChevronUp } from "lucide-react";

import type { Sort } from "@universe/contracts";

import { TableHead } from "@/components/ui/table";

/**
 * A column header that sorts the whole result on the server (ADR-0012): the
 * click is first direction, reverse, default, and `aria-sort` says which.
 */
export function SortHead({
  label,
  column,
  sort,
  onSort,
}: {
  label: React.ReactNode;
  column: string;
  sort: Sort | null | undefined;
  onSort: (column: string) => void;
}) {
  const active = sort?.column === column ? sort.direction : null;
  return (
    <TableHead
      aria-sort={
        active ? (active === "asc" ? "ascending" : "descending") : "none"
      }
    >
      <button
        type="button"
        onClick={() => onSort(column)}
        className="inline-flex cursor-pointer items-center gap-1.5 uppercase hover:text-(--color-primary-bright)"
      >
        {label}
        {active === "asc" ? (
          <ChevronUp className="size-3.5" />
        ) : active === "desc" ? (
          <ChevronDown className="size-3.5" />
        ) : (
          <ChevronsUpDown className="size-3.5 text-(--text-tertiary)" />
        )}
      </button>
    </TableHead>
  );
}
