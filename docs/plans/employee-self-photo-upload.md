# Employee self-service profile photo, with admin verification

Status: approved by the owner, 2026-12-07. Branch `feat/employee-self-photo-upload`.

## Problem

Only a role with `employees` + `manage` (Superadmin, Admin, Manpower) can upload
an employee photo (`POST /v1/employees/:nik/photo`). The admin processes every
photo by hand. About 2000 employees depend on that one queue.

## Goal

On the mobile app an employee uploads their own profile photo. The photo is
**not** shown anywhere until an admin has looked at it. The SOP has no fixed
criteria (owner, 2026-12-07): the admin only checks that the photo is not odd
and is really that person.

## Decisions (owner, 2026-12-07)

- **Reviewer:** any role holding `employees` + `manage`, limited by its data
  scope (`dept` / `all`), exactly as photo upload and edit are today. No new
  menu slug and no new role.
- **While pending:** the current photo stays official. Walls, ID card,
  leaderboard, `/v1/me/photo` and the integration API keep serving it until the
  submission is approved. The employee sees "menunggu verifikasi" on their
  profile.
- **Existing photos** count as verified. Only photos uploaded through the new
  self-service flow go through review. No bulk re-verification.
- **Admin direct upload** (`POST /v1/employees/:nik/photo`) stays and counts as
  verified. It also withdraws that person's pending submission.

## Design

The official photo is `employees.photo_file_name`. Every reader of it (fleet and
attendance walls, ID card, leaderboard, `/me`, integration API) is left alone.
A self-uploaded photo never touches that column until an admin approves it, so
an unverified photo cannot reach a screen. That is a structural property, not a
check each reader has to remember.

### Data: `employee_photo_submissions`

| Column          | Notes                                                |
| --------------- | ---------------------------------------------------- |
| `id`            | uuid                                                 |
| `employee_id`   | FK `employees`, `ON DELETE CASCADE`                  |
| `file_name`     | generated UUID name under `PHOTO_DIR`                |
| `status`        | `pending` / `approved` / `rejected` (contracts enum) |
| `reject_reason` | text, set on reject                                  |
| `submitted_at`  | `defaultNow()`                                       |
| `reviewed_by`   | FK `users`, nullable                                 |
| `reviewed_at`   | nullable                                             |

- Partial unique index: one `pending` row per employee. A new upload replaces
  the pending row and deletes its file (a replaced row was never decided, so
  it leaves no audit row).
- Rows of approved and rejected submissions are kept as the audit trail. Files
  of rejected, replaced and withdrawn submissions are deleted; the approved file becomes the official photo.
- Created through `bun run db:generate`, never by hand.

### Contracts (`packages/contracts`)

- `PHOTO_SUBMISSION_STATUSES` and its type.
- Person notification kinds `photo-approved` and `photo-rejected`
  (`PERSON_NOTIFICATION_KINDS`). `photo-rejected` carries the reason.

### API: employee side (`/v1/me`, `self: true`, no menu)

- `POST /v1/me/photo`: multipart `file`. Same validation as the admin upload
  (`image/*`, jpg/png/webp, `MAX_PHOTO_BYTES`, generated name). Creates or
  replaces the pending submission. The NIK is the principal's, never a
  parameter.
- `GET /v1/me/profile` gains `photoSubmission`:
  `{ status, rejectReason, submittedAt } | null` (the latest pending, or the
  latest rejected the employee has not replaced).
- `GET /v1/me/photo/submission`: serves the caller's own pending file.

### API: admin side (`/v1/employees`, `employees` + `manage`, scoped)

- `GET /photo-submissions?status=pending`: the queue, with a count for the
  badge.
- `GET /:nik/photo/submission`: the pending file, for review.
- `POST /:nik/photo/submission/approve`: writes the official photo (write the
  row first, delete the old file after, as the upload does), stamps
  `updatedAt`, notifies `photo-approved`.
- `POST /:nik/photo/submission/reject`: `reason` required; deletes the file,
  notifies `photo-rejected`.
- A person outside the caller's scope is a 404, as everywhere in this router.
- Only the grant decides, never the NIK: an employee without `employees` +
  `manage` cannot approve or reject anything, their own included. An admin
  **may** decide their own submission (owner, 2026-12-07; first built the other
  way and reversed): the same grant already lets them upload a photo for
  themselves directly, so blocking it only stopped the lone admin. `reviewed_by`
  records who decided.

### Web (`apps/web`)

Employees menu gets a "Verifikasi Foto" button with a count badge, beside "Tambah
Karyawan", that opens a page of its own (`/employees/photos`, owner, 2026-12-07;
first built as a dialog). The page shows the current photo beside the submitted one and Setujui /
Tolak (reason required). No checklist: the SOP has no fixed criteria, the admin
only looks that the photo is not odd and is really that person (owner,
2026-12-07). Uses `components/ui/*`
variants and `globals.css` tokens only.

### Mobile

The app lives in another repo. This change delivers the API contract and a
handover note in `docs/handover/`.

## Build order (TDD, `bun test` beside the code)

1. `packages/contracts`: status enum, notice kinds.
2. `apps/api`: schema + migration; failing tests, then routes and notices.
3. `apps/web`: queries, review page, pure logic tests.
4. Docs, in the same change: `docs/prd.md`, `apps/api/docs/schema.md` and
   `design.md`, `docs/domain-map.md` if a rule it names moves, and a
   `docs/handover` note for the mobile team.
5. Verify from the repo root: `bun run format:check && bun run lint &&
bun run typecheck`, `bun test` in `apps/api` and `apps/web`, then
   `bun run build`.
6. Review: `/code-review`, `/react-review`, `security-reviewer` (uploads and
   RBAC), `database-reviewer` (schema).
7. Commit only after the owner confirms.

## Tests that must exist

- A self upload creates a `pending` row and leaves `photo_file_name` unchanged.
- A second upload replaces the pending row and deletes its file.
- Wrong type, oversize and path-traversal names are refused and write no file.
- The employee cannot reach the approve or reject routes.
- An admin outside the department scope gets 404 on list, view, approve and
  reject.
- Approve sets the official photo and deletes the old file; reject deletes the
  pending file, stores the reason and writes the notice.
- The fleet wall, attendance wall, ID card and integration photo routes never
  serve a pending file.
- The admin direct upload withdraws a pending submission.

## Risks

- **Two files per person on disk** while a submission is pending: bounded at
  one pending file each (5 MB cap).
- **Queue growth:** an unbounded stream of resubmissions is avoided by the
  one-pending rule. A rate limit on `POST /v1/me/photo` is worth considering
  if abuse appears.
- **Orphan files** if a crash lands between writing the file and the row: the
  same window the admin upload already has, handled the same way (row first,
  delete after).
