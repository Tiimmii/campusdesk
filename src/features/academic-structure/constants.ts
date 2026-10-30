export const ACADEMIC_STRUCTURE_SECTIONS = [
  { key: "sessions", label: "Sessions" },
  { key: "terms", label: "Terms" },
  { key: "levels", label: "Levels" },
  { key: "departments", label: "Departments" },
  { key: "subjects", label: "Subjects (Courses)" },
] as const;

export type AcademicStructureSection =
  (typeof ACADEMIC_STRUCTURE_SECTIONS)[number]["key"];

export function isAcademicStructureSection(
  value: string | undefined,
): value is AcademicStructureSection {
  return ACADEMIC_STRUCTURE_SECTIONS.some((section) => section.key === value);
}

export const SESSION_TERM_STATUS_VALUES = [
  "upcoming",
  "active",
  "closed",
  "archived",
] as const;

export type SessionTermStatus = (typeof SESSION_TERM_STATUS_VALUES)[number];

export const ARCHIVABLE_STATUS_VALUES = ["active", "archived"] as const;

export type ArchivableStatus = (typeof ARCHIVABLE_STATUS_VALUES)[number];

export function statusLabel(status: string) {
  return status.charAt(0).toUpperCase() + status.slice(1);
}
