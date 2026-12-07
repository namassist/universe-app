/**
 * The evening before: what the PLAN says for the person's next shift
 * (docs/prd.md, Mobile app → Notifications on the phone; O3
 * `plan-reminder`).
 *
 * Fired by the `plan-notice` stage (19:00 by default, editable on the
 * Timeline, owner 2026-12-04) for the next start of its shift, to everybody
 * rostered to it whom allocation is about. Each is told holder and unit, or
 * spare, read exactly as the app's "Unit saya" reads it before a board
 * exists: `planFacts` then `standing` in the plan phase. It is never the
 * seat, which only the board gives at `spare-validate`, and the push says
 * "belum final" (PRD rule: no seat ahead of the slip).
 */

import type { PlanReminderParams, ShiftKind } from "@universe/contracts";

import { planFacts, standing } from "../modules/mobile/service";
import { notAllocatedReason } from "../not-allocated";
import type { PushSender } from "../person-notify";
import { peopleByIds } from "../routes/fleet-allocation";
import { announce, type Announced } from "./announce";
import { rosteredTo } from "./finger-open";

/**
 * People read at once: each reading is a few small queries. Well under the
 * pool's ten connections (`db/index.ts`), so the 19:00 run never starves
 * the requests being served beside it (database review, 2026-12-04).
 */
const READ_CONCURRENCY = 4;

type Person = Awaited<ReturnType<typeof peopleByIds>>[number];

/** What the PLAN says of one person for the shift, as the app would. */
async function planFor(
  person: Person,
  date: string,
  shift: ShiftKind
): Promise<PlanReminderParams> {
  /* Eligibility on the shift's own date: a SIMPER that runs out tonight does
     not hold the unit tomorrow. */
  const plan = await planFacts(person, { date, shift }, date);
  const stood = standing({
    notAllocated: null,
    rostered: true,
    plan,
    board: null,
    secondFingerOpen: false,
  });
  return stood.status === "holder" && stood.seat
    ? { role: "holder", unit: stood.seat.unit }
    : { role: "spare", unit: null };
}

export async function announcePlanReminders(
  date: string,
  shift: ShiftKind,
  now = new Date(),
  sender?: PushSender
): Promise<Announced | null> {
  const rostered = await rosteredTo(date, shift);
  const people = (await peopleByIds(rostered)).filter(
    (p) =>
      notAllocatedReason({
        status: p.statusValue,
        fleetAllocation: p.fleetAllocation,
      }) === null
  );
  if (!people.length) return null;

  const plans: { employeeId: string; params: PlanReminderParams }[] = [];
  for (let i = 0; i < people.length; i += READ_CONCURRENCY) {
    const batch = people.slice(i, i + READ_CONCURRENCY);
    plans.push(
      ...(await Promise.all(
        batch.map(async (person) => ({
          employeeId: person.id,
          params: await planFor(person, date, shift),
        }))
      ))
    );
  }

  return announce(
    plans.map(({ employeeId, params }) => ({
      employeeId,
      kind: "plan-reminder" as const,
      date,
      shift,
      params,
      dedupeKey: `${employeeId}|plan-reminder|${date}|${shift}`,
      availableAt: now,
    })),
    { now, sender }
  );
}
