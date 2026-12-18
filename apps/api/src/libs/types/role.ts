import type { EffectivePermissions, Scope } from "@universe/contracts";

/**
 * One role as the role list shows it: `RoleRepository().findAll`'s row, with
 * what the role grants and how many accounts hold it.
 */
export type RoleList = {
  id: string;
  slug: string;
  name: string;
  description: string;
  scope: Scope;
  /** The bootstrap superadmin: shown, never edited or deleted. */
  locked: boolean;
  /** Accounts holding the role, as their default or an extra one. */
  userCount: number;
  permissions: EffectivePermissions;
  /** ISO timestamp. */
  createdAt: string;
};

/** One role as its edit page reads it: the list's row, read by id. */
export type RoleDetail = RoleList;
