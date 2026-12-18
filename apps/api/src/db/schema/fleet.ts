/**
 * Fleet: the unit register, the formations, the standing PLAN and its
 * trail, and the order vacancies are crewed in.
 */
import { sql } from "drizzle-orm";
import {
  boolean,
  index,
  integer,
  pgEnum,
  pgTable,
  text,
  time,
  timestamp,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";
import {
  PLAN_HISTORY_ACTIONS,
  PLAN_HISTORY_SOURCES,
  UNIT_STATUSES,
} from "@universe/contracts";

import { users } from "./access";
import {
  unitTypes,
  unitModels,
  unitBrands,
  unitClasses,
  simperCodes,
  departments,
} from "./catalogues";
import { employees } from "./people";

export const unitStatus = pgEnum("unit_status", UNIT_STATUSES);
export const planHistoryAction = pgEnum(
  "plan_history_action",
  PLAN_HISTORY_ACTIONS
);
export const planHistorySource = pgEnum(
  "plan_history_source",
  PLAN_HISTORY_SOURCES
);

/**
 * A unit's class, type, model, brand, qualification code, and department are
 * keys rather than the free text they were in the static port (design D2).
 *
 * `onDelete: "restrict"` throughout, following `users.role_id`: a catalogue row
 * in use cannot be deleted, and the API answers 409 with the referencing count.
 * `SET NULL` would be wrong for the same reason it is wrong for roles — a unit
 * with no class is not a meaningful record.
 *
 * Two references are nullable, and in both cases null is a state rather than
 * missing data. `simper_code_id` is absent on a unit that carries no
 * qualification requirement — a wheel excavator in the sample fleet. And
 * `department_id` is absent on a unit no department owns: a company-wide asset,
 * which is a real category here and not a row someone forgot to finish.
 */
export const units = pgTable(
  "units",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    code: text("code").notNull().unique(),
    classId: uuid("class_id")
      .notNull()
      .references(() => unitClasses.id, { onDelete: "restrict" }),
    typeId: uuid("type_id")
      .notNull()
      .references(() => unitTypes.id, { onDelete: "restrict" }),
    modelId: uuid("model_id")
      .notNull()
      .references(() => unitModels.id, { onDelete: "restrict" }),
    brandId: uuid("brand_id")
      .notNull()
      .references(() => unitBrands.id, { onDelete: "restrict" }),
    simperCodeId: uuid("simper_code_id").references(() => simperCodes.id, {
      onDelete: "restrict",
    }),
    departmentId: uuid("department_id").references(() => departments.id, {
      onDelete: "restrict",
    }),
    /**
     * Where this unit is working today, as somebody typed it (owner,
     * 2026-09-04). Null for a unit that is not part of today's operation.
     *
     * On the unit rather than on `fleets`, because the fleet is not the only
     * thing that works somewhere: a dozer, a water truck and a spare digger
     * each have a location and belong to no formation. A fleet's area is its
     * leader's, and every member is held to the same value on write — which is
     * the rule "one fleet cannot span two areas", enforced rather than stored
     * twice.
     */
    workArea: text("work_area"),
    /**
     * The bus or manhaul truck that brings this unit's crew to it.
     *
     * Per unit rather than per fleet (owner, 2026-09-04): transport is
     * reassigned daily and two units of one formation can legitimately ride
     * different vehicles. `restrict`, like every other unit reference here —
     * deleting a vehicle that is somebody's ride is refused with a count.
     */
    transportUnitId: uuid("transport_unit_id").references(
      (): AnyPgColumn => units.id,
      { onDelete: "restrict" }
    ),
    /**
     * A unit that works without a formation and still needs an operator.
     *
     * Dozers, water trucks, manhauls, spare diggers. Set by the Fleet Setting
     * import from a row with no fleet named, and it is what puts such a unit on
     * the board: "in no formation" used to mean "out of allocation", which was
     * right while it meant forklifts and ambulances and wrong once the file
     * started naming these units a work area and a ride.
     */
    fleetSupport: boolean("fleet_support").notNull().default(false),
    serial: text("serial").notNull().default(""),
    engineBrand: text("engine_brand").notNull().default(""),
    description: text("description").notNull().default(""),
    /** Savera Watch — deliberately separate from `active`. */
    ftw: boolean("ftw").notNull().default(false),
    active: boolean("active").notNull().default(true),
    standby: boolean("standby").notNull().default(false),
    breakdown: boolean("breakdown").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    /**
     * When an admin last changed the registry record: create, edit (the active
     * toggle included) or a unit import that created or updated it. The
     * register orders by it, newest first.
     *
     * Set explicitly by those writers, never by a database on-update rule or
     * `$onUpdate`: Unit Status (breakdown, standby), Fleet Setting (work area,
     * transport, fleet support) and the seed also write this table, and those
     * operational changes must not reshuffle the register.
     */
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("units_class_id_idx").on(table.classId),
    index("units_type_id_idx").on(table.typeId),
    index("units_brand_id_idx").on(table.brandId),
    index("units_transport_unit_id_idx").on(table.transportUnitId),
    // The register filters on these too (table-filter-api §3 step 7).
    index("units_model_id_idx").on(table.modelId),
    index("units_simper_code_id_idx").on(table.simperCodeId),
    index("units_department_id_idx").on(table.departmentId),
  ]
);

/**
 * The buses the spare pool rides, as Fleet Setting last set them (owner,
 * 2026-09-15).
 *
 * Not a unit and not a formation: a slip reading UNIT SPARE has nowhere else
 * to read its ride from. At most two, one area between them, replaced whole by
 * every Fleet Setting import — the yard swaps them between shifts. A board
 * copies them when it is built, so a new import for the next shift does not
 * change what this shift's slips say.
 */
export const fleetSpareTransports = pgTable("fleet_spare_transports", {
  id: uuid("id").primaryKey().defaultRandom(),
  transportUnitId: uuid("transport_unit_id")
    .notNull()
    .references(() => units.id, { onDelete: "restrict" }),
  /** Where the spare bus waits — the same on every row. */
  workArea: text("work_area").notNull(),
  /** File order, so the slip names the buses as the admin wrote them. */
  position: integer("position").notNull().default(0),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

/**
 * A bus is not an entity — it is a unit of type BUS with a departure time
 * attached (design D6). `unique` on `unit_id` because a bus has one departure
 * time; a second row for the same unit is a 409, not a second schedule.
 */
export const busSchedules = pgTable("bus_schedules", {
  id: uuid("id").primaryKey().defaultRandom(),
  unitId: uuid("unit_id")
    .notNull()
    .unique()
    .references(() => units.id, { onDelete: "restrict" }),
  departAt: time("depart_at").notNull(),
  active: boolean("active").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

/**
 * A fleet is a leader unit and the haulers that serve it.
 *
 * The leader is a reference to a unit rather than a fleet attribute, and it is
 * `unique`: a unit leads at most one fleet, and "which fleet" is a property of
 * the leader rather than a name someone maintains. The fleet has no name
 * column for the same reason — every screen calls it "Fleet EX8001".
 *
 * **Not necessarily an excavator** (owner, 2026-09-04). It usually is, and the
 * column was called `leader_unit_id` on that assumption; a formation led by a
 * road unit or a dump truck is legitimate, so the column says `leader` and no
 * type is enforced.
 *
 * The fleet holds **no location and no transport of its own**. Both are facts
 * about units — a dozer in no formation has a location and a ride too — so
 * they live on `units`, and a fleet's area is its leader's. The rule that a
 * formation cannot span two areas is enforced when members are written rather
 * than by storing the area a second time here.
 *
 * `onDelete: "restrict"`, following the rest of the schema: deleting a unit
 * that leads a fleet is refused with a count, not silently unlinked.
 */
export const fleets = pgTable("fleets", {
  id: uuid("id").primaryKey().defaultRandom(),
  leaderUnitId: uuid("leader_unit_id")
    .notNull()
    .unique()
    .references(() => units.id, { onDelete: "restrict" }),
  active: boolean("active").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

/**
 * The haulers of one fleet, one row per unit.
 *
 * `unit_id` is `unique` across the whole table, not per fleet: a unit hauls
 * for at most one fleet, and the exclusivity the screen promises ("units of
 * other fleets are hidden") is a fact the database holds rather than a filter
 * the client applies. The digger is deliberately *not* a member row — the
 * route refuses a digger offered as a member, and membership rows die with
 * their fleet (`cascade`) because they are the fleet's edge list, not records
 * in their own right.
 */
export const fleetUnits = pgTable(
  "fleet_units",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    fleetId: uuid("fleet_id")
      .notNull()
      .references(() => fleets.id, { onDelete: "cascade" }),
    unitId: uuid("unit_id")
      .notNull()
      .unique()
      .references(() => units.id, { onDelete: "restrict" }),
  },
  (table) => [index("fleet_units_fleet_id_idx").on(table.fleetId)]
);

/**
 * The standing PLAN pairings — which operators hold which unit, across
 * shifts.
 *
 * At most two operators per unit (one Day, one Night — the route enforces
 * both the count and the opposite-shift rule, which need the roster and so
 * cannot live here). What the table *does* hold: `unique(employee_id)` — an
 * operator holds at most one unit, which is what makes "busy at RD5001" a
 * fact rather than a filter — and `unique(unit_id, employee_id)` against the
 * same pairing twice. `restrict` on both sides: deleting a planned unit or a
 * paired operator is refused with a count, the same as every reference here.
 */
export const fleetPlanSlots = pgTable(
  "fleet_plan_slots",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    unitId: uuid("unit_id")
      .notNull()
      .references(() => units.id, { onDelete: "restrict" }),
    employeeId: uuid("employee_id")
      .notNull()
      .unique()
      .references(() => employees.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("fleet_plan_slots_unit_employee_idx").on(
      table.unitId,
      table.employeeId
    ),
    index("fleet_plan_slots_unit_id_idx").on(table.unitId),
  ]
);

/**
 * Every change to a unit's standing PLAN pairings — who was put on it, who
 * was taken off, by whom, and from where. `fleet_plan_slots` only knows the
 * present; this is how somebody finds the operator a unit had before.
 *
 * Written in the same transaction as the slot write it describes, and read by
 * nothing but the history route: allocation, tickets and the displays keep
 * reading `fleet_plan_slots` alone. Append-only by convention.
 *
 * The operator is kept by `nik` and `name` as they were at the time, with the
 * employee reference beside them set to null if the employee is ever deleted —
 * a trail that blocked removing everyone who once held a unit would be the
 * history governing the register. The unit is `restrict`, like
 * `unit_status_history`: a unit with a past is deactivated, not deleted.
 * The actor is likewise a name kept beside a nullable user reference.
 */
export const fleetPlanHistory = pgTable(
  "fleet_plan_history",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    unitId: uuid("unit_id")
      .notNull()
      .references(() => units.id, { onDelete: "restrict" }),
    employeeId: uuid("employee_id").references(() => employees.id, {
      onDelete: "set null",
    }),
    nik: text("nik").notNull(),
    name: text("name").notNull(),
    action: planHistoryAction("action").notNull(),
    source: planHistorySource("source").notNull(),
    actorUserId: uuid("actor_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    actorName: text("actor_name"),
    /* `clock_timestamp()`, not `now()`: an import move writes its release and
       its assignment in one transaction, and `now()` would stamp both with the
       transaction's start — two rows with no order between them. */
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .default(sql`clock_timestamp()`),
  },
  (table) => [
    index("fleet_plan_history_unit_created_idx").on(
      table.unitId,
      table.createdAt
    ),
  ]
);

/**
 * One committed PLAN import: which file set the default, and who.
 *
 * Kept after the next import replaces the default, as the audit trail of who
 * changed the standing plan and when; the newest row is "the default". The
 * file name and actor are plain text beside a nullable user reference, like
 * `fleet_plan_history`, so removing a user never governs the trail.
 */
export const fleetPlanDefaultImports = pgTable("fleet_plan_default_imports", {
  id: uuid("id").primaryKey().defaultRandom(),
  fileName: text("file_name").notNull(),
  actorUserId: uuid("actor_user_id").references(() => users.id, {
    onDelete: "set null",
  }),
  actorName: text("actor_name"),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

/**
 * The saved default PLAN: the whole pairing list the last import named.
 *
 * Importing no longer writes the live plan (`fleet_plan_slots`); it replaces
 * these rows, and an explicit Reset brings the live plan back to them. That
 * keeps a mid-shift edit on the board from being silently overwritten by a
 * file, while still giving the owner one place to return to.
 *
 * Every commit deletes all rows and inserts the file's, so the table only ever
 * holds one import's pairings; `import_id` cascades from the import row for
 * that reason alone (an import row is never deleted today). The operator is
 * kept by `nik` and `name` as they were at import, with the employee reference
 * set to null if the employee is deleted, so a stale default is listed by
 * Reset as "employee deleted" instead of blocking the deletion. The unit is
 * `restrict`, like every other unit reference. `unique(employee_id)` keeps one
 * unit per operator; nulls are distinct, so deleted employees do not collide.
 */
export const fleetPlanDefaults = pgTable(
  "fleet_plan_defaults",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    importId: uuid("import_id")
      .notNull()
      .references(() => fleetPlanDefaultImports.id, { onDelete: "cascade" }),
    unitId: uuid("unit_id")
      .notNull()
      .references(() => units.id, { onDelete: "restrict" }),
    employeeId: uuid("employee_id").references(() => employees.id, {
      onDelete: "set null",
    }),
    nik: text("nik").notNull(),
    name: text("name").notNull(),
  },
  (table) => [
    uniqueIndex("fleet_plan_defaults_employee_idx").on(table.employeeId),
    index("fleet_plan_defaults_unit_id_idx").on(table.unitId),
  ]
);

/**
 * Every status change a unit has been through, newest first on read.
 *
 * The unit's *current* status stays derived from the two flags on `units` —
 * this table is the answer to "since when, and why", which the flags cannot
 * hold. `reason` is `notNull` because the route refuses a change without one:
 * a breakdown with no stated cause is a row the morning meeting cannot act
 * on. Append-only by convention — nothing updates or deletes a history row
 * (removing its actor clears `actor_user_id`, by the foreign key, and nothing
 * else).
 */
export const unitStatusHistory = pgTable(
  "unit_status_history",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    unitId: uuid("unit_id")
      .notNull()
      .references(() => units.id, { onDelete: "restrict" }),
    status: unitStatus("status").notNull(),
    reason: text("reason").notNull(),
    /* Who made the change (#204), whichever screen it came from. A name kept
       beside a nullable user reference, like `fleet_plan_history`: removing a
       user never governs the trail, and the name still says who it was. Rows
       older than the columns have neither — who made them is not known. */
    actorUserId: uuid("actor_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    actorName: text("actor_name"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("unit_status_history_unit_created_idx").on(
      table.unitId,
      table.createdAt
    ),
  ]
);

/**
 * How the allocation engine breaks a tie between two vacant units.
 *
 * The engine fills vacancies in unit-code order, which is not a decision about
 * which machine matters — it is an accident of naming, and at this site a
 * systematically unlucky one: excavator codes run smallest-first, so the
 * biggest diggers were reliably crewed last. The yard's rule is the opposite.
 *
 * **The row is a unit description.** It was a (class, SIMPER code) pair, which
 * existed only because the class was too coarse — `SMALLDIGGER` spanned a
 * 20-tonne machine and a 47-tonne one, so the licence had to stand in for a
 * size the class would not give. The register's `deskripsi` column carries the
 * size directly (`EXCAVATOR200T`, `REARDUMP60T`), so the workaround can go: 35
 * rows instead of 52, and each one is a size rather than a size-and-licence.
 *
 * Machines that share a description share a rank, licences included. Four
 * codes sit under `EXCAVATOR200T`, and they are all ~200-tonne excavators —
 * ranking them equal is the honest reading, and which of them a given operator
 * may drive is settled by eligibility, not by this order.
 *
 * **`rank` is a priority, not a size.** Nobody has to decide whether a 60t
 * dozer is "bigger" than a 100t dump truck; they decide which to crew first
 * when operators are short. One ordering across every type, not one per type:
 * 342 operators here hold both DUMP TRUCK and REAR DUMP TRUCK codes, so a
 * per-type list would leave the commonest comparison of all undefined.
 *
 * Matched exactly, not case-folded. `description` is free text on the unit
 * rather than a catalogue, so nothing guarantees two spellings mean one thing
 * — and a description whose spelling changes in an import turns up on the
 * screen unranked, which is visible, rather than quietly matching something it
 * should not.
 *
 * Absence means unranked, never rank zero: a description nobody has ordered
 * yet sorts last and is shown as such, so a newly imported machine cannot
 * inherit top priority by accident.
 */
export const allocationPriorities = pgTable(
  "allocation_priorities",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** Exactly as `units.description` spells it. */
    description: text("description").notNull(),
    /** 1 is crewed first. Contiguous by convention; the reorder rewrites all. */
    rank: integer("rank").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("allocation_priorities_description_unique").on(
      table.description
    ),
    index("allocation_priorities_rank_idx").on(table.rank),
  ]
);

export type UnitRow = typeof units.$inferSelect;
export type BusScheduleRow = typeof busSchedules.$inferSelect;
