import { RoleRepository } from "@repositories";
import type { DatatableType, PaginationResponse, RoleList } from "@types";

/** Roles and what they grant: the business rules of the Roles screen. */
export const RoleService = {
  findAll: async (
    queryParam: DatatableType
  ): Promise<PaginationResponse<RoleList>> => {
    return await RoleRepository().findAll(queryParam);
  },
};
