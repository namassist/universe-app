/**
 * The morning allocation schedule (design D9).
 *
 * A tick each minute, on second :01, reads the active stages and fires those
 * whose time has arrived. The actions themselves are hooks: `shift-start`,
 * `ftw-deadline`, `finger-in`, `bus-depart`, and `other` are markers;
 * `ftw-ingest` and `finger-ingest` open a readiness-ingest window
 * (`ingest.ts`); `roster-ingest` mirrors the
 * schedule from unggul_att (`roster-sync.ts`) in a single pass, because a
 * roster is not a late-arriving reading and re-pulling it every minute would
 * ask a whole month of another system for nothing; `spare-validate` names work
 * the allocation engine will do and which does not exist yet.
 *
 * Building the trigger before the work it triggers is deliberate. The
 * alternative — persist the rows now, add firing when the engine lands — means
 * the engine's change has to design the scheduler, the locking, and the shared
 * action vocabulary on top of its own complexity. Landing the mechanism against
 * no-ops makes that change an implementation of two functions.
 *
 * The honest cost is that a scheduler firing nothing observable cannot be
 * proven from the UI. It is proven from the log line every dispatch emits, and
 * from `scheduler.test.ts`, which runs two schedulers against one Redis.
 */

import { eq } from "drizzle-orm";
import type {
  AllocationFailure,
  ShiftKind,
  TimelineAction,
} from "@universe/contracts";

import { db, schema, type TimelineStageRow } from "./db/index";
import { env } from "./env";
// Circular on paper (ingest uses localDate from here) — harmless in practice:
// both sides only reach through the binding inside function bodies, never at
// module init.
import { buildBoard, storeBoard } from "./allocation";
import { reconcileInductionHolds } from "./induction-hold";
import { runIngestWindow, type IngestKind } from "./ingest";
import { notify } from "./notify";
import { previousShift, settleShift } from "./modules/points/service";
import { announceBoardNow, releaseDue } from "./person-notify";
import { safely } from "./notices/announce";
import { announceBoardBuilt, announceBoardFailed } from "./notices/board";
import { announceFingerOpen } from "./notices/finger-open";
import { announceSimperExpiries } from "./notices/simper";
import { runRosterSync } from "./roster-sync";
import { fingerInDeadline, ftwDeadline } from "./readiness";
import {
  nextStartDate,
  pullClosesAt,
  shiftGates,
  stageTimeOf,
} from "./stage-time";
import { retimeListenWindow, runListenWindow } from "./live-listener";
import { runPrinterCheck } from "./printer-check";
import { collectOnce, reportLogSizes } from "./device-taps";
import { deriveDate } from "./derive";
import { redis } from "./libs/redis";
import { markSchedulerTick, recordStageRun } from "./ops/stage-log";

/** One tick per minute: the schedule is specified to the minute. */
const TICK_MS = 60_000;

/**
 * Where in the minute a tick lands. Aligned to the clock rather than to the
 * second the process happened to start, which used to fire a 05:26 stage
 * anywhere up to 05:26:59 and moved with every deploy. One second past the
 * boundary, not on it, so a timer firing a hair early cannot read the
 * previous minute and leave the stage for a full minute later.
 */
const TICK_OFFSET_MS = 1_000;

/**
 * How long a claim survives.
 *
 * Longer than a day so a stage claimed just before midnight cannot have its
 * key expire back into eligibility while the same date is still current, and
 * short enough that keys do not accumulate. The key carries the date, so
 * tomorrow asks a different question regardless.
 */
const CLAIM_TTL_SECONDS = 26 * 60 * 60;

/**
 * When the day's SIMPER sweep runs (`notices/simper.ts`), in minutes since
 * midnight: 07:00, office hours, when the permit can be renewed. Not a stage
 * on the timeline: it gates nothing in the muster, and nobody plans around
 * it.
 */
const SIMPER_SWEEP_MINUTES = 7 * 60;
/** Claimed like a stage, so two processes sweep once. */
const SIMPER_SWEEP_CLAIM = "simper-sweep";

/** Exported for the Operations Center, which reads whether a stage fired today. */
export const claimKey = (stageId: string, date: string) =>
  `stage:${stageId}:${date}`;

/** Local calendar date — the schedule is a fact about the site's morning. */
export function localDate(now: Date): string {
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

/** Minutes since local midnight, which is what a `time` column compares to. */
export function minutesOfDay(now: Date): number {
  return now.getHours() * 60 + now.getMinutes();
}

/**
 * Milliseconds until the next tick at second :01. Never zero: a tick landing
 * exactly on :01 schedules the next minute's, not itself again.
 */
export function msUntilNextTick(now: Date): number {
  const intoMinute = now.getTime() % TICK_MS;
  return (TICK_OFFSET_MS - intoMinute + TICK_MS) % TICK_MS || TICK_MS;
}

/** "HH:MM:SS" → minutes since midnight. */
export function stageMinutes(at: string): number {
  const [hours = "0", minutes = "0"] = at.split(":");
  return Number(hours) * 60 + Number(minutes);
}

/* ------------------------------------------------------------- the hooks */

export type Dispatch = {
  /**
   * `shift` is carried, not just the action: two rows now share an action
   * twelve hours apart, so a hook that does real work needs to know which half
   * of the day fired it. `spare-validate` is the one that will — it generates
   * a board for one shift, and reading the clock to guess which would be a
   * second, worse copy of the answer the row already holds.
   */
  stage: Pick<TimelineStageRow, "id" | "name" | "action" | "shift">;
  date: string;
};

type Hook = (dispatch: Dispatch) => Promise<void>;

/** Every dispatch says so, because the log is the only observer today. */
function record(dispatch: Dispatch, note: string, ok = true): void {
  console.log(
    `[scheduler] ${dispatch.date} fired "${dispatch.stage.name}" ` +
      `(${dispatch.stage.action}) — ${note}`
  );
  /* Also kept for the Operations Center. Detached and swallowed: losing a
     line of history must never stop a stage that is doing real work. */
  void recordStageRun({
    date: dispatch.date,
    stage: dispatch.stage,
    note,
    ok,
  }).catch(() => {});
}

const marker: Hook = async (dispatch) => {
  record(dispatch, "marker, no work attached");
};

/**
 * The two ingest stages: fire once here, then `runIngestWindow` keeps
 * re-pulling until the window closes (each pass an idempotent upsert — see
 * `ingest.ts`). The window runs detached: a stage that spends an hour pulling
 * must not hold this tick's loop hostage, and the window logs its own passes
 * and failures, so awaiting it here would add nothing but delay for whatever
 * stage is due in the same minute.
 *
 * **The window ends at its own deadline** — `ftw-ingest` pulls until
 * `ftw-deadline`, `finger-ingest` until `finger-in` — so that opening the
 * muster wider is a decision made on the Timeline screen rather than in a
 * constant here. Before this, both ran a fixed five minutes and the readings
 * tables stood still for the rest of the morning; the wall's two badges could
 * not move because there was nothing new to move them.
 *
 * A deadline the timeline cannot name falls back to that fixed span rather
 * than refusing. `allocate` below refuses on a missing stage and is right to —
 * a board built on a guess is worse than no board. This is the opposite case:
 * pulling nothing empties the readings tables, and every screen and the board
 * itself go down with them. The old five minutes is a safe floor, and the
 * dispatch line says which of the two happened.
 */
const ingest =
  (kind: IngestKind): Hook =>
  async (dispatch) => {
    const endsAt = await pullClosesAt(
      dispatch.stage.action,
      dispatch.stage.shift
    );
    record(
      dispatch,
      endsAt
        ? `ingest window opened (${kind}), pulling until ${timeOfDay(endsAt)}`
        : `ingest window opened (${kind}), no deadline stage to pull until — ` +
            `falling back to ${env.INGEST_WINDOW_MINUTES} minutes`
    );
    void runIngestWindow(kind, endsAt ? { endsAt } : {});
  };

/** "HH:MM" of a moment, for a log line that reads like the timeline screen. */
function timeOfDay(at: Date): string {
  return `${String(at.getHours()).padStart(2, "0")}:${String(
    at.getMinutes()
  ).padStart(2, "0")}`;
}

/**
 * The first day back from leave, put on standby before anything reads status
 * (`induction-hold.ts`). Run after each roster pull and again right before each
 * board, so the board never depends on when the pull was scheduled.
 *
 * Never fatal: a board built without the holds seats somebody who should be at
 * induction, which a supervisor can still move; no board at all leaves the
 * yard with nothing. The failure is logged and the caller carries on.
 */
async function holdInductions(dispatch: Dispatch): Promise<void> {
  try {
    const { held, released, refused } = await reconcileInductionHolds(
      dispatch.date
    );
    if (held || released || refused)
      record(
        dispatch,
        `induction: ${held} back from leave held on standby, ${released} released` +
          (refused ? `, ${refused} refused over the cap` : "")
      );
  } catch (error) {
    console.error(`[scheduler] ${dispatch.date} induction holds failed`, error);
  }
}

/**
 * ── The allocation engine. ────────────────────────────────────────────────
 *
 * Builds the shift's board and stores it: planned operators who passed keep
 * their unit, and the vacancies are filled from the spare pool first come
 * first served. `dispatch.stage.shift` is what says *which* board — two rows
 * carry this action, twelve hours apart.
 *
 * Two refusals rather than a board built on a guess. A stage with no shift
 * cannot say what it is generating, and a shift with no active `finger-in`
 * deadline has no pass rule — inventing either produces a full screen of
 * confident nonsense, which is worse than an empty one and much harder to
 * notice.
 */
const allocate: Hook = async (dispatch) => {
  /**
   * Say so on the notifications page as well as in the log.
   *
   * The log is read by whoever has the server; this is read by whoever runs
   * the muster, which is a different and larger set of people. A board that
   * failed used to be discoverable only by noticing the wall had not changed —
   * and by then the bus has gone.
   *
   * The reason is a code from a closed list, never the thrown error's own
   * text: that text routinely carries a connection string, and this row
   * persists and is read again later by anyone with the menu. What it costs is
   * detail; what it buys is that the detail cannot leak somewhere it should
   * not. The full error stays in the log line beside it.
   */
  const failed = async (reason: AllocationFailure, note: string) => {
    record(dispatch, note, false);
    await notify("allocation-failed", "danger", {
      date: dispatch.date,
      shift: dispatch.stage.shift,
      reason,
    });
    /* And on the Pengawas's phone (P3), from the same closed reason. */
    await safely("board-failed", () =>
      announceBoardFailed(dispatch.date, dispatch.stage.shift, reason)
    );
  };

  const shift = dispatch.stage.shift;
  if (!shift)
    return failed(
      "no-shift",
      "stage carries no shift — cannot tell which board to build; set it on the timeline"
    );

  const deadline = await fingerInDeadline(shift);
  if (!deadline)
    return failed(
      "no-finger-deadline",
      `no active finger-in stage for the ${shift} shift — no deadline, so no pass rule`
    );

  // Refused for the same reason as above, not silently skipped: with no
  // configured `ftw-deadline` there is no such thing as a late upload, and
  // treating every one as punctual would put the afternoon's data on the
  // morning's board.
  const uploadClose = await ftwDeadline(shift);
  if (!uploadClose)
    return failed(
      "no-ftw-deadline",
      `no active ftw-deadline stage for the ${shift} shift — nothing says when an upload is late`
    );

  /*
   * Wrapped from here on because everything past this point talks to the
   * database, and a throw would otherwise reach the tick loop as an unhandled
   * rejection — logged by the runtime, mentioned to nobody, on the one stage
   * whose silence is hardest to notice.
   */
  await holdInductions(dispatch);

  try {
    /* The readings rebuilt from every tap first (2026-09-15). They were only
       rebuilt when a pull stored something new, so a tap heard live seconds
       before the gate — or a whole morning with the pull down — was on the
       slip and missing from the board. */
    await deriveDate(dispatch.date);
    const board = await buildBoard(dispatch.date, shift, deadline, uploadClose);
    await storeBoard(board);
    const crewed = board.slots.filter((s) => s.employeeId).length;
    const spares = board.slots.filter((s) => s.source === "spare").length;
    record(
      dispatch,
      `${shift} board: ${crewed} of ${board.slots.length} units crewed ` +
        `(${spares} from the spare pool)`
    );
    await notify(
      "allocation-generated",
      /* Amber when a unit is left without an operator. Not a failure — the
         board is correct and the yard is short — but the one number on it a
         supervisor may still be able to do something about. */
      crewed < board.slots.length ? "warning" : "success",
      {
        date: dispatch.date,
        shift,
        crewed,
        units: board.slots.length,
        spares,
      }
    );
    /* The Pengawas is told the same on the phone (P1), with the units left
       empty, which is the part they can still act on. */
    await safely("board-built", () =>
      announceBoardBuilt(dispatch.date, shift, {
        crewed,
        units: board.slots.length,
        spares,
        uncrewed: board.slots
          .filter((s) => !s.employeeId)
          .map((s) => s.unitCode),
      })
    );
    /* Each seated person with an account is told their seat: a holder now,
       everybody else at the second finger (`person-notify.ts`). After the
       shared notification, and never able to fail the stage. */
    await announceBoardNow(dispatch.date, shift);
  } catch (error) {
    console.error(`[scheduler] ${shift} board failed to generate`, error);
    await failed(
      "unexpected",
      `${shift} board failed to generate — see the error above`
    );
  }
};

/**
 * ── Collecting taps from the fingerprint machines. ────────────────────────
 *
 * Opens at the changeover and runs until `bus-depart` plus a grace period, and
 * **at no other time**. That bound is the strongest of the guarantees around
 * this feature: for the other twenty-one hours nothing of ours opens a
 * conversation with a machine at all. The prober keeps knocking, but a knock
 * is a TCP connect and a close — it never speaks the protocol and cannot read
 * or delete a record.
 *
 * The size of every machine's log is reported at both ends of that window, so
 * a log that shrank in between is visible by comparing two notifications
 * rather than by watching all day.
 *
 * Detached, like the ingest windows, and for the same reason: a collection that
 * runs for two hours must not hold this tick's loop.
 */
const collect: Hook = async (dispatch) => {
  const shift = dispatch.stage.shift;
  if (!shift)
    return record(
      dispatch,
      "stage carries no shift — cannot tell which muster to collect for",
      false
    );

  const closes = await stageTimeOf("bus-depart", shift);
  if (!closes)
    return record(
      dispatch,
      `no active bus-depart stage for the ${shift} shift — nothing says when collecting should stop, and collecting without an end is the one thing this must not do`,
      false
    );

  const endsAt = new Date();
  const [hours = "0", minutes = "0"] = closes.split(":");
  endsAt.setHours(Number(hours), Number(minutes), 0, 0);
  endsAt.setMinutes(endsAt.getMinutes() + env.DEVICE_COLLECT_GRACE_MINUTES);

  record(
    dispatch,
    `collecting taps until ${timeOfDay(endsAt)}, asking every ${env.DEVICE_COLLECT_SECONDS}s`
  );
  void runCollection(endsAt);
};

/**
 * Ask, pull what grew, sleep, repeat — until the window closes.
 *
 * Reports the log sizes at both ends. The opening report is taken before the
 * first pass so it describes the machines as we found them, not as we left
 * them.
 */
/**
 * When the running collection window closes, or null when none is open.
 *
 * Re-timable for the same reason the listening window is: both are armed
 * earlier in the muster from the bus-departure time as it then read, and an
 * admin may move that time before it arrives.
 */
let collectClosesAt: Date | null = null;

/** Move the running collection window's end; false when none is running. */
export function retimeCollection(endsAt: Date): boolean {
  if (!collectClosesAt) return false;
  collectClosesAt = endsAt;
  return true;
}

/** When taps are being collected until, for whoever asks. */
export const collectionWindowEnd = (): Date | null => collectClosesAt;

async function runCollection(endsAt: Date): Promise<void> {
  const everyMs = env.DEVICE_COLLECT_SECONDS * 1000;
  collectClosesAt = endsAt;
  try {
    await reportLogSizes("start");
    for (;;) {
      /*
       * A failed pass costs one pass, not the window.
       *
       * This used to sit outside the loop, so the first thing to raise ended
       * collection for the rest of the muster — silently, because the board
       * reads `finger_readings` and nothing there looks any different. On
       * 2026-09-12 that turned one oversized insert into a morning with
       * thirty-eight taps in it.
       */
      try {
        const pass = await collectOnce();
        if (pass.stored) {
          /* Rebuilt from the taps rather than amended, and only when new ones
             landed. The rows are a view of the taps, so re-running is how a
             late pull or a manual sync reaches the reading without anything
             having to merge two partial answers. */
          const rebuilt = await deriveDate(localDate(new Date()));
          console.log(`[taps] ${rebuilt} bacaan diturunkan ulang`);
        }
        if (pass.pulled || pass.unreachable || pass.failed)
          console.log(
            `[taps] ${pass.asked} mesin ditanya, ${pass.pulled} ditarik, ` +
              `${pass.stored} tap baru, ${pass.unknownNik} NIK tak dikenal, ` +
              `${pass.unreachable} tidak menjawab, ${pass.failed} gagal, ` +
              `${pass.stale} terlalu lama`
          );
      } catch (error) {
        console.error("[taps] satu pass gagal, jendela diteruskan", error);
      }
      /* Read each pass, so the end can move under a running window. */
      if (Date.now() + everyMs > (collectClosesAt ?? endsAt).getTime()) break;
      await new Promise((r) => setTimeout(r, everyMs));
    }
    await reportLogSizes("end");
  } catch (error) {
    console.error("[taps] collection window failed", error);
  } finally {
    collectClosesAt = null;
  }
}

/**
 * Re-arm a shift's windows against the timeline as it now reads.
 *
 * The muster's two long-running windows — collecting taps, and holding the
 * booths open — are armed once, early, from the bus-departure time of that
 * moment. Moving that time afterwards is a legitimate thing for an admin to
 * do, and until this existed the windows kept the hour they were born with:
 * the taps after it were never pulled, and nothing on any screen said so.
 *
 * Deliberately **not** a re-run of the stage hooks. Re-firing `spare-validate`
 * would rebuild the allocation board, discarding hand placements and reseating
 * units already printed on slips — the one thing an admin must never do
 * out of turn (owner, 2026-09-15).
 */
export async function rearmShift(shift: ShiftKind): Promise<{
  collectUntil: string | null;
  listenUntil: string | null;
}> {
  const closes = await stageTimeOf("bus-depart", shift);
  if (!closes) return { collectUntil: null, listenUntil: null };
  const endsAt = todayAt(closes, env.DEVICE_COLLECT_GRACE_MINUTES);

  /* Past already: nothing to hold open, and opening a window that closes in
     the same breath would only churn the machines. */
  if (endsAt.getTime() <= Date.now())
    return { collectUntil: null, listenUntil: null };

  if (!retimeCollection(endsAt)) void runCollection(endsAt);
  if (!retimeListenWindow(endsAt)) void runListenWindow(endsAt);

  return {
    collectUntil: endsAt.toISOString(),
    listenUntil: endsAt.toISOString(),
  };
}

/** "HH:MM:SS" today, optionally pushed on by some minutes. */
function todayAt(clock: string, plusMinutes = 0): Date {
  const at = new Date();
  const [hours = "0", minutes = "0"] = clock.split(":");
  at.setHours(Number(hours), Number(minutes), 0, 0);
  at.setMinutes(at.getMinutes() + plusMinutes);
  return at;
}

/**
 * When a muster stops listening: the bus, plus the collection grace.
 *
 * The same end the periodic pull uses, deliberately. Two windows that closed
 * at different times would be two answers to "is the muster over".
 */
async function listenClosesAt(shift: ShiftKind): Promise<Date | null> {
  const closes = await stageTimeOf("bus-depart", shift);
  return closes ? todayAt(closes, env.DEVICE_COLLECT_GRACE_MINUTES) : null;
}

/**
 * Hold the booths open for this muster.
 *
 * Hung off `finger-ingest` because that is when the first finger opens, and it
 * runs *beside* the Nakula pull that stage already carries rather than
 * replacing it — the two sources run in parallel until the comparison says
 * otherwise.
 *
 * Detached, like the collection window: listening lasts ninety minutes and
 * must not hold the tick's loop.
 */
const listen: Hook = async (dispatch) => {
  const shift = dispatch.stage.shift;
  if (!shift)
    return record(
      dispatch,
      "stage carries no shift — cannot tell which muster to listen for",
      false
    );

  /* A test slip at every booth printer as the first finger opens, so the crew
     sees paper before the queue does (owner, 2026-10-10). Detached: a dead
     printer must not hold the tick, and it never stops the listening below. */
  void runPrinterCheck(shift).catch((error) =>
    console.error("[tes-printer] gagal dijalankan", error)
  );
  /* Everybody rostered to the shift is told the booths are open (O8, P2).
     Detached for the same reason, and never able to stop the listening. */
  void safely("finger-open", () => announceFingerOpen(dispatch.date, shift));

  const endsAt = await listenClosesAt(shift);
  if (!endsAt)
    return record(
      dispatch,
      `no active bus-depart stage for the ${shift} shift — listening without an end is the one thing this must not do`,
      false
    );

  record(dispatch, `listening to the booths until ${timeOfDay(endsAt)}`);
  void runListenWindow(endsAt);
};

/**
 * Score the shift this one's start closes onto the points ledger
 * (`modules/points/service.ts`): the day shift at the night's start, the night at the
 * next day's. The timeline says when; nothing here names a time.
 *
 * Detached, and a failure is logged rather than thrown: points are a record
 * of the muster, and settling them must never hold up the one about to begin.
 *
 * Server log only, never `record`: the Operations Center shows a stage's
 * latest run, and a settle finishing after `collect` would put its note — red
 * on a shift with no board — over collection's own answer for `shift-start`.
 */
function settlePoints(dispatch: Dispatch): void {
  const shift = dispatch.stage.shift;
  /* `collect` has already said why a stage with no shift did nothing. */
  if (!shift) return;
  const key = previousShift(dispatch.date, shift);
  const which = `[scheduler] points for ${key.date} ${key.shift}`;
  void settleShift(key.date, key.shift).then(
    (result) =>
      console.log(
        result.kind === "settled"
          ? `${which}: ${result.rows} operators settled`
          : `${which}: not settled (${result.kind})`
      ),
    (error) => console.error(`${which}: failed to settle`, error)
  );
}

/**
 * The evening's plan reminder (O3, `notices/plan-reminder.ts`): what the PLAN
 * says for the **next start** of the stage's shift, to everybody rostered to
 * it. The only stage about a shift on another day, so it reads that shift's
 * start from the timeline rather than using its own date.
 *
 * Detached once the shift is known: reading the PLAN for a few hundred people
 * must not hold the tick.
 */
const planNotice: Hook = async (dispatch) => {
  const shift = dispatch.stage.shift;
  if (!shift)
    return record(
      dispatch,
      "stage carries no shift — cannot tell which shift's plan to send; set it on the timeline",
      false
    );
  const starts = (await shiftGates())[shift];
  if (!starts)
    return record(
      dispatch,
      `no start time for the ${shift} shift on the timeline — cannot tell which date to announce`,
      false
    );
  const date = nextStartDate(starts, new Date());
  record(
    dispatch,
    `plan for the ${shift} shift of ${date} sent to the rostered`
  );
  /* Loaded here, not at the top: the reminder reads the PLAN through
     `modules/mobile/service.ts`, which imports this module, and a static import would
     close that loop at load time. */
  void safely("plan-reminder", async () => {
    const { announcePlanReminders } = await import("./notices/plan-reminder");
    return announcePlanReminders(date, shift);
  });
};

const HOOKS: Record<TimelineAction, Hook> = {
  /* The changeover, when collecting begins, and when the shift before is
     settled for points. Its time is read by `shiftGates` for the walls as it
     always was. */
  "shift-start": async (dispatch) => {
    settlePoints(dispatch);
    await collect(dispatch);
  },
  "ftw-deadline": marker,
  "finger-in": marker,
  /* Printing is driven by the tap; its *time* is what holds a spare's slip
     until the board exists (`ticket-issue.ts`). The same time holds a
     spare's notification, and this releases it: whatever came due at the
     second finger is pushed now. */
  "finger-second": async (dispatch) => {
    const sent = await releaseDue();
    record(dispatch, `seats due at the second finger released, ${sent} pushed`);
  },
  "bus-depart": marker,
  "plan-notice": planNotice,
  other: marker,
  "ftw-ingest": ingest("ftw"),
  /*
   * Listening, and nothing else.
   *
   * This stage pulled Nakula alongside the booths while the two sources ran in
   * parallel. The owner ended that on 2026-09-14: the machines are read
   * directly now, and a second source quietly overwriting the first is worse
   * than no second source at all.
   */
  "finger-ingest": listen,
  "roster-ingest": async (dispatch) => {
    await runRosterSync();
    /* The roster just changed, so who is back from leave may have too. */
    await holdInductions(dispatch);
  },
  "spare-validate": allocate,
};

/* -------------------------------------------------------------- the tick */

/**
 * Claim a stage for a date, once across every process.
 *
 * `SET NX EX` is the whole guarantee: the first process to ask gets the key and
 * fires, every other gets nothing and returns quietly — which is not an error
 * condition, it is the mechanism working. A process restarting inside the same
 * minute finds the key already set, so a crash loop cannot turn into a dispatch
 * loop either.
 */
async function claim(stageId: string, date: string): Promise<boolean> {
  const result = await redis.set(
    claimKey(stageId, date),
    "1",
    "EX",
    CLAIM_TTL_SECONDS,
    "NX"
  );
  return result === "OK";
}

/**
 * Fire every active stage whose time has passed and which has not fired today.
 *
 * "has passed", not "is now": a tick that lands a minute late, or a process
 * that was down at 05:20 and came up at 05:23, still fires the stage — losing
 * the morning's allocation because a container restarted is worse than firing
 * it three minutes late. It is also what makes a *time edited backwards* well
 * defined (spec: "a time changed to a moment already passed"): the stage
 * becomes due immediately and fires once, because the claim is what stops
 * repetition, not the comparison.
 *
 * Exported for the test, which drives it directly rather than waiting a minute.
 */
export async function tick(now = new Date()): Promise<Dispatch[]> {
  const date = localDate(now);
  const nowMinutes = minutesOfDay(now);

  const stages = await db
    .select()
    .from(schema.timelineStages)
    .where(eq(schema.timelineStages.active, true));
  /* Stamped once the timeline has been read, not before: a tick that cannot
     reach the database must not keep the Operations Center saying "Jalan". */
  void markSchedulerTick(now).catch(() => {});

  const fired: Dispatch[] = [];
  for (const stage of stages) {
    if (stageMinutes(stage.at) > nowMinutes) continue;
    if (!(await claim(stage.id, date))) continue;

    const dispatch: Dispatch = { stage, date };
    try {
      await HOOKS[stage.action](dispatch);
      fired.push(dispatch);
    } catch (error) {
      // The claim is deliberately not released: a hook that throws has already
      // half-run for all this knows, and retrying it next minute would be a
      // second dispatch. It is logged loudly and left for a human.
      console.error(
        `[scheduler] ${date} hook for "${stage.name}" (${stage.action}) threw`,
        error
      );
      // The error's name only: its message stays in the log line above.
      void recordStageRun({
        date,
        stage,
        note: `hook threw ${error instanceof Error ? error.name : "an error"} — see the server log`,
        ok: false,
      }).catch(() => {});
    }
  }
  await sweepSimper(now);
  return fired;
}

/**
 * Once a day, from the first tick at or after `SIMPER_SWEEP_MINUTES`:
 * whoever's SIMPER has reached its next mark (30, 7, 3, 1 days) is told
 * (O6, `notices/simper.ts`). Detached and never throwing, as every notice
 * is. Returns whether it ran, for the test.
 */
export async function sweepSimper(now: Date): Promise<boolean> {
  if (minutesOfDay(now) < SIMPER_SWEEP_MINUTES) return false;
  const date = localDate(now);
  try {
    if (!(await claim(SIMPER_SWEEP_CLAIM, date))) return false;
  } catch (error) {
    // Redis down: the next tick asks again, and the stages have fired.
    console.error("[scheduler] SIMPER sweep could not be claimed", error);
    return false;
  }
  console.log(`[scheduler] ${date} SIMPER sweep`);
  void safely("simper-expiring", () => announceSimperExpiries(date, now));
  return true;
}

let timer: ReturnType<typeof setTimeout> | null = null;

/**
 * Pick listening back up after a restart inside a muster.
 *
 * A stage fires once per day and the claim survives the process, so a restart
 * at 05:00 would otherwise leave the booths unheard until tomorrow — the same
 * shape of bug that once cost a morning's collection. The window is a fact
 * about the clock, not about whether a stage has fired, so it is recomputed
 * here rather than re-armed.
 */
export async function resumeListening(): Promise<void> {
  for (const shift of ["day", "night"] as const) {
    const opens = await stageTimeOf("finger-ingest", shift);
    const endsAt = await listenClosesAt(shift);
    if (!opens || !endsAt) continue;
    const now = new Date();
    if (now < todayAt(opens) || now >= endsAt) continue;
    console.log(
      `[listen] restart di tengah muster ${shift} — dengarkan lagi sampai ${timeOfDay(endsAt)}`
    );
    void runListenWindow(endsAt);
    return;
  }
}

export function startScheduler(): void {
  if (timer) return;
  void resumeListening().catch((error) =>
    console.error("[listen] gagal melanjutkan jendela", error)
  );
  // An immediate tick as well as the aligned ones, so a stage whose time
  // passed while the process was down fires on startup rather than up to a
  // minute later.
  void tick().catch((error) => console.error("[scheduler] tick failed", error));
  scheduleNextTick();
  console.log("[scheduler] started — one tick per minute, on second :01");
}

/**
 * A chain of timeouts rather than an interval: each delay is measured from the
 * clock again, so the tick stays on :01 however late the last one ran.
 */
function scheduleNextTick(): void {
  timer = setTimeout(() => {
    void tick().catch((error) =>
      console.error("[scheduler] tick failed", error)
    );
    scheduleNextTick();
  }, msUntilNextTick(new Date()));
}

export function stopScheduler(): void {
  if (!timer) return;
  clearTimeout(timer);
  timer = null;
}
