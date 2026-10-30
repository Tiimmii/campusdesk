// Story 9.3: no relative-time formatting existed anywhere in this codebase
// before this story (no date-fns, no existing helper) despite "freshness"
// being one of AC1's 4 required dashboard-card slots - without this,
// Story 9.4/9.5 would each independently reinvent it, exactly like
// chartColor() was independently reinvented by Finance and Examinations.
// Built on Intl.RelativeTimeFormat (native, zero new dependencies).

const RELATIVE_TIME_UNITS: {
  unit: Intl.RelativeTimeFormatUnit;
  seconds: number;
}[] = [
  { unit: "year", seconds: 31536000 },
  { unit: "month", seconds: 2592000 },
  { unit: "week", seconds: 604800 },
  { unit: "day", seconds: 86400 },
  { unit: "hour", seconds: 3600 },
  { unit: "minute", seconds: 60 },
];

export function formatRelativeFreshness(date: Date | string | number): string {
  const target = date instanceof Date ? date : new Date(date);

  // Review fix (confirmed independently by 2 review layers): an unparseable
  // string or invalid Date left target.getTime() as NaN, which made every
  // threshold comparison below false (NaN comparisons are always false),
  // falling through to formatter.format(NaN, "second") - either an
  // uncaught RangeError or "NaN seconds ago" rendered on a live dashboard.
  if (Number.isNaN(target.getTime())) {
    return "";
  }

  const diffSeconds = (target.getTime() - Date.now()) / 1000;
  const formatter = new Intl.RelativeTimeFormat("en", { numeric: "auto" });

  for (const { unit, seconds } of RELATIVE_TIME_UNITS) {
    if (Math.abs(diffSeconds) >= seconds) {
      return formatter.format(Math.round(diffSeconds / seconds), unit);
    }
  }
  return formatter.format(Math.round(diffSeconds), "second");
}
