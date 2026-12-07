/**
 * What the rest of the API takes from the ticket module: issuing a slip (a
 * ticket), the rules that decide whether and where it prints, the ESC/POS
 * layout and the printer check. The controllers (`index.ts`, `printers.ts`,
 * `id-card.ts`) stay behind it.
 */

export * from "./escpos";
export * from "./issue";
export * from "./printer";
export * from "./printer-check";
export * from "./rules";
