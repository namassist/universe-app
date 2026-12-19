import ExcelJS from "exceljs";
import {
  isMenuSlug,
  MENU_SLUGS,
  type AccessMode,
  type EffectivePermissions,
  type RoleOption,
  type Scope,
} from "@universe/contracts";
import { scopeNeedsNik } from "@domain";
import { NotFoundError, UnprocessableEntityError } from "@errors";
import { RoleRepository } from "@repositories";
import type {
  DatatableType,
  PaginationResponse,
  RoleDetail,
  RoleList,
  RoleMatrix,
} from "@types";
import { invalidatePermissions, invalidateUser } from "@utils";

import {
  db,
  isForeignKeyViolation,
  isUniqueViolation,
  type RoleRow,
} from "../../db/index";

/** The slug a role is unique on, derived from its name. */
function slugify(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "role"
  );
}

function roleExists(name: string): UnprocessableEntityError {
  const message = `Role "${name}" sudah ada`;
  return new UnprocessableEntityError("role_exists", message, [
    { field: "name", message },
  ]);
}

/**
 * The account import writes several roles in one cell, comma separated, so a
 * role whose name holds a comma could never be named there, nor survive the
 * Users screen's export being re-imported.
 */
function refuseComma(name: string): void {
  if (!name.includes(",")) return;
  const message = "Nama role tidak boleh mengandung koma";
  throw new UnprocessableEntityError("role_name_comma", message, [
    { field: "name", message },
  ]);
}

/**
 * Menus are code, roles are data: a submitted menu is checked against the
 * contracts list, so a caller cannot introduce one through this API.
 */
function grantsOf(
  permissions: Record<string, AccessMode>
): EffectivePermissions {
  const unknown = Object.keys(permissions).filter((slug) => !isMenuSlug(slug));
  if (unknown.length) {
    const message = `Menu tidak dikenal: ${unknown.join(", ")}`;
    throw new UnprocessableEntityError("unknown_menu_slug", message, [
      { field: "permissions", message },
    ]);
  }
  const grants: EffectivePermissions = {};
  for (const [slug, mode] of Object.entries(permissions))
    if (isMenuSlug(slug)) grants[slug] = mode;
  return grants;
}

function roleInUse(message: string): UnprocessableEntityError {
  return new UnprocessableEntityError("role_in_use", message, [
    { field: "id", message },
  ]);
}

function roleNotFound(): NotFoundError {
  return new NotFoundError("role_not_found", "Role tidak ditemukan");
}

/**
 * The bootstrap superadmin is reconciled by the seed, never edited here: an
 * edit could take `roles:manage` away and leave nobody to manage roles, and
 * losing it locks everyone out.
 */
function refuseLocked(role: RoleRow, verb: "diubah" | "dihapus"): void {
  if (!role.locked) return;
  const message = `Role "${role.name}" terkunci dan tidak bisa ${verb}`;
  throw new UnprocessableEntityError("role_locked", message, [
    { field: "id", message },
  ]);
}

/** Two permission maps hold the same menu and mode pairs, in any order. */
function samePermissions(
  a: EffectivePermissions,
  b: EffectivePermissions
): boolean {
  const pairs = (grants: EffectivePermissions): string[] =>
    Object.entries(grants)
      .filter(([, mode]) => mode !== undefined)
      .map(([slug, mode]) => `${slug}:${mode}`)
      .sort();
  const x = pairs(a);
  const y = pairs(b);
  return x.length === y.length && x.every((v, i) => v === y[i]);
}

/**
 * Drops the role's cached grants and the cached principal of every holder,
 * default or extra (the cached `roles` carries the role's name and scope), so
 * the next request of each is answered from the new rows. Called after the
 * write has committed.
 */
async function dropRoleCaches(roleId: string): Promise<void> {
  const holders = await RoleRepository().holderIds(roleId);
  await Promise.all([
    invalidatePermissions(roleId),
    ...holders.map(invalidateUser),
  ]);
}

/**
 * The export sheet: a role per row, its description and scope, then one
 * column per menu with what the role holds there (`none`, `view` or
 * `manage`).
 */
async function roleWorkbook(rows: RoleList[]): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("roles");
  sheet.addRow(["role", "deskripsi", "lingkup", ...MENU_SLUGS]);
  for (const row of rows)
    sheet.addRow([
      row.name,
      row.description,
      row.scope,
      ...MENU_SLUGS.map((slug) => row.permissions[slug] ?? "none"),
    ]);
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

/** Roles and what they grant: the business rules of the Roles screen. */
export const RoleService = {
  findAll: async (
    queryParam: DatatableType
  ): Promise<PaginationResponse<RoleList>> => {
    return await RoleRepository().findAll(queryParam);
  },

  findOne: async (id: string): Promise<RoleDetail> => {
    const role = await RoleRepository().getDetail(id);
    if (!role) {
      throw roleNotFound();
    }

    return role;
  },

  create: async (data: {
    name: string;
    description?: string;
    scope: Scope;
    permissions: Record<string, AccessMode>;
  }): Promise<void> => {
    refuseComma(data.name);
    const grants = grantsOf(data.permissions);

    const slug = slugify(data.name);
    const existing = await RoleRepository().findBySlug(slug);
    if (existing) throw roleExists(data.name);

    try {
      await db.transaction(async (tx) => {
        const role = await RoleRepository().create(
          {
            slug,
            name: data.name.trim(),
            description: data.description ?? "",
            scope: data.scope,
          },
          tx
        );
        await RoleRepository().replacePermissions(role.id, grants, tx);
      });
    } catch (error) {
      // Two creates can both pass the lookup; the index refuses the second.
      if (isUniqueViolation(error, "roles_slug_unique"))
        throw roleExists(data.name);
      throw error;
    }
  },

  update: async (
    id: string,
    data: {
      name?: string;
      description?: string;
      scope?: Scope;
      permissions?: Record<string, AccessMode>;
    }
  ): Promise<void> => {
    const role = await RoleRepository().findById(id);
    if (!role) throw roleNotFound();
    refuseLocked(role, "diubah");

    if (data.name !== undefined) refuseComma(data.name);
    const grants =
      data.permissions === undefined ? undefined : grantsOf(data.permissions);

    // The slug follows the name, so the old name is free again and the unique
    // index holds the new one.
    const name = data.name?.trim();
    const rename =
      name !== undefined && name !== role.name
        ? { name, slug: slugify(name) }
        : undefined;
    if (rename) {
      const existing = await RoleRepository().findBySlug(rename.slug, id);
      if (existing) throw roleExists(rename.name);
    }

    // Narrowing a scope can leave accounts already holding the role with a
    // scope they cannot use; a NIK is what both dept and self need.
    if (data.scope && data.scope !== role.scope && scopeNeedsNik(data.scope)) {
      const lacking = await RoleRepository().countHoldersWithoutNik(id);
      if (lacking) {
        const message = `Lingkup "${data.scope}" memerlukan NIK; ${lacking} akun tidak memilikinya`;
        throw new UnprocessableEntityError("scope_unsatisfiable", message, [
          { field: "scope", message },
        ]);
      }
    }

    // Only a real change stamps the role and moves it to the top of the list:
    // the form always sends all four fields, as they are stored.
    const changes = {
      ...rename,
      ...(data.description !== undefined &&
      data.description !== role.description
        ? { description: data.description }
        : {}),
      ...(data.scope !== undefined && data.scope !== role.scope
        ? { scope: data.scope }
        : {}),
    };
    const stored = (await RoleRepository().permissionsOf([id])).get(id) ?? {};
    const newGrants =
      grants !== undefined && !samePermissions(grants, stored)
        ? grants
        : undefined;

    if (Object.keys(changes).length || newGrants) {
      try {
        await db.transaction(async (tx) => {
          await RoleRepository().update(id, changes, tx);
          if (newGrants)
            await RoleRepository().replacePermissions(id, newGrants, tx);
        });
      } catch (error) {
        // As in create: the index refuses a name taken after the lookup.
        if (rename && isUniqueViolation(error, "roles_slug_unique"))
          throw roleExists(rename.name);
        throw error;
      }
    }
    await dropRoleCaches(id);
  },

  delete: async (id: string): Promise<void> => {
    const role = await RoleRepository().findById(id);
    if (!role) throw roleNotFound();
    refuseLocked(role, "dihapus");

    // The foreign key decides, so a role given away mid-delete is refused too;
    // the holders are counted only for the message, after it refused.
    try {
      await RoleRepository().delete(id);
    } catch (error) {
      if (isForeignKeyViolation(error)) {
        const holders = (await RoleRepository().holderIds(id)).length;
        throw roleInUse(`Role "${role.name}" masih dipakai ${holders} user`);
      }
      throw error;
    }
    await dropRoleCaches(id);
  },

  export: async (queryParam: DatatableType): Promise<Buffer> => {
    return await roleWorkbook(
      await RoleRepository().findAllUnpaged(queryParam)
    );
  },

  matrix: async (): Promise<RoleMatrix[]> => {
    return await RoleRepository().findMatrix();
  },

  options: async (): Promise<RoleOption[]> => {
    return await RoleRepository().findOptions();
  },
};
