# ID card scan answers about the scanned person's shift

Type: defect fix (`orch-fix-defect`), size standard. Endpoint:
`GET /v1/id-card/:nik`. Status: approved (owner, 2026-11-30).

## The defect

On 2026-11-30, an operator rostered `N` was looked at on two phones at the
same minute (15:12):

| Field              | Their Home (`/me/shift`)       | Pengawas scan (`/id-card/:nik`)          |
| ------------------ | ------------------------------ | ---------------------------------------- |
| Shift              | N (malam)                      | "Shift D (siang) hari ini", Roster N     |
| Unit               | DT4021, rencana, belum final   | SPARE, "Final Validasi 05:24"            |
| Fleet / Area / Bus | EX4005 / KASTURI KOLA… / RBU26 | – / MH1004 / MH1004 (the day spare ride) |

A supervisor at the gate reads "this person is a spare on a final board". In
fact they are planned on DT4021 tonight.

Area `MH1004`, the empty `simperNo` and the timeline gate times are correct
data and are out of scope.

## Root cause

1. **Different shift.** `routes/id-card.ts` asks `currentShift()`, which
   gives the shift the site is running (day until the night `shift-start`).
   `/me/shift` asks `pickShift()` (`my-shift.ts`): the running shift if the
   person is rostered to it, otherwise the next one if they are rostered to
   that. The scan therefore reads the day board, the day spare ride and the
   day taps for a night operator.
2. **SPARE without a roster.** `cardSeat()` (`id-card.ts`) labels anybody
   `aktif` with a `fleetAllocation` position as SPARE when they hold no seat.
   It does not check whether they are rostered to that shift at all. The
   engine's spare pool only takes rostered people (`docs/domain-map.md`,
   _The engine_ step 3), so the card says something the board never would.

## The fix

The scan answers about the same shift the person's own Home does, and never
calls somebody SPARE for a shift they are not rostered to.

### Tasks, in dependency order

1. **One shift resolver for both screens** (`apps/api/src/my-shift.ts`).
   Move the roster read and `pickShift` into one exported helper, e.g.
   `personShift(employeeId, running)`, returning
   `{ target: ShiftNow; roster: string | null; rostered: boolean }`.
   `myShift()` uses it. Home's behavior must not change, and
   `my-shift.test.ts` stays green untouched.
2. **Red tests first.**
   - `src/id-card.test.ts` (pure): `cardSeat` with `rostered: false` and no
     seat gives `unit: null, area: null, bus: null`, not SPARE.
   - `src/routes/id-card.test.ts` (route, dev Postgres): an allocatable
     operator rostered only to the shift _after_ the running one is
     scanned now. `shift` and `roster` name that next shift, not the site's.
     An allocatable operator rostered `OFF` reads `unit: null`, not SPARE.
     The running shift is read in the test through `currentShift` and
     `shiftGates`, so the test does not depend on the wall clock.
3. **The route** (`apps/api/src/routes/id-card.ts`). Resolve
   `running = currentShift(...)` as today (null still means "the timeline
   cannot say", with today's empty answer), then `personShift`. Read
   `seatOf`, `firstTapOf`, `spareRideOf`, `roster` and `upcomingRoster`
   for the target shift. Pass `rostered` to `cardSeat`.
4. **`unitSource`** (owner, 2026-11-30). A new nullable field on the response:
   `"board" | "manual" | "plan" | null`. It is `seatOf`'s own `source` for a
   real seat. `SPARE` is only ever said from a board, so SPARE reads
   `"board"` once the target shift's board exists and `"plan"` before it.
   Nobody reads null. The change is additive, so older app builds ignore it.
   The app uses it to say "Rencana, belum final" as Home does, instead of
   "Final Validasi".
5. **Docs, in the same change.**
   - `docs/prd.md`, _Scan ID Card_: the card answers about the person's own
     shift (running if rostered to it, else the next), SPARE only for a
     rostered operator, `unitSource`, and check-in being that shift's first
     IN.
   - `IdCardSchema` comments in `routes/schemas.ts` (`shift`, `roster`,
     `checkInAt`, `unitSource`) and the generated OpenAPI under
     `docs/openapi/` if it is produced from the schema.
   - `docs/handover/backend-reply.md`: one line for the mobile team about
     `unitSource` and the changed meaning of `shift`.
6. **Verify** from the repo root:
   `bun run format:check && bun run lint && bun run typecheck`,
   `(cd apps/api && bun test) && (cd apps/web && bun test)`. The web
   `scan-id.tsx` only displays `shift` and `roster`, so the build needs no UI
   change. Typecheck confirms it.
7. **Review.** `code-reviewer` on the diff. Auth and scope are untouched, so
   no `security-reviewer` is needed.
8. **Commit** (after confirmation): `fix(api): the id card answers about the
scanned person's own shift`.

## Not changing

- `currentShift()` itself, and the walls that use it.
- Who may read a card (scope, `scan-id` menu, device refusal).
- The SPARE rules on the slip (`ticket-issue.ts`).

## Risks

- **Meaning of `shift` changes** from "site's running shift" to "the shift
  this card is about". The web Scan ID screen shows it as a label only. The
  mobile app shows it as "Shift X hari ini", which becomes correct. A night
  operator scanned in the afternoon reads N, which is what the supervisor
  needs.
- **Rostered to neither shift** (OFF, CR, leave): the answer stays on the
  running shift, as Home does, with no seat and not SPARE. A standing holder
  who is OFF would previously have read their PLAN unit from `seatOf`'s plan
  fallback. They now read no unit, because `seatOf` is only asked when they
  are rostered. **Decided (owner, 2026-11-30):** somebody `OFF`, `TRV`,
  `CR` or any other non-working code reads no unit, matching the board,
  which never seats them. **Code review, same day:** a seat the board itself
  gave them (a hand placement for a call-in) still stands, because Home's
  `standing()` lets a board seat outrank the roster (2026-10-17). Only the
  plan's unit and SPARE are withheld.
