export const GUARDIAN_STATUS_VALUES = [
  "active",
  "inactive",
  "archived",
] as const;

export type GuardianStatus = (typeof GUARDIAN_STATUS_VALUES)[number];

export const NON_ARCHIVED_GUARDIAN_STATUS_VALUES =
  GUARDIAN_STATUS_VALUES.filter((value) => value !== "archived") as Exclude<
    GuardianStatus,
    "archived"
  >[];

export const GUARDIAN_STATUS_OPTIONS = [
  { value: "active", label: "Active" },
  { value: "inactive", label: "Inactive" },
  { value: "archived", label: "Archived" },
];

export function guardianStatusLabel(status: string) {
  return status.charAt(0).toUpperCase() + status.slice(1);
}
