export const institutionTypeValues = [
  "nursery",
  "primary",
  "secondary",
  "boarding",
  "day",
  "university",
  "online",
  "hybrid",
] as const;

export type InstitutionType = (typeof institutionTypeValues)[number];

const INSTITUTION_TYPE_LABELS: Record<InstitutionType, string> = {
  nursery: "Nursery",
  primary: "Primary",
  secondary: "Secondary",
  boarding: "Boarding",
  day: "Day",
  university: "University",
  online: "Online",
  hybrid: "Hybrid",
};

export function formatInstitutionTypeLabel(value: InstitutionType | string) {
  return (
    INSTITUTION_TYPE_LABELS[value as InstitutionType] ??
    value
      .split(/[_-]/)
      .filter(Boolean)
      .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
      .join(" ")
  );
}
