/**
 * The readings the sync routes list, and the same ones other modules show:
 * the FTW list, the attendance rows and when each was last synced. The
 * routes themselves are `ingest-sync.ts`.
 */

import {
  and,
  eq,
  gte,
  inArray,
  isNotNull,
  isNull,
  lte,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import type {
  EmployeeStatus,
  RosterCode,
  ShiftKind,
} from "@universe/contracts";
import { db, schema } from "../../db/index";
import { rosterDayInForce } from "../roster/service";
import { fingerInDeadline, ftwDeadline, shiftIn } from "./model";
import { ftwObliged } from "./ftw-obliged";

/** One row of the FTW list — an upload, or somebody who owes one. */
export type FtwListRow = {
  nik: string;
  date: string;
  name: string;
  company: string | null;
  department: string | null;
  position: string | null;
  mess: string | null;
  shift: string | null;
  sleepMinutes: number;
  sleepCategory: string | null;
  ftwDecision: string | null;
  sentAt: string | null;
  late: boolean;
  /** Set only on an unfiled row: the shift the roster owed the upload for. */
  rosterShift: ShiftKind | null;
  /**
   * What the roster says this person was doing that day, in its own code.
   *
   * The list is savera's uploads as they came, and savera knows nothing of the
   * roster — so two operators filing at 04:26 look alike here even when one is
   * on days and the other files early for tonight. On 2026-09-20 that was
   * exactly the gap between this screen and the dashboard: two of its first
   * nine rows were rostered `N` and belonged to a shift the dashboard had not
   * reached. The code, not a shift, because `CR`, `OFF` and the rest are the
   * answer to "why is this person here at all" and a reader who can see `D`
   * and `N` will ask it.
   *
   * Null when the roster has nothing for that day — not everybody who uploads
   * is on it.
   */
  rosterCode: RosterCode | null;
  /**
   * The employee's status as it stands now — not on the row's date; the
   * register keeps no history of it.
   *
   * On 2026-10-03 this page counted 15 "Tidak Boleh Bekerja + Istirahat"
   * where the dashboard counted 13. The two were standby — held for induction
   * on their first day back, and given no unit — which nothing here said.
   * Null when the NIK matches no employee.
   */
  employeeStatus: EmployeeStatus | null;
  /** Standby because the system held them for induction (`modules/allocation/induction-hold.ts`). */
  inductionHold: boolean;
};

/**
 * Everybody who owed an FTW upload on a day in the range and has none.
 *
 * The "Belum upload" rows (owner, 2026-09-17). savera reports only what was
 * sent, so until now the category could never hold anyone: the filter that
 * offered it always came back empty. The question is answered the way the
 * fit-to-work wall answers it, with the same two rules — rostered `D` or `N`
 * on that date in the document in force, and obliged by `ftwObliged` (active,
 * allocated position, a licence for a unit that asks for FTW). Two
 * definitions of "belum upload" would be two answers to the same question on
 * two screens.
 *
 * "Has none" is any upload for that NIK and date, at any hour — the wall's
 * test too. An upload sent late is still an upload, and is the `late` flag's
 * business rather than this one's.
 */
/**
 * Every in-force roster code in the range, keyed by person and date.
 *
 * One query for the whole list rather than one per row: the screen opens on a
 * single day, and even a month is one indexed scan against the thousands of
 * lookups the alternative would make.
 *
 * `rosterDayInForce` for the usual reason — a re-uploaded month keeps its
 * archived rows, and joining on the date alone would answer with both.
 *
 * Narrowed by the list's own register scope: the codes only ever decorate
 * in-scope rows, and the phone's one-person history should not read the whole
 * site's roster to decorate one person's (review, 2026-11-22).
 */
async function rosterCodesIn(
  from: string,
  to: string,
  scope: SQL
): Promise<Map<string, RosterCode>> {
  const rows = await db
    .select({
      nik: schema.employees.nik,
      date: schema.rosterDays.date,
      code: schema.rosterDays.code,
    })
    .from(schema.rosterDays)
    .innerJoin(
      schema.employees,
      eq(schema.employees.id, schema.rosterDays.employeeId)
    )
    .where(
      and(
        gte(schema.rosterDays.date, from),
        lte(schema.rosterDays.date, to),
        rosterDayInForce,
        scope
      )
    );
  const byPersonDay = new Map<string, RosterCode>();
  for (const row of rows) byPersonDay.set(`${row.nik}|${row.date}`, row.code);
  return byPersonDay;
}

async function unfiledRows(
  from: string,
  to: string,
  scope: SQL
): Promise<FtwListRow[]> {
  const rostered = await db
    .select({
      nik: schema.employees.nik,
      name: schema.employees.name,
      date: schema.rosterDays.date,
      code: schema.rosterDays.code,
      company: schema.companies.name,
      department: schema.departments.name,
      position: schema.positions.name,
    })
    .from(schema.rosterDays)
    .innerJoin(
      schema.employees,
      eq(schema.employees.id, schema.rosterDays.employeeId)
    )
    .leftJoin(
      schema.companies,
      eq(schema.companies.id, schema.employees.companyId)
    )
    .leftJoin(
      schema.departments,
      eq(schema.departments.id, schema.employees.departmentId)
    )
    .leftJoin(
      schema.positions,
      eq(schema.positions.id, schema.employees.positionId)
    )
    .where(
      and(
        gte(schema.rosterDays.date, from),
        lte(schema.rosterDays.date, to),
        inArray(schema.rosterDays.code, ["D", "N"]),
        rosterDayInForce,
        scope
      )
    );
  if (!rostered.length) return [];

  const niks = [...new Set(rostered.map((r) => r.nik))];
  const obliged = await ftwObliged(niks);
  if (!obliged.size) return [];

  const filed = new Set(
    (
      await db
        .select({
          nik: schema.ftwReadings.nik,
          date: schema.ftwReadings.date,
        })
        .from(schema.ftwReadings)
        .where(
          and(
            gte(schema.ftwReadings.date, from),
            lte(schema.ftwReadings.date, to),
            inArray(schema.ftwReadings.nik, [...obliged])
          )
        )
    ).map((r) => `${r.nik}|${r.date}`)
  );

  /* One row per person per date, even if two documents both claim the day. */
  const seen = new Set<string>();
  return rostered.flatMap((r) => {
    const key = `${r.nik}|${r.date}`;
    if (!obliged.has(r.nik) || filed.has(key) || seen.has(key)) return [];
    seen.add(key);
    return [
      {
        nik: r.nik,
        date: r.date,
        name: r.name,
        company: r.company,
        department: r.department,
        position: r.position,
        mess: null,
        shift: null,
        sleepMinutes: 0,
        sleepCategory: null,
        ftwDecision: null,
        sentAt: null,
        late: false,
        rosterShift: r.code === "N" ? ("night" as const) : ("day" as const),
        rosterCode: r.code,
        employeeStatus: null,
        inductionHold: false,
      },
    ];
  });
}

/**
 * nik → status now, read as the Karyawan screen reads it so the two colour a
 * person alike. One query for the whole range, whatever its length.
 */
async function employeeStatusOf(
  niks: string[]
): Promise<Map<string, { status: EmployeeStatus; inductionHold: boolean }>> {
  if (!niks.length) return new Map();
  /* A join, not an `exists`: drizzle leaves the columns of a join-less select
     unqualified, and `id` inside the subquery would bind to the hold's own. */
  const rows = await db
    .select({
      nik: schema.employees.nik,
      status: schema.employees.status,
      inductionHold: sql<boolean>`(${schema.employees.status} = 'standby'
        and ${schema.inductionHolds.id} is not null)`,
    })
    .from(schema.employees)
    .leftJoin(
      schema.inductionHolds,
      and(
        eq(schema.inductionHolds.employeeId, schema.employees.id),
        isNull(schema.inductionHolds.releasedAt)
      )
    )
    .where(inArray(schema.employees.nik, niks));
  return new Map(rows.map((r) => [r.nik, r]));
}

/**
 * The list both the screen and its export read: the range's uploads, each
 * flagged late or not, followed by the unfiled — newest day first, then name.
 */
/**
 * `scope` is the caller's: `nikInScope` for the web list, or one NIK for
 * `/me/fit-to-work`. Every query below names only the people it admits, so
 * no caller can be answered for anyone else.
 */
export async function ftwListRows(
  from: string,
  to: string,
  scope: { readings: SQL; register: SQL }
): Promise<FtwListRow[]> {
  /*
   * Which gate a reading is judged against.
   *
   * The engine knows the shift because it is building one shift's board;
   * a list of readings has no such context, and savera's own `shift`
   * column is unusable — 1,030 rows say "Shift 1" and none says "Shift 2",
   * night uploads included. So the half of the day the upload falls in
   * stands in for it. This is presentation only: the board still judges
   * every reading against the exact gate of the shift it is building, and
   * the two never disagree for a person on the shift they uploaded for.
   */
  const [dayGate, nightGate] = await Promise.all([
    ftwDeadline("day"),
    ftwDeadline("night"),
  ]);
  const isLate = (sentAt: string | null): boolean => {
    if (!sentAt) return false;
    const at = sentAt.slice(11, 19);
    const gate = at < "12:00:00" ? dayGate : nightGate;
    return gate ? at >= gate : false;
  };

  const [uploads, rosterCodes] = await Promise.all([
    db
      .select()
      .from(schema.ftwReadings)
      .where(
        and(
          gte(schema.ftwReadings.date, from),
          lte(schema.ftwReadings.date, to),
          scope.readings
        )
      ),
    rosterCodesIn(from, to, scope.register),
  ]);

  const rows: FtwListRow[] = [
    ...uploads.map((r) => ({
      nik: r.nik,
      date: r.date,
      name: r.name,
      company: r.company,
      department: r.department,
      position: r.position,
      mess: r.mess,
      shift: r.shift,
      sleepMinutes: r.sleepMinutes,
      sleepCategory: r.sleepCategory,
      ftwDecision: r.ftwDecision,
      sentAt: r.sentAt,
      /** Uploaded after its shift's `ftw-deadline` — refused by the board. */
      late: isLate(r.sentAt),
      rosterShift: null,
      rosterCode: rosterCodes.get(`${r.nik}|${r.date}`) ?? null,
      employeeStatus: null,
      inductionHold: false,
    })),
    ...(await unfiledRows(from, to, scope.register)),
  ];

  const status = await employeeStatusOf([...new Set(rows.map((r) => r.nik))]);
  for (const row of rows) {
    const known = status.get(row.nik);
    if (!known) continue;
    row.employeeStatus = known.status;
    row.inductionHold = known.inductionHold;
  }
  return rows.sort(
    (a, b) => b.date.localeCompare(a.date) || a.name.localeCompare(b.name)
  );
}

export async function lastSyncedAt(
  table: typeof schema.ftwReadings | typeof schema.fingerReadings
): Promise<string | null> {
  const [row] = await db
    .select({ at: sql<string | null>`max(${table.syncedAt})` })
    .from(table);
  return row?.at ? new Date(row.at).toISOString() : null;
}

/**
 * One row per shift the morning is accountable for — not one row per tap.
 *
 * The population is the union of two facts, because either one alone lies
 * (owner, 2026-08-30):
 *
 *   - every IN tap in the range, so the screen never disagrees with the
 *     machines; and
 *   - every roster day that says `D` or `N`, so someone who was scheduled and
 *     *never tapped at all* has a row. Driven by taps alone they had none —
 *     they were invisible on the one screen whose job is to notice them.
 *
 * OUT taps are gone entirely. They were only ever here because a reading is
 * keyed by (nik, date), so a night shift's 06:00 checkout landed on the next
 * date as a row with no arrival — 461 of them, needing a `checkoutOf` lookup
 * to explain that they were not faults. With one row per rostered shift the
 * question does not arise: the night shift's IN is on its own roster date, and
 * the checkout is not shown at all.
 *
 * Left joins on the employee stay: a tap from a NIK with no employee record is
 * still a fact about the morning. Those rows carry a null `rosterCode`, which
 * is *not* the same claim as a roster that disagrees — see `AttendanceReading`.
 */
export async function attendanceRows(
  from: string,
  to: string,
  scope: { readings: SQL; register: SQL }
) {
  /*
   * Only the active document. The previous reading joined `roster_days`
   * without it, so a month that had been re-uploaded held two rows per
   * (employee, date) and the map kept whichever arrived last — the archive
   * silently overruling the roster in force.
   */
  const roster = await db
    .select({
      nik: schema.employees.nik,
      date: schema.rosterDays.date,
      code: schema.rosterDays.code,
      name: schema.employees.name,
      department: schema.departments.name,
      position: schema.positions.name,
      company: schema.companies.name,
    })
    .from(schema.rosterDays)
    .innerJoin(
      schema.employees,
      eq(schema.employees.id, schema.rosterDays.employeeId)
    )
    .leftJoin(
      schema.departments,
      eq(schema.departments.id, schema.employees.departmentId)
    )
    .leftJoin(
      schema.positions,
      eq(schema.positions.id, schema.employees.positionId)
    )
    .leftJoin(
      schema.companies,
      eq(schema.companies.id, schema.employees.companyId)
    )
    .where(
      and(
        gte(schema.rosterDays.date, from),
        lte(schema.rosterDays.date, to),
        rosterDayInForce,
        scope.register
      )
    );

  const rosterAt = new Map(roster.map((r) => [`${r.nik} ${r.date}`, r]));

  const readings = await db
    .select({
      nik: schema.fingerReadings.nik,
      date: schema.fingerReadings.date,
      firstInAt: schema.fingerReadings.firstInAt,
      firstInIp: schema.fingerReadings.firstInIp,
      firstInPmAt: schema.fingerReadings.firstInPmAt,
      firstInPmIp: schema.fingerReadings.firstInPmIp,
      name: schema.employees.name,
      department: schema.departments.name,
      position: schema.positions.name,
      company: schema.companies.name,
    })
    .from(schema.fingerReadings)
    .leftJoin(
      schema.employees,
      eq(schema.employees.nik, schema.fingerReadings.nik)
    )
    .leftJoin(
      schema.departments,
      eq(schema.departments.id, schema.employees.departmentId)
    )
    .leftJoin(
      schema.positions,
      eq(schema.positions.id, schema.employees.positionId)
    )
    .leftJoin(
      schema.companies,
      eq(schema.companies.id, schema.employees.companyId)
    )
    .where(
      and(
        gte(schema.fingerReadings.date, from),
        lte(schema.fingerReadings.date, to),
        scope.readings,
        /* An OUT with no IN of either half is no longer a row of its own: it
           is the tail of a shift whose own row lives on the previous date. */
        or(
          isNotNull(schema.fingerReadings.firstInAt),
          isNotNull(schema.fingerReadings.firstInPmAt)
        )
      )
    );

  /*
   * The gate each person is judged against is their *own* shift's, taken from
   * the roster code on the row — unlike the FTW screen, which has no roster to
   * consult and has to infer a half-day from the upload time. Exact here, so
   * no inference is warranted.
   *
   * `null` when the roster says nothing: we genuinely cannot tell whether
   * 05:20 was late for that person, and answering "not late" would be a claim
   * rather than an absence of one.
   */
  const [dayGate, nightGate] = await Promise.all([
    fingerInDeadline("day"),
    fingerInDeadline("night"),
  ]);

  /*
   * IP → machine name. The whole registry is 58 rows, so it loads once and is
   * looked up in memory rather than joined per reading twice over.
   *
   * An address with no registered machine keeps showing as the address: it is
   * still where the tap happened, and blanking it would hide a machine someone
   * forgot to register rather than reporting one.
   */
  const machineByIp = new Map(
    (
      await db
        .select({
          ip: schema.fingerprintMachines.ip,
          name: schema.fingerprintMachines.name,
        })
        .from(schema.fingerprintMachines)
    ).map((m) => [m.ip, m.name])
  );
  const machineAt = (ip: string | null) =>
    ip ? (machineByIp.get(ip) ?? ip) : null;

  const lateness = (code: string | null, at: string | null): boolean | null => {
    if (!at || !code) return null;
    const gate = code === "N" ? nightGate : code === "D" ? dayGate : null;
    // Strictly at-or-after: the deadline is when the gate closes, not the last
    // moment through it — the same comparison the pass rule makes.
    return gate ? at.slice(11, 19) >= gate : null;
  };

  type Row = {
    nik: string;
    date: string;
    name: string | null;
    department: string | null;
    position: string | null;
    company: string | null;
    rosterCode: string | null;
    firstInAt: string | null;
    firstInIp: string | null;
    firstInMachine: string | null;
    late: boolean | null;
  };

  const rows = new Map<string, Row>();

  /*
   * Which of the two IN taps is *the* arrival is a question only the roster
   * answers, so it is answered here and once (`shiftIn`). With no roster we
   * cannot ask it — those rows fall back to whichever half was tapped, and
   * their `late` stays null, which is the same "we do not know" the verdict
   * already carried.
   */
  const arrival = (r: (typeof readings)[number], code: string | null) => {
    if (code === "D" || code === "N")
      return shiftIn(r, code === "N" ? "night" : "day")!;
    return r.firstInAt
      ? { firstInAt: r.firstInAt, firstInIp: r.firstInIp }
      : { firstInAt: r.firstInPmAt, firstInIp: r.firstInPmIp };
  };

  /* Every tap first — the machines are the ground truth about arrival. */
  for (const r of readings) {
    const key = `${r.nik} ${r.date}`;
    const rosterCode = rosterAt.get(key)?.code ?? null;
    const { firstInAt, firstInIp } = arrival(r, rosterCode);
    rows.set(key, {
      nik: r.nik,
      date: r.date,
      /* Fall back to the roster's copy of the name: the tap's join can miss
         only when the NIK is unknown here, and then the roster has none
         either — but keeping the order explicit costs nothing. */
      name: r.name ?? rosterAt.get(key)?.name ?? null,
      department: r.department ?? rosterAt.get(key)?.department ?? null,
      position: r.position ?? rosterAt.get(key)?.position ?? null,
      company: r.company ?? rosterAt.get(key)?.company ?? null,
      rosterCode,
      firstInAt,
      firstInIp,
      firstInMachine: machineAt(firstInIp),
      late: lateness(rosterCode, firstInAt),
    });
  }

  /* Then the scheduled shifts nobody tapped for. Only `D` and `N`: a rostered
     `OFF` with no tap is a person on leave behaving exactly as expected, and
     990 of those a day would bury the four that matter. */
  for (const r of roster) {
    if (r.code !== "D" && r.code !== "N") continue;
    const key = `${r.nik} ${r.date}`;
    if (rows.has(key)) continue;
    rows.set(key, {
      nik: r.nik,
      date: r.date,
      name: r.name,
      department: r.department,
      position: r.position,
      company: r.company,
      rosterCode: r.code,
      firstInAt: null,
      firstInIp: null,
      firstInMachine: null,
      late: null,
    });
  }

  return [...rows.values()].sort(
    (a, b) =>
      b.date.localeCompare(a.date) ||
      (a.firstInAt ?? "").localeCompare(b.firstInAt ?? "")
  );
}
