/**
 * What the rest of the API takes from the readiness module: the readings
 * (derived from the taps), the ingest of the two sources, the FTW obligation
 * and rules, the arrival window and the scan merge. The verdict logic is
 * `model.ts`, which is pure and may be imported on its own; the controllers
 * (`ingest-sync.ts`, `display.ts`, `scans.ts`) stay behind this file.
 */

export * from "./arrival-window";
export * from "./attendance-scans";
export * from "./derive-readings";
export * from "./ftw-clock";
export * from "./ftw-obliged";
export * from "./ftw-rules";
export * from "./ingest";
export * from "./operator";
export * from "./rows";
