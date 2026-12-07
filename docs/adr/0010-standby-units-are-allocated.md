# Standby units are allocated

Since 2026-09-15 a unit in standby is allocated like any other active unit that is not broken down. The unit scope is the formation/support half in `takesPartInAllocation()` plus `active` and `breakdown` checked by each caller; the web mirror (`inAllocation`, `vacantOn`) must stay in step. Employee `standby` is a different thing: that operator may be planned, never seated.
