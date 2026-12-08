/**
 * What the rest of the API takes from the allocation module: the seat a
 * person holds (`allocation`), the board's audit, the fleet scope, induction
 * hold, the unit and person lookups, the spare ride and the not-allocated
 * reasons. The controllers (`index.ts`, `generate.ts`, `import.ts`,
 * `priority.ts`, `actual.ts`) stay behind it. `model.ts` is pure and may be
 * imported on its own, as `libs/schemas.ts` does.
 */

export * from "./allocation";
export * from "./board-audit";
export * from "./fleet-scope";
export * from "./induction-hold";
export * from "./lookups";
export * from "./model";
export * from "./spare-ride";
