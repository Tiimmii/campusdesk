import { Badge } from "@/components/ui/badge";

export type LoginHistoryEntry = {
  id: string;
  action: string;
  outcome: string;
  occurredAt: string;
  // Only set for the tenant-wide admin view (getTenantLoginHistory) - the
  // self-service view (getOwnLoginHistory) never needs to name the actor,
  // it's always "you".
  actorLabel?: string | null;
};

// Small, closed set (mirrors AuthAuditAction in auth-events.ts) - a local
// label map, not a shared "humanize any audit action" utility, since this
// is the one place a non-technical audience reads these codes directly
// (the admin Audits table shows the raw action string on purpose, matching
// every other entity type there).
const ACTION_LABELS: Record<string, string> = {
  "auth.sign_in.success": "Signed in",
  "auth.sign_in.failure": "Sign-in attempt failed",
  "auth.sign_out.success": "Signed out",
  "auth.recovery.requested": "Password reset requested",
  "auth.password.updated": "Password updated",
};

function formatOccurredAt(value: string) {
  return new Intl.DateTimeFormat("en", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));
}

export function LoginHistoryList({
  entries,
  emptyMessage = "No sign-in activity recorded yet.",
}: {
  entries: LoginHistoryEntry[];
  emptyMessage?: string;
}) {
  if (entries.length === 0) {
    return <p className="text-sm text-muted-foreground">{emptyMessage}</p>;
  }

  return (
    <ul className="divide-y rounded-lg border">
      {entries.map((entry) => (
        <li
          className="flex items-center justify-between gap-3 px-4 py-3 text-sm"
          key={entry.id}
        >
          <span className="flex flex-col">
            {entry.actorLabel ? (
              <span className="font-medium">{entry.actorLabel}</span>
            ) : null}
            <span
              className={
                entry.actorLabel
                  ? "text-xs text-muted-foreground"
                  : "font-medium"
              }
            >
              {ACTION_LABELS[entry.action] ?? entry.action}
            </span>
          </span>
          <span className="flex items-center gap-2 text-muted-foreground">
            {entry.outcome === "failure" ? (
              <Badge variant="destructive">Failed</Badge>
            ) : null}
            {formatOccurredAt(entry.occurredAt)}
          </span>
        </li>
      ))}
    </ul>
  );
}
