/**
 * Master data catalogues, spreadsheet-importable: the unit, SIMPER and
 * organisation lists the registers point at.
 */
import { sql } from "drizzle-orm";
import {
  boolean,
  index,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";
import { UNIT_KINDS } from "@universe/contracts";

export const unitKind = pgEnum("unit_kind", UNIT_KINDS);

/**
 * The columns every master catalogue carries.
 *
 * A function rather than a shared object: `pgTable` binds each builder to the
 * table it is declared in, so handing the same builder instance to nine tables
 * would have them fight over one binding.
 */
function catalogueColumns() {
  return {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    active: boolean("active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    /**
     * When an admin last changed the entry: create, edit, activation toggle or
     * an import that updated it. The list orders by it, newest first.
     */
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  };
}

/**
 * Case-insensitive uniqueness (design D11). `Hitachi` alongside `HITACHI` is a
 * data-entry accident in every case, and once both exist half the units point
 * at one and half at the other. The index over `lower(name)` is also what the
 * import's lookup reads, so the index that enforces correctness serves the hot
 * path rather than being a second structure to keep aligned.
 */
function lowerNameUnique(prefix: string, name: AnyPgColumn) {
  return uniqueIndex(`${prefix}_name_lower_idx`).on(sql`lower(${name})`);
}

export const unitTypes = pgTable(
  "unit_types",
  {
    ...catalogueColumns(),
    /**
     * The silhouette the phone draws for units of this type, set by an admin
     * on Master → Jenis Unit (owner, 2026-11-30). `other` until somebody picks
     * one, so a new type never needs a deploy to be shown.
     */
    kind: unitKind("kind").notNull().default("other"),
  },
  (table) => [lowerNameUnique("unit_types", table.name)]
);

export const unitModels = pgTable(
  "unit_models",
  catalogueColumns(),
  (table) => [lowerNameUnique("unit_models", table.name)]
);

export const unitBrands = pgTable(
  "unit_brands",
  catalogueColumns(),
  (table) => [lowerNameUnique("unit_brands", table.name)]
);

export const mess = pgTable("mess", catalogueColumns(), (table) => [
  lowerNameUnique("mess", table.name),
]);

/**
 * `description` defaults to `""` rather than being nullable: the screens render
 * it unconditionally, and "absent" and "empty" mean the same thing here — a
 * nullable column would only add a branch to every consumer.
 */
function describedCatalogueColumns() {
  return {
    ...catalogueColumns(),
    description: text("description").notNull().default(""),
  };
}

export const unitClasses = pgTable(
  "unit_classes",
  describedCatalogueColumns(),
  (table) => [lowerNameUnique("unit_classes", table.name)]
);

/** Permit type — whether a person may operate at all (`F`, `P`). See D4. */
export const simperTypes = pgTable(
  "simper_types",
  describedCatalogueColumns(),
  (table) => [lowerNameUnique("simper_types", table.name)]
);

/**
 * Qualification code — *which* units a person may operate (`EXC 2600`,
 * `OHT 777`). This is what the allocation engine matches a spare against, and
 * what `units.simper_code_id` references. Distinct from `simper_types` (D4).
 */
export const simperCodes = pgTable(
  "simper_codes",
  describedCatalogueColumns(),
  (table) => [lowerNameUnique("simper_codes", table.name)]
);

/**
 * A department belongs to exactly one company, and a position to exactly one
 * department.
 *
 * All three were flat catalogues until the two companies turned out to run
 * different departments and every department to need its own `ADMIN`. Both
 * facts are unrepresentable in a flat list: with one global name index there
 * can be exactly one `ADMIN` and exactly one `MINING OPERATION` in the whole
 * installation, and whichever company or department claimed the name first owns
 * it. The parent key is what makes "the same name under a different parent" a
 * different row.
 *
 * Which is also why the uniqueness moved rather than merely gaining a column:
 * it is `(parent, lower(name))` now, so `UDU / HRM` and `RBS / HRM` coexist and
 * a second `HRM` under the same company is still refused.
 *
 * `restrict` on both, following every other reference here: a company with
 * departments and a department with positions cannot be deleted out from under
 * them, and the master route answers 409 naming what is holding the row.
 *
 * `employees` keeps its own `company_id` even though the department already
 * implies one. The pairing is checked in the route rather than by the schema —
 * a composite foreign key would force `departments` to carry a redundant unique
 * key on `(id, company_id)` for the sake of a constraint the route can state
 * more clearly, and state in the same message as every other validation.
 */
export const departments = pgTable(
  "departments",
  {
    ...describedCatalogueColumns(),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id, { onDelete: "restrict" }),
  },
  (table) => [
    uniqueIndex("departments_company_name_lower_idx").on(
      table.companyId,
      sql`lower(${table.name})`
    ),
    index("departments_company_id_idx").on(table.companyId),
  ]
);

/**
 * The employing company, and the job title (design D5).
 *
 * Both were free-ish text before: company was two hardcoded `<option>`s and
 * position was an open `<Input>` whose value is used to filter. `PT UDU` beside
 * `PT Unggul Dinamika Utama` is a typing accident in every case, and once both
 * exist half the workforce points at one and half at the other. Described
 * catalogues, like `departemen`, rather than a fourth shape.
 */
/**
 * `code` is the short form the site actually speaks in — UDU, RBS. It is a
 * second identity for the same row rather than decoration, so it is unique and
 * required: a company whose code is blank cannot be referred to the way people
 * refer to it, and two companies sharing one code is the ambiguity the code
 * exists to remove.
 */
export const companies = pgTable(
  "companies",
  {
    ...describedCatalogueColumns(),
    code: text("code").notNull(),
  },
  (table) => [
    lowerNameUnique("companies", table.name),
    uniqueIndex("companies_code_lower_idx").on(sql`lower(${table.code})`),
  ]
);

export const positions = pgTable(
  "positions",
  {
    ...describedCatalogueColumns(),
    departmentId: uuid("department_id")
      .notNull()
      .references(() => departments.id, { onDelete: "restrict" }),
    /**
     * Whether someone holding this position is allocated a unit.
     *
     * A property of the *position*, not of the person: whether an operator is
     * in today's allocation is a roster question, but whether a payroll officer
     * could ever be is a question about the job. Keeping it here is what lets
     * the allocation engine ask for candidates without enumerating job titles
     * it would have to be taught again every time one is added.
     *
     * Defaults to false, which is the safe direction: a position nobody has
     * classified yet is left out of allocation rather than silently offered a
     * dump truck.
     */
    fleetAllocation: boolean("fleet_allocation").notNull().default(false),
  },
  (table) => [
    uniqueIndex("positions_department_name_lower_idx").on(
      table.departmentId,
      sql`lower(${table.name})`
    ),
    index("positions_department_id_idx").on(table.departmentId),
  ]
);

export type UnitTypeRow = typeof unitTypes.$inferSelect;
export type UnitModelRow = typeof unitModels.$inferSelect;
export type UnitBrandRow = typeof unitBrands.$inferSelect;
export type MessRow = typeof mess.$inferSelect;
export type UnitClassRow = typeof unitClasses.$inferSelect;
export type SimperTypeRow = typeof simperTypes.$inferSelect;
export type SimperCodeRow = typeof simperCodes.$inferSelect;
export type DepartmentRow = typeof departments.$inferSelect;
export type CompanyRow = typeof companies.$inferSelect;
export type PositionRow = typeof positions.$inferSelect;
