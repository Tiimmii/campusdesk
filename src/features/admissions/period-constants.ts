export const ADMISSION_PERIOD_STATUS_VALUES = [
  "draft",
  "scheduled",
  "open",
  "closed",
  "archived",
] as const;

export type AdmissionPeriodStatus =
  (typeof ADMISSION_PERIOD_STATUS_VALUES)[number];

export const ADMISSION_PERIOD_STATUS_LABELS: Record<
  AdmissionPeriodStatus,
  string
> = {
  draft: "Draft",
  scheduled: "Scheduled",
  open: "Open",
  closed: "Closed",
  archived: "Archived",
};

export const ADMISSION_PERIOD_STATUS_DESCRIPTIONS: Record<
  AdmissionPeriodStatus,
  string
> = {
  draft: "Internal preparation; public applications are unavailable.",
  scheduled: "Ready for a future application window.",
  open: "Eligible to accept public applications during its date window.",
  closed: "Historical review can continue; new applications are unavailable.",
  archived: "Hidden from day-to-day work but retained for history.",
};

export type AdmissionPeriodAcceptingState = {
  accepting: boolean;
  code: "ACCEPTING" | "NOT_OPEN" | "NOT_YET_OPEN" | "CLOSED" | "ARCHIVED";
  message: string;
};

export function deriveAdmissionPeriodAcceptingState(input: {
  status: AdmissionPeriodStatus;
  opensAt: string | null;
  closesAt: string | null;
  now?: Date;
}): AdmissionPeriodAcceptingState {
  const now = input.now ?? new Date();
  const opensAt = input.opensAt ? new Date(input.opensAt) : null;
  const closesAt = input.closesAt ? new Date(input.closesAt) : null;

  if (input.status === "draft") {
    return {
      accepting: false,
      code: "NOT_OPEN",
      message: "Public applications unavailable: this period is still a draft.",
    };
  }

  if (input.status === "scheduled") {
    return {
      accepting: false,
      code: "NOT_YET_OPEN",
      message: "Public applications unavailable: this period is scheduled.",
    };
  }

  if (input.status === "closed") {
    return {
      accepting: false,
      code: "CLOSED",
      message: "Public applications unavailable: this period is closed.",
    };
  }

  if (input.status === "archived") {
    return {
      accepting: false,
      code: "ARCHIVED",
      message: "Public applications unavailable: this period is archived.",
    };
  }

  if (opensAt && now < opensAt) {
    return {
      accepting: false,
      code: "NOT_YET_OPEN",
      message: "Public applications unavailable: this period has not opened.",
    };
  }

  if (closesAt && now > closesAt) {
    return {
      accepting: false,
      code: "CLOSED",
      message: "Public applications unavailable: this period has closed.",
    };
  }

  return {
    accepting: true,
    code: "ACCEPTING",
    message: "Public applications open.",
  };
}

export function admissionPeriodPublicPath(input: {
  tenantSlug: string;
  periodSlug: string;
}) {
  return `/admissions/${input.tenantSlug}/${input.periodSlug}`;
}
