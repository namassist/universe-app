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
