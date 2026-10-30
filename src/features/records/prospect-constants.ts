export const PROSPECT_STATUS_VALUES = [
  "inquiry",
  "applied",
  "under_review",
  "accepted",
  "waitlisted",
  "rejected",
  "converted",
  "archived",
] as const;

export type ProspectStatus = (typeof PROSPECT_STATUS_VALUES)[number];

export const NON_ARCHIVED_PROSPECT_STATUS_VALUES =
  PROSPECT_STATUS_VALUES.filter(
    (value) => value !== "archived" && value !== "converted",
  ) as Exclude<ProspectStatus, "archived" | "converted">[];

export function prospectStatusLabel(status: string) {
  return status
    .split("_")
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}

export const PROSPECT_STATUS_OPTIONS: { value: string; label: string }[] = [
  ...NON_ARCHIVED_PROSPECT_STATUS_VALUES.map((value) => ({
    value,
    label: prospectStatusLabel(value),
  })),
  { value: "converted", label: "Converted" },
  { value: "archived", label: "Archived" },
];

export const PROSPECT_ELIGIBILITY_STATUS_VALUES = [
  "pending",
  "eligible",
  "ineligible",
] as const;

export type ProspectEligibilityStatus =
  (typeof PROSPECT_ELIGIBILITY_STATUS_VALUES)[number];

export function prospectEligibilityStatusLabel(status: string) {
  return status.charAt(0).toUpperCase() + status.slice(1);
}
