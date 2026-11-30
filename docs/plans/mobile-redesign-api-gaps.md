# Mobile redesign: API gaps

Source: `docs/handover/backend-{operator,pengawas}-data-gaps.md` and
`backend-seat-unit-class.md` (mobile team, updated 2026-11-30).
All changes are additive. Old app builds ignore unknown keys.

## Decisions (owner, 2026-11-30)

- **Equipment kind is master data, set by an admin, with no code change.**
  `unit_types` gets a `kind` column, edited on Master → Jenis Unit (form,
  table, and xlsx import). Every unit the phone shows carries its type's
  `unitKind`. Mobile and web draw from `unitKind` only and must not guess from
  `className` or the code.
- `BUS` is `other`. Only `MANHAUL TRUCK` is `manhaul` (backfill below).
- Item 2 is `gates.fingerIngest` (the `finger-ingest` stage). No `work-start`
  stage is added.
- Deferred: privacy/terms/help links (Operator item 5) and notification
  preferences (Operator item 6). Neither needs an API change for now.

## The unit kind

The vocabulary is a contract (`UNIT_KINDS` in `packages/contracts`, with
Indonesian labels for the dropdown), because each value is a silhouette the
app ships. A new value therefore needs an app release, while **which type is
which kind** is the admin's to set. The column is a Postgres enum generated
from `UNIT_KINDS`, the same way `TIMELINE_ACTIONS` is, `NOT NULL DEFAULT
'other'`. A new type is `other` until somebody picks a kind.

Values follow `backend-seat-unit-class.md`. The Pengawas document wrote
`rear-dump`; the seat document's names are the ones adopted:

`rear-dump-truck`, `dump-truck`, `excavator`, `dozer`, `grader`, `manhaul`,
`water-truck`, `other`. The app should expect values to be added later.

The migration backfills the existing types by name (trimmed,
case-insensitive), appended to the generated SQL as `0056` did. The seed sets
the same:

| `unit_types.name`             | `kind`            |
| ----------------------------- | ----------------- |
| REAR DUMP TRUCK               | `rear-dump-truck` |
| DUMP TRUCK                    | `dump-truck`      |
| EXCAVATOR                     | `excavator`       |
| DOZER                         | `dozer`           |
| GRADER                        | `grader`          |
| MANHAUL TRUCK                 | `manhaul`         |
| WATER TRUCK                   | `water-truck`     |
| BUS, CENTRAL, STANDBY, others | `other` (default) |

## Tasks (dependency order, test first)

1. **contracts**: `UNIT_KINDS`, `UnitKind`, `UNIT_KIND_LABELS`, `isUnitKind`.
2. **api, the kind as master data**
   - `schema.ts`: a `unit_kind` pgEnum from `UNIT_KINDS` and
     `unit_types.kind`. Then `bun run db:generate`, with the backfill
     `UPDATE` appended. → `database-reviewer`.
   - `routes/master.ts`: `jenis-unit` gains `hasUnitKind`, following
     `jabatan`'s `hasFleetFlag`. `kind` appears in the projection, in create
     (default `other`), in update and in bulk, plus `MasterRecordSchema`.
   - `routes/master-import.ts`: a `jenis_alat` column (slug or label,
     case-insensitive). An unknown value is a row error, never a quiet
     `other`. The template example and the diff preview show it.
   - `seed-master.ts`: the seeded types get their kinds.
   - Tests: `routes/master.test.ts` and the master import test.
3. **web, Master → Jenis Unit**: a "Jenis alat" select in the form, built
   from `components/ui/*` with labels from contracts, and a column in the
   table (`components/menus/master.tsx`, `lib/queries/master.ts`). Verified by
   typecheck, lint and build.
4. **api, unit identity on every unit the phone shows**
   `unitKind` is read from `unit_types.kind`.
   - `/me/shift` `seat`: `className`, `typeName`, `unitKind`, `brandName`,
     `modelName` (nullable). Looked up by the seat's unit code in `myShift`;
     the slip's `Seat` type is left alone.
   - Board display `fleets[].units[]`: `typeName` and `unitKind`. On spare
     cards (people, no unit) `typeName` is `""` like `className`, and
     `unitKind` is `null`.
   - `/unit-status/` items: `className`, `typeName`, `unitKind`.
   - `/id-card/{nik}`: `unitClassName`, `unitTypeName`, `unitKind`, null
     unless `unit` is a real unit code (not `SPARE`, not null).
5. **api, `gates.fingerIngest`**: `shiftGateTimes()` reads `finger-ingest`.
   It is added to `ShiftGatesSchema` and `NO_GATES`, so `/me/shift` and the
   board display both get it. Tests in `stage-time.test.ts`, `me.test.ts` and
   `fleet-actual.test.ts`.
6. **api, `/mobile/version` names**: `latestVersionName` and
   `minimumVersionName`, read from `MOBILE_<P>_LATEST_VERSION_NAME` and
   `_MIN_VERSION_NAME`. Blank means null. `.env.example` is updated.
   Production values are an ops step, not code: see the handover's operational
   note.
7. **api, own photo**: `GET /v1/me/photo` (self only, the principal's own
   NIK, never a parameter), served like `/id-card/:nik/photo`. The 404 cases
   are the same. `photoUrl` on `/me/profile` is `/v1/me/photo?v=<file>`, or
   null. → `security-reviewer`.
8. **api, board display card facts**
   - `placedAt`: ISO instant of the latest `fleet_placements` row that put
     this person on this unit, for `source: manual`. It is null otherwise and
     null on a provisional line-up. Same format as `/me/shift`
     `seat.placedAt`. One query per wall, not per card.
   - `ftwCategory`, `ftwSentAt`: from the FTW reading the wall already loads.
     The category is **Universe's** `sleep_category`, never savera's own word
     (domain rule). `ftwSentAt` is the site-local "HH:MM" (not `/me/shift`'s stamp)
     `ftw.sentAt`. Both are null with no reading, or when the wall shows no
     badges (timeline cannot decide). Spare cards included.
9. **api, `upcomingRoster` on `/id-card/{nik}`**: the next three dates after
   the running shift's date. The raw roster codes come from the roster in
   force (`rosterDayInForce`). A date with no row is left out, and the array
   is empty when nothing is published or no shift is running.
10. **docs**: `docs/prd.md` (Mobile app, Scan ID Card, Unit status), the
    `apps/api/docs/` page that lists these payloads, `docs/domain-map.md` if a
    named rule or file changes, and a reply for the mobile team
    (`docs/handover/backend-reply.md`: the decisions, the kind values, that
    the mapping lives in Master → Jenis Unit, and what is deferred).

## Not in scope

- `docs/openapi.json` is the mobile repo's copy. This API generates its spec
  from the route schemas, so mobile regenerates it from `/openapi`.
- The web draws no unit silhouettes today. When it does, it reads `unitKind`.

## Verification

From the repo root: `format:check`, `lint`, `typecheck`, `apps/api bun test`,
`apps/web bun test`, `bun run build` (web changed: `rm -rf apps/web/.next`
first). Reviews: `code-reviewer`, plus `security-reviewer` for task 7.

## Commits (proposed)

- `feat(api): unit types carry an equipment kind`
- `feat(web): the Jenis Unit master sets the equipment kind`
- `feat(api): units the phone shows carry their type and kind`
- `feat(api): gates carry the finger-ingest stage`
- `feat(api): mobile version names`
- `feat(api): my own photo on the profile`
- `feat(api): board cards carry the placement time and FTW category`
- `feat(api): the id card lists the next three roster days`
- `docs: mobile redesign API gaps`
