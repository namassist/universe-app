import type { useI18n } from "@/lib/i18n";

/** The dictionary copy `CheckboxList` takes as props, for the allocation screens. */
export function checkboxListCopy(t: ReturnType<typeof useI18n>["t"]) {
  return {
    searchLabel: t.faSkillSearch,
    clearLabel: t.faSkillClear,
    noMatchLabel: t.faSkillNoMatch,
    closeLabel: t.btnClose,
  };
}
