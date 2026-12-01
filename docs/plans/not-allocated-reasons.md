# Off before not-allocated, and why somebody is not allocated

Type: defect fix (`orch-fix-defect`), size standard. Endpoints:
`GET /v1/me/shift`, `GET /v1/id-card/:nik`. Status: approved (owner, 2026-12-01).

## The defects

Found on site, 2026-12-01, day shift, around 07:15–07:45:

| #   | Person (NIK)                 | Employee status / roster today          | Home (`/me/shift`)                                                      | Scan (`/id-card/:nik`)          |
| --- | ---------------------------- | --------------------------------------- | ----------------------------------------------------------------------- | ------------------------------- |
| 1   | Aa Whyfki Pradana, 504264268 | standby / `OFF`                         | "Masuk Shift D", "Posisimu tidak termasuk alokasi unit"                 | "Libur hari ini", OFF (correct) |
| 2   | Abdul Hanan, 510242676       | standby / `D`                           | "Posisimu tidak termasuk alokasi unit" (wrong: position is Operator DT) | no unit, no reason              |
| 3   | Ahmad Basori, 504253178      | standby (auto, no induction code) / `D` | as #2                                                                   | as #2                           |
| 4   | Musa Parasi Samaa, 508242492 | aktif, allocated position / `OFF`       | "Tidak masuk (OFF)" (correct)                                           | —                               |
| 5   | Chairul An'aam M., 506264337 | aktif, position not allocated / `OFF`   | "Masuk Shift D" (wrong)                                                 | —                               |

### A. Off is hidden behind not-allocated (#1, #5)

`standing()` in `apps/api/src/my-shift.ts` returns `not-allocated` before it
ever looks at the roster:

```ts
if (!input.allocatable) return answer("not-allocated");
...
if (!input.rostered && !boardSeat) return answer("off");
```

So anybody who is standby, or in a position allocation is not about, never
reads `off`, whatever the roster says, and the app words them as working
today ("Masuk Shift D").

### B. Not-allocated carries no reason (#1–#3)

`allocatable` is `status = aktif` **and** `positions.fleetAllocation`. The
answer `not-allocated` says neither, so the app guesses "your position", which
is wrong for every standby operator. The scan says nothing at all when there
is no unit: a supervisor cannot tell standby from a position outside
allocation.

## The fix

### Tasks, in dependency order

1. **Red tests first.**
   - `src/my-shift.test.ts` (pure `standing`):
     - not allocatable (either half) and not rostered, no board seat → `off`;
     - standby, rostered → `not-allocated`, reason `employee-not-active`;
     - aktif, position not allocated, rostered → `not-allocated`, reason
       `position-not-allocated`;
     - when both halves fail, the status reason wins (it is the one the
       person's admin acts on first).
   - `src/id-card.test.ts` (pure `cardSeat`): `unitReason` for each case
     below, and null whenever `unit` is not.
2. **`standing()`** (`my-shift.ts`): check `off` (not rostered, no board
   seat) **before** `not-allocated`. `StandingInput.allocatable` becomes the
   two facts it is made of (`active`, `positionAllocated`), so the reason can
   be named. A board seat still outranks the roster, as today.
3. **`/me/shift` contract** (`routes/me.ts`, `MyShiftSchema.reason`): two new
   values, `employee-not-active` and `position-not-allocated`, set only with
   `status: not-allocated`. Additive: an older app reads an unknown reason as
   it reads null today.
4. **`/id-card/:nik`** (`id-card.ts`, `routes/id-card.ts`, `IdCardSchema`):
   new nullable `unitReason`, set exactly when `unit` is null and a shift is
   running: `off` (not rostered, no board seat), `employee-not-active`,
   `position-not-allocated`, in that order, the same order as Home.
5. **Docs, in the same change.**
   - `docs/prd.md`: _What the API serves_ (the reasons list, off before
     not-allocated) and _Scan ID Card_ (`unitReason`).
   - `docs/handover/backend-reply.md`: the new values and the wording the app
     needs (see below).
6. **Verify**: format, lint, typecheck, `bun test` in api and web.
7. **Review**: `code-reviewer`. No auth or scope change, so no
   `security-reviewer`.
8. **Commit** after confirmation: `fix(api): an off day reads off, and
not-allocated says why`.

## What the mobile app must change

- Home: `reason: employee-not-active` → e.g. "Status karyawan standby, belum
  dialokasikan". `position-not-allocated` keeps today's "Posisimu tidak
  termasuk alokasi unit". The "Hari ini" card already reads `off` correctly
  (#4); after the fix #1 and #5 reach it too, with no app change.
- Scan: with no unit, show `unitReason`'s text. `off` is already handled
  from `roster`.

## Not changing

- Who is allocatable, the board, PLAN, slips.
- `pickShift`: a non-allocated person still gets the next shift when rostered
  to it.
