/**
 * Business logic that two or more modules need (ADR-0016).
 * Import it as `@domain`. Re-export every file of the bucket here, or the alias
 * will not see it.
 */
export { scopeNeedsNik } from "./scope";
export { holds, MENU_OF_KIND } from "./catalogue-access";
export {
  currentShift,
  deskShift,
  type Deadlines,
  type ShiftNow,
} from "./shift";
