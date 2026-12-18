# Known issues

Defects worth remembering by their **symptom**, because each one reads as
something other than what it is. Closed entries stay listed: the requirement
that now covers each is where a future reader should look, not this file.

## Open

### Moving a timeline gate rewrites the past, silently

`timeline_stages` holds one time per action per shift with no valid-from date,
so there is no record of what a gate _was_ on any earlier day. Every "late"
verdict is recomputed on read against whatever the timeline says now: the Fit
To Work list and its export re-judge their whole range on every request, and a
regenerated board re-judges its date. An already-generated board keeps its
stored result until someone presses Generate.

Deliberate for now (owner, 2026-08-30): the timeline is the rule, and changing
the rule changes the judgement — one source of truth, with no stored constant
that can drift out of step with the screen operators actually configure.

**Symptom:** a compliance figure for a past month changes with nobody touching
that month's data. Move `ftw-deadline` from 05:00 to 05:30 today and an upload
at 05:02 last week stops being late, everywhere, with no trace that the
standard moved. Nothing in the product can answer "what was the deadline on
2026-08-15", so the change is invisible to whoever reads the report next.

Closing it means giving the timeline history — a valid-from column, and every
reader asking for the gate _as of_ the date being judged — which changes how
the Timeline menu is edited. Worth doing the day these numbers are audited.

### A window already open ignores edits made while it runs

> **Partly addressed (2026-09-23):** a gate the running muster has passed can
> no longer be moved (`editRefused`), and the Timeline menu's **Reset**
> (`POST /v1/timeline/reset/:shift`) re-arms the collection and listen windows
> against the current `bus-depart`. A moved `bus-depart` still needs that
> Reset to take effect; the FTW pull window and the machine-side twin below
> are unchanged.

Three windows fix their closing time **once, when they open**, and keep it to
the end: the FTW pull (opened by `ftw-ingest`, closes at `ftw-deadline`), the
live listen (opened by `finger-ingest`) and the tap collection (opened by
`shift-start`), the last two closing at `bus-depart` plus the grace period
(`modules/muster/scheduler.ts`: `ingest`, `listen`, `collect`). Everything else reads the
timeline live — tickets per tap, the walls per request, the board when
`spare-validate` fires — so an edit mid-muster changes the rule while the
windows carry on under the old one.

**Symptom:** at 17:10 an admin moves the night `ftw-deadline` from 17:20 to
17:40 so late operators can still file. The rule follows — an upload at 17:30
now counts as on time — but the FTW pull still stops at 17:20, so nothing sent
between 17:20 and 17:40 reaches `ftw_readings` before the board is built.
People the rule passes read as "belum upload" unless someone presses the
manual sync. Moving `bus-depart` mid-muster likewise neither extends nor
shortens listening that day.

The same mechanism has a machine-side twin. The listen loop re-reads the
machine list every `DEVICE_LISTEN_RETRY_SECONDS` but only ever _adds_ a
session (`runListenWindow`): a booth added at 16:35 is heard within fifteen
seconds, but one deactivated at 16:50 keeps listening — and
printing — until the window closes. Today the only way to stop it at once is
the stop button on Monitoring Tap.

Closing it (owner, 2026-09-18 — backlog, not now): each loop already turns
every few seconds, so recompute the closing time from the timeline on every
pass rather than once at open, and have the listen loop close sessions for
booths that have dropped out of `boothsToHear()` as well as open the new
ones. A restart already recomputes its window (`resumeListening`); this makes
a running window behave the same way.

### A spare's slip can wait for a unit the board will never give him

Low priority (owner, 2026-10-02). A spare whose FTW is already a final no
prints SPARE at his first tap, unless some unit in allocation that asks no FTW
wants a SIMPER he holds. Then his slip waits for the second finger, because the
board might seat him there. That check (`cannotBeSeated` in `modules/ticket/issue.ts`)
restates eligibility in SQL. It checks that he holds the code but not that his
SIMPER is in date, nor that the unit's department is his. `pairingRefusal`,
which the board uses, checks both.

**Symptom:** an operator taps at 05:10, gets nothing, taps again after 05:28,
and receives `UNIT: SPARE`. The board was never going to seat him. The
allocation is right; only the extra tap is wrong.

Why it is rare: on production every operator's SIMPER codes are either all for
FTW units or all for non-FTW units. An FTW-unit operator has no non-FTW unit to
wait for, so he prints at once, correctly. It needs a non-FTW-unit operator
whose FTW is a final no (a failed upload, or no upload and a tap between
`ftw-deadline` and `finger-in`) **and** an expired SIMPER or a department
mismatch.

Closing it: have `cannotBeSeated` ask `pairingRefusal` for the candidate units
instead of its own SQL, so the slip and the board cannot disagree. Revisit
first if operators start holding codes for both kinds of unit.

### Signing a low-privileged account into a paired TV's browser darkens it

`/display/*` now admits a user session as well as the device cookie, and the
API's auth macro resolves the **user** session first (`plugins/auth.ts`). A TV
that holds both credentials is therefore judged as the person, not as the
screen: if that account lacks the kiosk menu's `view` grant the read is a 403,
and the device cookie sitting beside it is never consulted.

**Symptom:** one wall goes blank and stays blank while every other TV is fine,
with no banner — the kiosk treats 401/403 as "not paired" and deliberately
withholds the disconnection banner, so it reads as a pairing or network fault
rather than as somebody having logged in on that browser. Logging out restores
it.

### A direct SQL rename of an employee NIK breaks that person's account

`users.nik` has no foreign key to `employees.nik` — deliberately, because
accounts and employee records have different lifetimes (auth D5, employee D2).
The rename route keeps the two in step inside one transaction, and that
transaction is the _only_ thing keeping them in step. A rename written straight
to `employees` re-opens the defect below.

**Symptom:** a `dept`- or `self`-scoped account sees every screen empty, with
no error anywhere — `scopeWhere` fails closed, so it reads as missing master
data rather than as a broken link.

### A direct SQL insert can produce a mismatched employee

The department→company and position→department pairing on an employee row is
enforced by the route (`mismatchedOrganisation`), not by a database constraint
— a composite foreign key would force a redundant unique key on
`departments(id, company_id)` (organisation-chain D3). Every application write
path goes through the check; a hand-written `INSERT` does not.

### A refused page number names no field

A list's `page` or `pageSize` (`perPage` on the reference's lists) outside its
bounds is refused with a 422 `validation_failed`, as it should be, but the
error's `errors[0].field` is `""`: Elysia coerces a numeric query parameter
before validating it, and the path it reports for the coerced value is empty.
Found by the #262 end-to-end check, on the old routes as on the new builder.

**Symptom:** a client that marks the offending field from `errors[].field`
marks nothing; the message ("Expected integer to be less or equal to 100")
is there, the field name is not. Closing it means the error handler naming
the query property for a coerced value.

### The register's URL sends ids it never checked

The browser reads a filter's ids as any text: `?department=in.not-a-uuid`
survives the URL parser and reaches `GET /v1/employees`, which drops it on its
own. Harmless today. Under the reference's list contract (#262), the API
refuses a non-uuid id with a 400, so when the web moves to it (#247) a
hand-edited or truncated link would show an error instead of the default
view, against ADR-0012's "a malformed value is its default". Found by the #262
browser check.

**Symptom (after #247):** a link that worked opens on an error. Closing it
means the web's URL parser dropping an id that is not a uuid (and a value
outside a closed choice) before a request is sent.

## Closed

### Reshuffling Fleet Setting rewrote every board already generated _(closed)_

`fleet_actual_slots` stored the unit and the operator but not the formation, so
"which fleet was this unit in" was re-derived from `fleets` on every read. Fleet
Setting is rewritten between shifts — five formations in the morning, three
different ones at night — and the past moved with it, in two directions at once.
A disbanded formation made its units join no fleet, and the TV drops those
silently (`groupIntoFleets`), so the morning board vanished from the wall
entirely. Worse, a digger reused in a new formation pulled the old board into
it: on the dev database a board from 2026-08-31 reported a work area first typed
on 2026-09-03. The first reads as broken; the second reads as correct.

**Symptom:** "the morning's allocation is gone" — but the list of boards still
counts its units, and the Actual menu still lists every row, now under "no
fleet". A supervisor checking a disputed shift sees the right operators against
the wrong pit, or no pit at all.

Now covered by `fleet_actual_fleets`: the board carries its own copy of its
formations, written by `storeBoard` from what Fleet Setting said at generate
time, and every reader groups by that copy. Pinned by `allocation.test.ts`
("keeps the formation after Fleet Setting disbands it") and
`modules/allocation/test/actual.test.ts` ("a board whose formation was disbanded
afterwards"). Boards generated before the change keep no formation and are left
that way — the record was never written, and borrowing today's is what the
defect was.

### Renaming an employee's NIK orphaned the account holding it _(closed)_

Nothing updated `users.nik`, so the account pointed at nobody and its holder
went silently blind. Now covered by requirement — `employee-data`: _an
employee's NIK rename carries the account in the same transaction_ (409
`nik_taken` on collision, race included) — and pinned by
`apps/api/src/modules/roster/test/employees.scope.test.ts` ("renaming a NIK carries the
account holding it").

### Employee write routes reached past the caller's scope _(closed)_

A `dept`-scoped holder of `employees: manage` could create into, edit, delete,
and re-photograph other departments, and `PATCH` returned the record it
touched — a write was a way to read. Now covered by requirement —
`employee-data`: _a department-scoped caller writes, bounded; out-of-scope
targets answer 404_ — and pinned by `employees.scope.test.ts` for the
single-record routes and the import sheet both.
