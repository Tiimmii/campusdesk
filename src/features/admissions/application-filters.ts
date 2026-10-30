export type ApplicationSort = "recent" | "alphabetical";
export type ApplicationListParams = {
  periodId: string;
  search: string;
  status: string;
  eligibility: string;
  missingFields: "all" | "missing" | "complete";
  assessmentState: "all" | "none" | "scheduled" | "completed" | "cancelled";
  decisionState:
    | "all"
    | "undecided"
    | "accepted"
    | "waitlisted"
    | "rejected"
    | "converted";
  sort: ApplicationSort;
  page: number;
  pageSize: number;
};

const first = (value: string | string[] | undefined) =>
  Array.isArray(value) ? value[0] : value;
const positive = (value: string | undefined, fallback: number) => {
  const parsed = Number.parseInt(value ?? "", 10);
  return Number.isSafeInteger(parsed) && parsed > 0 && parsed <= 10000
    ? parsed
    : fallback;
};

export function parseApplicationListParams(
  input: Record<string, string | string[] | undefined> = {},
): ApplicationListParams {
  const value = (key: string) => first(input[key]);
  const missing = value("missingFields");
  const assessment = value("assessmentState");
  const decision = value("decisionState");
  return {
    periodId: (value("period") ?? "").trim().slice(0, 80),
    search: (value("search") ?? "").trim().slice(0, 80),
    status: (value("status") ?? "all").slice(0, 40),
    eligibility: (value("eligibility") ?? "all").slice(0, 40),
    missingFields:
      missing === "missing" || missing === "complete" ? missing : "all",
    assessmentState: ["none", "scheduled", "completed", "cancelled"].includes(
      assessment ?? "",
    )
      ? (assessment as ApplicationListParams["assessmentState"])
      : "all",
    decisionState: [
      "undecided",
      "accepted",
      "waitlisted",
      "rejected",
      "converted",
    ].includes(decision ?? "")
      ? (decision as ApplicationListParams["decisionState"])
      : "all",
    sort: value("sort") === "alphabetical" ? "alphabetical" : "recent",
    page: positive(value("page"), 1),
    pageSize: Math.min(positive(value("pageSize"), 10), 100),
  };
}

export function applicationListHref(
  tenantSlug: string,
  params: ApplicationListParams,
) {
  const query = new URLSearchParams();
  if (params.periodId) query.set("period", params.periodId);
  for (const [key, value] of Object.entries(params)) {
    if (key === "periodId") continue;
    if (["all", "recent", "", 1, 10].includes(value)) continue;
    query.set(key, String(value));
  }
  const suffix = query.toString();
  return `/${tenantSlug}/admissions/applications${suffix ? `?${suffix}` : ""}`;
}
