import { t, type TSchema } from "elysia";

/**
 * The paging fields of a list response (ADR-0012): everything matching the
 * search and filters (not this page), the page that was served and its size.
 * A fresh object each call, so no two schemas share one instance.
 */
export const pageFields = () => ({
  total: t.Integer(),
  page: t.Integer(),
  pageSize: t.Integer(),
});

/** A page of a list screen, `{ rows, total, page, pageSize }`. */
export const pageOf = <Row extends TSchema>(row: Row) =>
  t.Object({ rows: t.Array(row), ...pageFields() });
