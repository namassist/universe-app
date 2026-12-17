# UNIVERSE

Fleet automation for a mining company: a qualified, fit operator on every unit the moment a shift starts.

## Language

### Fleet

**Unit**:
A machine (dump truck, excavator, dozer…) that needs an operator.
_Avoid_: Vehicle, equipment

**Formation**:
One leader unit (usually a digger) plus 1–20 haulers, working one work area.
_Avoid_: Fleet group, convoy

**Unit register**:
The searchable, filterable list of every unit, from which one is added or edited.
_Avoid_: Database unit, unit list

**Support unit**:
A crewed unit that belongs to no formation, grouped together as Support.

**No fleet**:
An active unit in no formation and not support. It is never allocated, only listed so it does not go unnoticed.

**Unit status** (_Status unit_):
`ready`, `breakdown` or `standby`, the worst one a unit carries. A broken-down unit is never allocated; a standby unit still is. Seating a broken-down unit in a formation ends its breakdown. Every change carries a reason and is kept as the unit's history, whichever screen made it.
_Avoid_: Employee status (a person's `standby` means planned, never seated)

### Operators

**Operator**:
An employee who can be seated on a unit.
_Avoid_: Driver

**Standing operator**:
An operator with a slot in the PLAN.
_Avoid_: Holder

**Spare**:
An allocatable operator with no seat today: no PLAN slot, or a slot on a unit that is outside allocation, broken down, or taken by the shift partner.
_Avoid_: Reserve, backup

**SIMPER**:
An operator's permit. Its codes are the skill key: a unit with a SIMPER code only takes an operator holding it, unexpired.
_Avoid_: License

**SIMPER category**:
Whether a SIMPER lets its holder operate at all: `F` (full) or `P` (probation).
_Avoid_: SIMPER type, SIMPER class

**SIMPER code**:
Which units a SIMPER covers (`EXC 2600`, `OHT 777`). One person holds several; a unit carries one.
_Avoid_: Skill code, license class

**Expiring SIMPER**:
A SIMPER still valid but within 60 days of its expiry.
_Avoid_: Almost expired, near expiry

**SIMPER class**:
A spare's best Prioritas Alokasi rank among the units whose SIMPER code they hold, per unit type. It orders spares within a tier.

**Employee status**:
`aktif`, `standby` or `nonaktif`. Only `aktif` is ever allocated or printed a seat; `standby` may be planned, never seated.

**Roster code**:
A person's code for a day. `D` is day shift, `N` is night shift; anything else (`CR`, `OFF`, `A`, `TGS`…) means not working.

**Roster document**:
One department's roster codes for one calendar month, mirrored from unggul_att. It is either active or archived; a department has at most one active document per month.
_Avoid_: Roster upload, roster file

**Roster in force** (_Roster berlaku_):
The codes of the active roster documents. It is the only roster the board, the slip and the walls read.
_Avoid_: Current roster, live roster

**Roster correction** (_Koreksi Roster_):
One person's code for one day, set by hand over unggul_att. It takes effect at once and outlives every later pull.
_Avoid_: Roster revision, override

**Withdrawn correction** (_Dibatalkan_):
A roster correction taken back, so that the day reads what unggul_att says again. It stays on record.
_Avoid_: Revoked, deleted correction

**FTW (Fit To Work)**:
The sleep-based verdict on whether an operator is fit to start.
_Avoid_: Fatigue check

**FTW-obliged** (_Wajib FTW_):
An active employee whose position is allocated units and who holds a SIMPER code for a unit that asks for an FTW. Only they owe an upload, and only their sleep counts toward a leaderboard rank.
_Avoid_: FTW user, Savera user

**Unfiled FTW** (_Belum upload_):
A person who owes an FTW, is rostered `D` or `N` on a day, and has no upload for that date at any hour.
_Avoid_: Belum lapor, missing FTW

**Late upload** (_Telat_):
An FTW sent at or after the deadline of its upload half. It is still an upload, never an unfiled FTW, but the board refuses it.
_Avoid_: Terlambat lapor

**Upload half** (_Shift 1_, _Shift 2_):
The half of the day an FTW was sent in: 00:00–11:59 or 12:00–23:59. It says when someone filed, not which shift they work.
_Avoid_: Shift siang, shift malam (for this idea)

**Tap**:
A fingerprint attendance event at a booth.
_Avoid_: Scan, absen

**No-show** (_Tidak tap_):
A person rostered `D` or `N` for a day with no IN tap for that shift. It means no tap reached UNIVERSE, not that the person is absent: some people clock in on machines UNIVERSE does not read.
_Avoid_: Absent, mangkir, belum absen

**Off-roster tap** (_Roster tidak cocok_):
An IN tap on a day whose roster code is neither `D` nor `N`. A tap with no roster at all is not one.
_Avoid_: Beda roster, roster mismatch

**Late tap** (_Terlambat_):
An IN tap at or after the `finger-in` deadline of the person's rostered shift. Without a roster `D` or `N` it cannot be judged, and is neither late nor on time.
_Avoid_: Tap telat, Telat (the FTW's word)

### Organisation

**Company**:
An employer on site. Every employee belongs to exactly one.

**Department**:
A part of one company. Every employee works in exactly one, and it is what a department-scoped account sees.
_Avoid_: Division

**Position**:
A job within one department. Every employee holds exactly one; the same name in two departments is two positions.
_Avoid_: Job title, role

**Employee register**:
The searchable, filterable list of every employee, from which one is opened, added or edited.
_Avoid_: Employee list, master karyawan

**Catalogue**:
A reference list the admins keep, whose entries other records choose from: companies, departments, positions, SIMPER categories and codes, messes, and the unit types, classes, brands and models.
_Avoid_: Master data, lookup

**Inactive entry**:
A catalogue entry no longer offered for new choices, still shown on the records that already hold it.
_Avoid_: Deleted, archived, retired

### Allocation

**PLAN**:
The standing pairs of unit and operator, at most two per unit, with no date and no shift.
_Avoid_: Template

**Default plan**:
The saved whole-file PLAN that Reset restores. The allocation never reads it.

**Board** (ACTUAL):
One shift's generated allocation of operators to units.
_Avoid_: Roster, schedule

**Prioritas Alokasi**:
The rank of a unit description. It orders vacancies and defines SIMPER class.

**Report** (_Laporan_):
A read-only sheet in the site's template layout about one board's outcome, for one date and shift, or about today as a whole (Induction Operators). The six reports keep their template names untranslated; _Equipment No Operator_ keeps the template's word "equipment" for a unit.
_Avoid_: Export, recap

**Leaderboard** (_Peringkat Operator_):
One period's settled points, for one unit type or all units, within the departments it is read for, ranked. Choosing other departments makes another leaderboard; finding a name in one never changes anybody's rank.
_Avoid_: Board (a shift's allocation), ranking table

**Podium**:
A leaderboard's first three, whoever the reader is looking for below it. A tie shares the medal, not the place.
_Avoid_: Top three, winners

### Muster

**Muster**:
One shift's run through the timeline gates.

**Gate** (stage):
A timed step of the muster, such as `finger-in` or `spare-validate`.

**Running shift**:
The shift whose board the muster is on now, turning over at the timeline's shift-start gate; at 01:00 it is still yesterday's night. What a wall shows.
_Avoid_: Current shift (ambiguous with desk shift)

**Desk shift**:
The shift a person in the office is asking about: the day shift before noon, tonight's from noon on. Where an office screen opens.
_Avoid_: Current shift (ambiguous with running shift)

**Wall**:
A paired TV page shown on the floor.
_Avoid_: Dashboard, screen, display (the name of its admin menus)

**Unit wall**:
A fleet wall that shows units picked one by one instead of formations.
_Avoid_: Unit display

**Built-in wall**:
One of the two fleet walls the system keeps for itself (support and spare): fixed in what they show, never deleted.
_Avoid_: Default wall, system screen

**Pairing link**:
A single-use, short-lived link that binds a TV to one wall.
_Avoid_: Activation code, login link

**Slip** (ticket):
Paper printed at a booth after a tap, proving attendance and naming the seat.
_Avoid_: Receipt

### Access

**Account**:
A person's login, credentialed by email or NIK, holding one or more roles.
_Avoid_: User (also the name of the operator role)

**Role**:
A named set of grants on menus, with one scope: everything, one department, or oneself.
_Avoid_: Group, permission set

**Default role**:
The role an account acts as when its login does not choose one.

**Active role**:
The one role a session acts as; its grants and scope are the session's, and no other role's.

**Integration client**:
Another service on the site network that reads from UNIVERSE with a token, holding scopes over reads rather than a role.
_Avoid_: Service account, API key

### Operations

**Operations Center**:
The page where the people running the system see whether the application is healthy and whether this shift's muster is running. It opens with its own shared password, not with an account, and nothing else opens with that password.
_Avoid_: Ops, admin panel
