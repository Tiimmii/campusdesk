export const STAFF_EMPLOYMENT_STATUS_VALUES = [
  "active",
  "on_leave",
  "terminated",
] as const;

export type StaffEmploymentStatus =
  (typeof STAFF_EMPLOYMENT_STATUS_VALUES)[number];

export const NON_TERMINATED_STAFF_EMPLOYMENT_STATUS_VALUES =
  STAFF_EMPLOYMENT_STATUS_VALUES.filter(
    (value) => value !== "terminated",
  ) as Exclude<StaffEmploymentStatus, "terminated">[];

export const STAFF_EMPLOYMENT_STATUS_OPTIONS = [
  { value: "active", label: "Active" },
  { value: "on_leave", label: "On leave" },
  { value: "terminated", label: "Terminated" },
];

export function staffEmploymentStatusLabel(status: string) {
  return status
    .split("_")
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}
