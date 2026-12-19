import type {
  AccessMode,
  EffectivePermissions,
  MasterKind,
  MenuSlug,
} from "@universe/contracts";

/** The menu whose grant opens each catalogue. */
export const MENU_OF_KIND: Record<MasterKind, MenuSlug> = {
  "jenis-unit": "jenis-unit",
  "model-unit": "model-unit",
  "merk-unit": "merk-unit",
  "kelas-unit": "kelas-unit",
  simper: "simper",
  "kode-simper": "kode-simper",
  departemen: "departemen",
  mess: "mess",
  perusahaan: "perusahaan",
  jabatan: "jabatan",
};

/**
 * Whether a caller holds `mode` on one catalogue. The unit and the employee
 * imports ask it before they offer to create a missing entry.
 *
 * `manage` satisfies `view`; `view` never satisfies `manage`.
 */
export function holds(
  permissions: EffectivePermissions,
  kind: MasterKind,
  mode: AccessMode
): boolean {
  const held = permissions[MENU_OF_KIND[kind]];
  if (held === undefined) return false;
  return mode === "view" ? true : held === "manage";
}
