"use client";

import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Spinner } from "@/components/ui/spinner";
import {
  forceSubmitAssessmentSession,
  grantAssessmentSessionRetake,
  listAssessmentSessionsForSupport,
  type AssessmentSessionSupportView,
} from "@/features/examinations/assessment-session-actions";
import type { AssessmentRow } from "@/features/examinations/assessment-list-query";

const STATUS_LABELS: Record<string, string> = {
  not_started: "Not started",
  in_progress: "In progress",
  submitted: "Submitted",
  expired: "Expired",
};

function formatTimestamp(value: string | null) {
  if (!value) return "—";
  return new Date(value).toLocaleString();
}

// exited_at is a plain "last voluntary exit" marker (no clearing logic on
// return - see migration 000084's header) - last_seen_at already keeps
// advancing via the 60s heartbeat once the student reopens the exam, so
// comparing the two tells us whether they've been back since they left.
function hasLeftWithoutReturning(session: AssessmentSessionSupportView) {
  if (session.status !== "in_progress" || !session.exitedAt) return false;
  if (!session.lastSeenAt) return true;
  return new Date(session.exitedAt) > new Date(session.lastSeenAt);
}

// Status/timestamps only - never answer content or scores (Resolved
// Decision 9). This is the entire UI surface AC3's "recoverable state is
// shown without granting ICT grading authority" maps to.
export function AssessmentSessionSupportSheet({
  tenantId,
  tenantSlug,
  assessment,
  canGrantRetake,
  open,
  onOpenChange,
}: {
  tenantId: string;
  tenantSlug: string;
  assessment: AssessmentRow;
  canGrantRetake: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [sessions, setSessions] = useState<AssessmentSessionSupportView[]>([]);
  const [loading, setLoading] = useState(true);
  const [forceSubmitTarget, setForceSubmitTarget] =
    useState<AssessmentSessionSupportView | null>(null);
  const [forceSubmitting, setForceSubmitting] = useState(false);
  const [retakeTarget, setRetakeTarget] =
    useState<AssessmentSessionSupportView | null>(null);
  const [grantingRetake, setGrantingRetake] = useState(false);
  const [search, setSearch] = useState("");
  const [academicLevelFilter, setAcademicLevelFilter] = useState("all");
  const [departmentFilter, setDepartmentFilter] = useState("all");

  // One-time fetch on open, not a live/polling view (Resolved Decision 9's
  // recovery-view scope never required real-time updates) - the Refresh
  // button below is the only way to pull fresh state without closing and
  // reopening the sheet.
  function loadSessions() {
    setLoading(true);
    listAssessmentSessionsForSupport(tenantId, tenantSlug, assessment.id).then(
      (result) => {
        if (result.ok) setSessions(result.data.sessions);
        setLoading(false);
      },
    );
  }

  useEffect(() => {
    if (!open) return;
    loadSessions();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, tenantId, tenantSlug, assessment.id]);

  // Filter options are derived from whatever's already loaded (not a
  // separate query) - a single assessment's session list is small enough
  // that fetching once and filtering client-side is the right scope here.
  const academicLevelOptions = useMemo(() => {
    const seen = new Map<string, string>();
    for (const session of sessions) {
      if (session.academicLevelId && session.academicLevelName) {
        seen.set(session.academicLevelId, session.academicLevelName);
      }
    }
    return Array.from(seen.entries());
  }, [sessions]);

  const departmentOptions = useMemo(() => {
    const seen = new Map<string, string>();
    for (const session of sessions) {
      if (session.departmentId && session.departmentName) {
        seen.set(session.departmentId, session.departmentName);
      }
    }
    return Array.from(seen.entries());
  }, [sessions]);

  const filteredSessions = useMemo(() => {
    const query = search.trim().toLowerCase();
    return sessions.filter((session) => {
      if (query && !session.studentName.toLowerCase().includes(query))
        return false;
      if (
        academicLevelFilter !== "all" &&
        session.academicLevelId !== academicLevelFilter
      )
        return false;
      if (
        departmentFilter !== "all" &&
        session.departmentId !== departmentFilter
      )
        return false;
      return true;
    });
  }, [sessions, search, academicLevelFilter, departmentFilter]);

  // Code review fix (pairs with the auto-expire backstop in the Inngest
  // workflow): a session that missed the 30-second submit grace window
  // previously had no recovery path at all - stuck in_progress forever.
  // This lets ICT finalize a student's already-autosaved answers directly
  // from the recovery view.
  async function handleForceSubmit() {
    if (!forceSubmitTarget) return;
    setForceSubmitting(true);
    const result = await forceSubmitAssessmentSession(
      tenantId,
      tenantSlug,
      forceSubmitTarget.id,
    );
    setForceSubmitting(false);
    setForceSubmitTarget(null);
    if (result.ok) {
      toast.success(result.message ?? "Session was force-submitted.");
      loadSessions();
    } else {
      toast.error(result.error.message);
    }
  }

  // User request: allow a retake even after submission. Only supersedes the
  // old attempt - the student gets a fresh session the next time they
  // start/redeem their code (see migration 000085's header).
  async function handleGrantRetake() {
    if (!retakeTarget) return;
    setGrantingRetake(true);
    const result = await grantAssessmentSessionRetake(
      tenantId,
      tenantSlug,
      retakeTarget.id,
    );
    setGrantingRetake(false);
    setRetakeTarget(null);
    if (result.ok) {
      toast.success(result.message ?? "Retake granted.");
      loadSessions();
    } else {
      toast.error(result.error.message);
    }
  }

  return (
    <Sheet onOpenChange={onOpenChange} open={open}>
      <SheetContent className="w-full sm:max-w-xl">
        <SheetHeader>
          <div className="flex items-start justify-between gap-2">
            <div>
              <SheetTitle>{assessment.title} — sessions</SheetTitle>
              <SheetDescription>
                Recovery visibility only — status and timestamps, never answer
                content or scores.
              </SheetDescription>
            </div>
            <Button
              disabled={loading}
              onClick={loadSessions}
              size="sm"
              type="button"
              variant="outline"
            >
              Refresh
            </Button>
          </div>
        </SheetHeader>
        <div className="space-y-3 px-4 pb-6">
          <div className="flex flex-wrap gap-2">
            <label className="grid flex-1 gap-1 text-sm font-medium">
              Search
              <input
                aria-label="Search sessions by student name"
                className="h-9 rounded-md border border-input bg-background px-3 text-sm outline-none transition-colors placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring"
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Student name"
                type="search"
                value={search}
              />
            </label>
            <label className="grid gap-1 text-sm font-medium">
              Class
              <select
                aria-label="Filter by class"
                className="h-9 rounded-md border border-input bg-background px-3 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring"
                onChange={(event) => setAcademicLevelFilter(event.target.value)}
                value={academicLevelFilter}
              >
                <option value="all">All classes</option>
                {academicLevelOptions.map(([id, name]) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
            <label className="grid gap-1 text-sm font-medium">
              Department
              <select
                aria-label="Filter by department"
                className="h-9 rounded-md border border-input bg-background px-3 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring"
                onChange={(event) => setDepartmentFilter(event.target.value)}
                value={departmentFilter}
              >
                <option value="all">All departments</option>
                {departmentOptions.map(([id, name]) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {loading ? (
            <p className="text-sm text-muted-foreground">Loading…</p>
          ) : sessions.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No sessions yet for this assessment.
            </p>
          ) : filteredSessions.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No sessions match this search or filter.
            </p>
          ) : (
            <ul className="space-y-2">
              {filteredSessions.map((session) => (
                <li className="rounded-lg border p-3 text-sm" key={session.id}>
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <p className="font-medium">
                        {session.studentName}
                        {session.attemptNumber > 1 ? (
                          <span className="ml-1.5 font-normal text-muted-foreground">
                            · Attempt {session.attemptNumber}
                          </span>
                        ) : null}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {[session.academicLevelName, session.departmentName]
                          .filter(Boolean)
                          .join(" · ") || "—"}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5">
                      {hasLeftWithoutReturning(session) ? (
                        <Badge variant="destructive">Left exam</Badge>
                      ) : null}
                      {session.supersededAt ? (
                        <Badge variant="outline">Superseded</Badge>
                      ) : (
                        <Badge variant="outline">
                          {STATUS_LABELS[session.status] ?? session.status}
                        </Badge>
                      )}
                    </div>
                  </div>
                  <div className="mt-1 flex justify-end">
                    <span className="text-xs text-muted-foreground">
                      {session.entryMethod === "access_code"
                        ? "Access code"
                        : "Signed in"}
                    </span>
                  </div>
                  <dl className="mt-2 grid grid-cols-2 gap-1 text-xs text-muted-foreground">
                    <dt>Started</dt>
                    <dd>{formatTimestamp(session.startedAt)}</dd>
                    <dt>Submitted</dt>
                    <dd>{formatTimestamp(session.submittedAt)}</dd>
                    <dt>Last seen</dt>
                    <dd>{formatTimestamp(session.lastSeenAt)}</dd>
                    <dt>Exited</dt>
                    <dd>{formatTimestamp(session.exitedAt)}</dd>
                    <dt>Ends by</dt>
                    <dd>{formatTimestamp(session.expectedEndsAt)}</dd>
                  </dl>
                  {(session.status === "in_progress" ||
                    session.status === "expired") && (
                    <div className="mt-2 flex justify-end">
                      <Button
                        onClick={() => setForceSubmitTarget(session)}
                        size="sm"
                        type="button"
                        variant="outline"
                      >
                        Force submit
                      </Button>
                    </div>
                  )}
                  {canGrantRetake &&
                    session.status === "submitted" &&
                    !session.supersededAt && (
                      <div className="mt-2 flex justify-end">
                        <Button
                          onClick={() => setRetakeTarget(session)}
                          size="sm"
                          type="button"
                          variant="outline"
                        >
                          Grant retake
                        </Button>
                      </div>
                    )}
                </li>
              ))}
            </ul>
          )}
        </div>
      </SheetContent>

      <Dialog
        onOpenChange={(next) => {
          if (!next) setForceSubmitTarget(null);
        }}
        open={forceSubmitTarget !== null}
      >
        <DialogContent showCloseButton={!forceSubmitting}>
          <DialogHeader>
            <DialogTitle>Force-submit this session?</DialogTitle>
            <DialogDescription>
              This finalizes the student&rsquo;s already-autosaved answers as
              submitted. Use this only when the student cannot submit themselves
              (e.g. a lost connection past the time window). This cannot be
              undone.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              disabled={forceSubmitting}
              onClick={() => setForceSubmitTarget(null)}
              type="button"
              variant="outline"
            >
              Cancel
            </Button>
            <Button
              aria-disabled={forceSubmitting}
              disabled={forceSubmitting}
              onClick={handleForceSubmit}
              type="button"
            >
              {forceSubmitting ? (
                <Spinner aria-hidden="true" label="Submitting…" />
              ) : null}
              <span aria-live="polite">
                {forceSubmitting ? "Submitting…" : "Force submit"}
              </span>
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        onOpenChange={(next) => {
          if (!next) setRetakeTarget(null);
        }}
        open={retakeTarget !== null}
      >
        <DialogContent showCloseButton={!grantingRetake}>
          <DialogHeader>
            <DialogTitle>Grant a retake?</DialogTitle>
            <DialogDescription>
              This attempt is kept as history - it will not be deleted or
              rescored. The student will get a fresh attempt the next time they
              start the assessment or use their access code.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              disabled={grantingRetake}
              onClick={() => setRetakeTarget(null)}
              type="button"
              variant="outline"
            >
              Cancel
            </Button>
            <Button
              aria-disabled={grantingRetake}
              disabled={grantingRetake}
              onClick={handleGrantRetake}
              type="button"
            >
              {grantingRetake ? (
                <Spinner aria-hidden="true" label="Granting…" />
              ) : null}
              <span aria-live="polite">
                {grantingRetake ? "Granting…" : "Grant retake"}
              </span>
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Sheet>
  );
}
