/**
 * What the rest of the API takes from the notice module: telling people
 * things (notices, push, the person's own notification list), safety notices
 * and photo-submission files. The controllers and the individual notice
 * builders stay behind this file.
 */

export * from "./announce";
export * from "./board";
export * from "./devices";
export * from "./finger-open";
export * from "./notify";
export * from "./person-notify";
export * from "./photos";
export * from "./plan-changed";
export * from "./roster-changed";
export * from "./safety-notices";
export * from "./simper";

/**
 * Not re-exported statically: the reminder reads the PLAN through
 * `modules/mobile/service.ts`, which imports the scheduler, and the scheduler
 * imports this file. Loading it on first use keeps that loop from closing at
 * load time.
 */
export async function announcePlanReminders(
  ...args: Parameters<typeof import("./plan-reminder").announcePlanReminders>
) {
  const { announcePlanReminders } = await import("./plan-reminder");
  return announcePlanReminders(...args);
}
