/**
 * Who is an Operator, as one rule with one home.
 *
 * GLOSSARY: an employee who can be seated on a unit. In data, an active
 * employee whose position is allocated units. It sits beside the FTW-obliged
 * rule (which narrows it further) because the dashboard needs both and a
 * card and a chart that each spelled it their own way would drift apart: the
 * Tidak tap card must equal the Rasio Operator chart's "Belum finger" total.
 *
 * Only `aktif` is allocated, so only `aktif` can be an Operator. A standby
 * employee may be planned and is never seated.
 */

import { sql } from "drizzle-orm";

import { schema } from "../../db/index";

/** The rule as a predicate on `employees`, to drop into an existing `where`. */
export const operatorWhere = sql`(
  ${schema.employees.status} = 'aktif'
  and exists (
    select 1 from ${schema.positions}
    where ${schema.positions.id} = ${schema.employees.positionId}
      and ${schema.positions.fleetAllocation}
  )
)`;
