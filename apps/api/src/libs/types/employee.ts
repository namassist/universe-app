import type { EmployeeStatus } from "@universe/contracts";

/**
 * One person as the employee register's table shows them: the slim row of
 * `EmployeeRepository().findAll`, with the names of the SIMPER codes they hold.
 */
export type EmployeeList = {
  id: string;
  nik: string;
  name: string;
  departmentName: string;
  positionName: string;
  simperTypeName: string | null;
  simperNo: string;
  simperExp: string | null;
  status: EmployeeStatus;
  /** Standby because the system holds them for induction today. */
  inductionHold: boolean;
  photoFileName: string | null;
  simperCodes: string[];
};

/**
 * One person as the public integration API reads the register: the fields
 * chosen one by one, so what is not listed here never leaves. The photo is the
 * stored file name; the caller turns it into the URL and version it publishes.
 */
export type EmployeeRegisterEntry = {
  nik: string;
  name: string;
  company: string;
  department: string;
  position: string;
  status: EmployeeStatus;
  /** `YYYY-MM-DD`; `null` when not recorded. */
  joinDate: string | null;
  /** Names of the SIMPER codes held, in name order. */
  skills: string[];
  photoFileName: string | null;
};
