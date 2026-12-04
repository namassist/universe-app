# Push notifications on the phone

Type: new feature (`orch-add-feature`), size large, two repositories
(`universe-app` API, `universe-mobile` app). Status: **approved (owner, 2026-12-04). Run 1
(contracts + API) built on `feat/push-notifications`; run 2 (the app) not
started.**

## Where it stands

- **API: seat notices are built and pushed** (`apps/api/src/push/fcm.ts`,
  `person-notify.ts`, design D14). FCM HTTP v1, off until
  `FCM_SERVICE_ACCOUNT_FILE` is set. `POST`/`DELETE /v1/me/push-devices`
  register a phone (five per account, dropped at logout). Payload:
  `notification {title, body}` + `data {kind, date, shift, unit}`.
- **The app lists `GET /v1/me/notifications` only**, for the operator and the
  Pengawas alike: `person_notifications` rows for the caller's NIK. The shared
  `notifications` table (the web bell) is not read by the app.
- **App: no push at all.** No Firebase, `push-devices` unused, the Profil
  switch "Notifikasi" is a `DUMMY` (operator and Pengawas).
- **Decided (owner, 2026-12-04):**
  - Android **and iOS, both through FCM** (FCM forwards to APNs; the API keeps
    one sender). The owner creates the Firebase project.
  - `applicationId` and the iOS bundle ID become **`io.universehub.app`**
    (was `com.example.universe`) **before** the apps are registered in
    Firebase. Phones with the old build must install the new one.
  - The notices listed below, P1 and P3 for the **Pengawas only**.
  - **One switch** in Profil: on registers this phone, off removes it.
  - O3 at **19:00 the evening before**, for D and N, editable on Timeline.

## Rules every push keeps

From the PRD and D14, not new:

1. **The in-app list is the record, the push is a nudge.** Every push is a
   `person_notifications` row; a push that never arrives is read when the app
   opens.
2. **A board seat is never pushed ahead of the slip** (holder at
   `spare-validate`, spare at `finger-second`). Plan notices (O2, O3) are about
   the standing PLAN and say "belum final".
3. **Never the raw error**; a failure names a reason from a closed list.
4. **A push never fails the work that caused it.** Notices are written after
   the work commits, and with FCM unconfigured nothing is sent or marked.
5. **Each notice is written once**: a `dedupe_key` per person and event.
6. **Facts in `params`, never a sentence.** The push text is composed at send
   time (`pushText`), the app's list from the kind.

## The notices (owner, 2026-12-04)

### Operator

| #   | Kind (new ones 🆕)   | Trigger, in code                                                                                                                                                                                                                                                                | Text (push)                                                             |
| --- | -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| O1  | `seat-assigned` ✅   | `announceBoardNow` (`spare-validate`); spare and hand placements released at `finger-second`                                                                                                                                                                                    | "Unit kamu: RD5001" · area · bus                                        |
| O2a | `seat-removed` ✅    | board regenerated, or a hand placement on the board                                                                                                                                                                                                                             | "Penempatan berubah"                                                    |
| O2b | `plan-changed` 🆕    | **every PLAN write**: `recordPlanChanges` (`routes/fleet-allocation.ts`), which manual slots, Reset and Generate call (the import writes only the saved default, never the live PLAN). One notice per person per write, net `assigned` and `released` unit codes, with `source` |
| O3  | `plan-reminder` 🆕   | new timeline action `plan-notice`, one row per shift, time set on the Timeline menu. Fires for the **next** start of that shift, to everybody rostered `D`/`N` on it whom allocation is about, from `my-shift.ts` (`standing`, plan phase)                                      | "Besok shift D: rencana unit RD5001 (belum final)" or "… rencana SPARE" |
| O6  | `simper-expiring` 🆕 | daily sweep: `employees.simper_exp` 1–30 days away, once per mark (30/7/3/1) and expiry date; see below                                                                                                                                                                         | "SIMPER kamu habis 7 hari lagi (12 Des 2026)"                           |
| O7  | `roster-changed` 🆕  | `POST` and withdrawal in `routes/roster-corrections.ts`, after the transaction. One notice per person per request, the dates and `from → to` codes in `params`; dates already past are skipped                                                                                  | "Roster kamu diubah: 6 Des D → OFF"                                     |
| O8  | `finger-open` 🆕     | the `finger-ingest` hook (`scheduler.ts`, `listen`), to everybody with an account rostered to that shift that day                                                                                                                                                               | "Finger pertama shift D sudah dibuka"                                   |

### Pengawas Lapangan

| #   | Kind              | Trigger                                                                                                                                          | Text (push)                                            |
| --- | ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------ |
| P1  | `board-built` 🆕  | `allocate` in `scheduler.ts`, beside the shared `allocation-generated` row: `crewed`, `units`, `spares` and the codes of the units left uncrewed | "Papan shift D dibuat: 42/45 unit terisi, 3 kosong"    |
| P2  | `finger-open` 🆕  | as O8: a Pengawas rostered to that shift gets it the same way                                                                                    | "Finger pertama shift D sudah dibuka"                  |
| P3  | `board-failed` 🆕 | `failed` in `scheduler.ts`, beside the shared `allocation-failed` row, with its reason from `ALLOCATION_FAILURES`                                | "Papan shift D GAGAL dibuat: timeline tanpa finger-in" |

**Who is a Pengawas for P1 and P3** is a grant, not a role name: an active
account with an employee NIK holding, through its default role **or any
extra role** (`user_roles`), a role that views `fleet-allocation` (`view`,
not `manage`) with scope `all` (owner, 2026-12-04, "role mana pun"). A
Superadmin-only account is not pushed and keeps the web bell; a Superadmin
who also holds Pengawas Lapangan is. Checked against the production copy on
2026-12-04: no account has Pengawas Lapangan as its default role; the 13
that hold it are Superadmin accounts holding every role as extras, so those
13 are the recipients until field accounts exist.

## Consequences in the schema

- `person_notification_kind` gains `plan-changed`, `plan-reminder`,
  `simper-expiring`, `roster-changed`, `finger-open`, `board-built`, `board-failed` (contracts,
  then `bun run db:generate`).
- `person_notifications.shift` becomes **nullable**: a SIMPER expiry and a
  roster change over several days belong to no shift.
- `timeline_action` gains `plan-notice` (contracts, the Timeline menu's labels,
  the seed with D and N rows at 19:00, and `stage-time.ts`, whose stages
  otherwise all sit inside one shift's day). The hook announces the **next
  start** of its shift after the moment it fires: at 19:00 on the 5th, D is
  04:00 on the 6th and N 16:00 on the 6th.
- The table comment and `docs/prd.md` stop saying "about their own seat": the
  table becomes a person's notices in general.

## Volume and noise

- **O2b on an import or a reset** can move a few hundred pairings in one
  write. One notice per person per write, not per pairing, and the push sent
  in batches as `deliverDue` already does (`SEND_CONCURRENCY`).
- **O2b and O3 on the same day** say different things (what changed vs. what
  stands); both are kept.
- **O8 at `finger-ingest` (04:30 / 16:30)** reaches the phone before it is
  handed in (PRD: operators hand phones in during the muster).

## Settings on the phone

Backend's earlier answer (`docs/handover/backend-reply.md`): the Profil switch
**registers or removes this phone** through `push-devices`; no per-account
setting on the server. One switch (owner, 2026-12-04).

## Work, in dependency order

### 0. Owner (outside the code)

- Firebase project → Android app and iOS app, both `io.universehub.app`.
- Apple Developer account → APNs auth key (`.p8`) uploaded to Firebase.
- Service account JSON → server, `FCM_SERVICE_ACCOUNT_FILE`
  (`deploy/.env.example`). `google-services.json` and
  `GoogleService-Info.plist` stay out of git.

### 1–2. Contracts and API — task list (run 1, `orch-add-feature`)

Size **large**: cross-cutting, a public contract and the schema change, no
new dependency. Scope of this run: `packages/contracts` and `apps/api`, plus
one label in `apps/web`. The app is run 2 (section 3). Each task is test
first (`bun test` beside the code): red, green, refactor.

Found while researching, and folded into task 3:

- `deliverDue` **pushes to `platform = "android"` only**
  (`person-notify.ts`, both the due query and the phone query). iOS through
  FCM needs that filter gone; the token is an FCM token on both platforms.
- `announceBoard` reconciles by reading **every** row for the date and shift,
  keyed by `params.unit`. With new kinds on the same date and shift, a
  `plan-reminder` naming the same unit would be taken for what the person was
  last told about it. The read must narrow to `seat-assigned` /
  `seat-removed`.
- `person-notify.ts` is 604 lines; the new kinds go in their own modules
  under `apps/api/src/notices/`, not into it.

| #   | Task                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | Files                                                                                          | Tests                                                              |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| 1   | **Contracts.** The seven kinds in `PERSON_NOTIFICATION_KINDS`, a param type for each, `plan-notice` in `TIMELINE_ACTIONS`.                                                                                                                                                                                                                                                                                                                                                   | `contracts/src/notifications.ts`, `master.ts`                                                  | typecheck                                                          |
| 2   | **Schema.** The enum values, `person_notifications.shift` nullable, `timeline_action` gains `plan-notice`; `bun run db:generate`; `database-reviewer`.                                                                                                                                                                                                                                                                                                                       | `db/schema.ts`, `drizzle/` (generated)                                                         | —                                                                  |
| 3   | **Delivery groundwork.** (a) drop the Android-only filter in `deliverDue`; (b) `apns` block (`aps.sound: "default"`, `apns-priority: 10`) and Android `channel_id` in `fcm.ts`; (c) `announceBoard` reads `seat-*` rows only; (d) `notices/announce.ts`: write rows with `onConflictDoNothing` on `dedupe_key`, then `deliverDue`, never throwing; (e) `pushText` and the push `data` accept a null `shift`, and `data` carries what the app needs to open the right screen. | `push/fcm.ts`, `person-notify.ts`, `notices/announce.ts`                                       | `fcm.test.ts`, `person-notify.test.ts`, `notices/announce.test.ts` |
| 4   | **P1 `board-built`, P3 `board-failed`.** Beside the shared `allocation-generated` / `allocation-failed` rows in `allocate` and its `failed`. Recipients: active accounts with an employee NIK, `view` on `fleet-allocation`, scope `all`, and **no** `manage` on it (the Pengawas; Superadmin excluded by what it can do, checked against the seeded grants). Params: `crewed`, `units`, `spares`, the uncrewed unit codes; or the `AllocationFailure` reason.               | `notices/board.ts`, `scheduler.ts`                                                             | `notices/board.test.ts`                                            |
| 5   | **O8 / P2 `finger-open`.** From the `listen` hook: every active account whose employee is rostered `D`/`N` to that shift that day.                                                                                                                                                                                                                                                                                                                                           | `notices/finger-open.ts`, `scheduler.ts`                                                       | `notices/finger-open.test.ts`                                      |
| 6   | **O2b `plan-changed`.** After the transaction commits, at every caller of `recordPlanChanges`: slot add and remove, reset, Generate. One notice per person per write (`assigned` / `released`, unit, `source`).                                                                                                                                                                                                                                                              | `notices/plan-changed.ts`, `routes/fleet-allocation.ts`, `routes/fleet-allocation-generate.ts` | `notices/plan-changed.test.ts`, route tests                        |
| 7   | **O7 `roster-changed`.** After `POST /v1/roster-corrections` and `POST …/:id/revoke` commit. One notice per person per request (date, `from` → `to`); dates before today skipped.                                                                                                                                                                                                                                                                                            | `notices/roster-changed.ts`, `routes/roster-corrections.ts`                                    | `notices/roster-changed.test.ts`, route tests                      |
| 8   | **O3 `plan-reminder`.** The `plan-notice` hook announces the **next start** of its shift after the moment it fires, to everybody rostered to it whom allocation is about, worded from `planFacts` / `standing` (holder: unit X; spare: SPARE; "belum final"). Seed rows for D and N at 19:00; the action's label in the web's Timeline dictionaries.                                                                                                                         | `notices/plan-reminder.ts`, `scheduler.ts`, `db/seed-master.ts`, `apps/web` i18n               | `notices/plan-reminder.test.ts`                                    |
| 9   | **O6 `simper-expiring`.** A daily sweep: `simper_exp` 1–30 days away, once per mark (30/7/3/1) and expiry date, so a missed sweep catches up and a renewal starts over.                                                                                                                                                                                                                                                                                                      | `notices/simper.ts`, `scheduler.ts`                                                            | `notices/simper.test.ts`                                           |
| 10  | **The list.** `GET /v1/me/notifications`: nullable `shift`, the new kinds. The app's OpenAPI is generated at runtime from the route schema; the only committed spec is the integration API's, which `/me` is not part of.                                                                                                                                                                                                                                                    | `routes/me.ts`                                                                                 | `routes/me.test.ts`                                                |
| 11  | **Docs.** PRD _Notifications on the phone_, D14 in `apps/api/docs/design.md`, `schema.md`, `domain-map.md` (the new stage and hooks); this plan's status.                                                                                                                                                                                                                                                                                                                    | docs                                                                                           | —                                                                  |
| 12  | **Verify and review.** The CLAUDE.md verification loop; `/code-review`; `security-reviewer` (database queries, an external API, who may receive what).                                                                                                                                                                                                                                                                                                                       | —                                                                                              | —                                                                  |

Commits, all behind Gate 2: `feat(contracts)`, `feat(api)` per group of
kinds (3, 4–5, 6–7, 8–9, 10), `docs`.

### 3. App (`universe-mobile`)

- Rename `applicationId` (Android) and the bundle ID (iOS) to
  `io.universehub.app`. The Kotlin package `com.example.universe` may stay;
  only the IDs Firebase and the stores see change.
- `shared/commonMain`: a `PushTokens` `expect`/`actual`, a `PushRepository`
  that registers after login and session restore, re-registers on token
  rotation, and unregisters **before** logout (the session must still be
  valid). Tests with a fake in `commonTest`.
- Android: `firebase-messaging` + the Google Services plugin through the
  version catalog, a `FirebaseMessagingService` (`onNewToken`, foreground
  display), a notification channel, `POST_NOTIFICATIONS` (Android 13+) asked
  at a moment that explains it, R8 checked on a release build.
- iOS: Firebase via Swift Package Manager in `iosApp`, Push Notifications
  capability, `UNUserNotificationCenter` authorization, APNs token to
  `Messaging`, the FCM token bridged into `shared`.
- Notifikasi list: a row per new kind (DTO raw, domain enum with `Unknown`).
- Tapping a push opens the screen for `data.kind`: `seat-*`, `plan-*`,
  `finger-open` → Beranda; `roster-changed` → Jadwal; `simper-expiring` →
  Profil; `board-built`, `board-failed` → Papan (Pengawas).
- The Profil switch (operator and Pengawas) stops being `DUMMY`.

### 4. Verify

- API: `bun test`, typecheck, lint, format; one real push to a phone with the
  service account on staging.
- App: `./gradlew :shared:testAndroidHostTest`, a release build on a real
  Android phone (R8), a build on a real iPhone (APNs does not reach the
  simulator reliably).

## Settled questions (owner, 2026-12-04)

1. Application / bundle ID: `io.universehub.app`.
2. Board notices: Pengawas only, built **and** failed. Superadmin keeps the
   web bell.
3. One switch.
4. O3 at 19:00 the evening before, both shifts.
5. P1/P3 recipients: a qualifying role held by default **or as an extra
   role** ("role mana pun").

## Chosen while building run 1 (for the owner to overrule)

- **SIMPER sweep at 07:00** (`SIMPER_WARNING_DAYS` 30/7/3/1), a constant in
  `scheduler.ts`, not a timeline stage: it gates nothing in the muster.
- **SIMPER marks catch up** (code review): the sweep reads everybody 1–30
  days away and keys on the nearest mark not yet passed, so a sweep that
  failed on a mark's day tells it the next day; `params.days` is the days
  actually left. On the first run after deploy, everybody within 30 days is
  told once.
- **P1/P3 and the board notices go out as their stages already do**; a
  repeated PLAN or roster write is a new notice each time (security review:
  no coalescing window was added, the owner's rule is one per write).
- **Android channel `notices`** (`ANDROID_CHANNEL_ID`, `push/fcm.ts`): the
  app must create a channel with this id.
- **Push `data`** is `{ id, kind, date, shift, unit }`, strings; `shift` is
  `""` for a notice of no shift.
- **`roster-changed.to` may be null**: withdrawing a correction of a day the
  source never carried removes the day.
- **SIMPER is judged on the shift's date** in a plan reminder: a permit
  running out tonight does not hold the unit tomorrow.
