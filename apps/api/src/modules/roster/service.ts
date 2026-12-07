/**
 * What the rest of the API takes from the roster module: which roster
 * document is in force for a person on a day, the registered NIKs, the roster
 * sync and the timeline-edit refusals. The controllers (`index.ts`,
 * `corrections.ts`, `employees.ts`) stay behind it.
 */

export * from "./in-force";
export * from "./registered-niks";
export * from "./sync";
export * from "./timeline-edit";
