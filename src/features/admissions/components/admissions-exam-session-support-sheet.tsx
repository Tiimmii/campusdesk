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
  forceSubmitAdmissionsExamSession,
  grantAdmissionsExamSessionRetake,
  listAdmissionsExamSessionsForSupport,
  type AdmissionsExamSessionSupportView,
} from "@/features/admissions/exam-session-support-actions";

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

// Forked from examinations/components/assessment-session-support-sheet.tsx,
// not reused - same data-coupling reason as every other admissions fork
// this session (hardcoded action imports). Drops Class/Department (no
// filter dropdowns - prospects have neither) and entry_method (no such
// column on admissions_exam_sessions - access code is the only entry path).
// canGrantRetake is still a prop for structural parity, but in practice
// always equals whatever canManage the caller already computed - Admissions
// has one flat permission, not Examinations' approve/support two-tier split.
function hasLeftWithoutReturning(session: AdmissionsExamSessionSupportView) {
  if (session.status !== "in_progress" || !session.exitedAt) return false;
  if (!session.lastSeenAt) return true;
  return new Date(session.exitedAt) > new Date(session.lastSeenAt);
}

export function AdmissionsExamSessionSupportSheet({
  tenantId,
  tenantSlug,
  admissionsExamId,
  examTitle,
  canGrantRetake,
  open,
  onOpenChange,
}: {
  tenantId: string;
  tenantSlug: string;
  admissionsExamId: string;
  examTitle: string;
  canGrantRetake: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [sessions, setSessions] = useState<AdmissionsExamSessionSupportView[]>(
    [],
  );
  const [loading, setLoading] = useState(true);
  const [forceSubmitTarget, setForceSubmitTarget] =
    useState<AdmissionsExamSessionSupportView | null>(null);
  const [forceSubmitting, setForceSubmitting] = useState(false);
  const [retakeTarget, setRetakeTarget] =
    useState<AdmissionsExamSessionSupportView | null>(null);
  const [grantingRetake, setGrantingRetake] = useState(false);
  const [search, setSearch] = useState("");

  function loadSessions() {
    setLoading(true);
    listAdmissionsExamSessionsForSupport(
      tenantId,
      tenantSlug,
      admissionsExamId,
    ).then((result) => {
      if (result.ok) setSessions(result.data.sessions);
      setLoading(false);
    });
  }

  useEffect(() => {
    if (!open) return;
    loadSessions();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, tenantId, tenantSlug, admissionsExamId]);

  const filteredSessions = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return sessions;
    return sessions.filter((session) =>
      session.prospectName.toLowerCase().includes(query),
    );
  }, [sessions, search]);

  async function handleForceSubmit() {
    if (!forceSubmitTarget) return;
    setForceSubmitting(true);
    const result = await forceSubmitAdmissionsExamSession(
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

  async function handleGrantRetake() {
    if (!retakeTarget) return;
    setGrantingRetake(true);
    const result = await grantAdmissionsExamSessionRetake(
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
              <SheetTitle>{examTitle} — sessions</SheetTitle>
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
          <label className="grid gap-1 text-sm font-medium">
            Search
            <input
              aria-label="Search sessions by prospect name"
              className="h-9 rounded-md border border-input bg-background px-3 text-sm outline-none transition-colors placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring"
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Prospect name"
              type="search"
              value={search}
            />
          </label>
          {loading ? (
            <p className="text-sm text-muted-foreground">Loading…</p>
          ) : sessions.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No sessions yet for this exam.
            </p>
          ) : filteredSessions.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No sessions match this search.
            </p>
          ) : (
            <ul className="space-y-2">
              {filteredSessions.map((session) => (
                <li className="rounded-lg border p-3 text-sm" key={session.id}>
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <p className="font-medium">
                        {session.prospectName}
                        {session.attemptNumber > 1 ? (
                          <span className="ml-1.5 font-normal text-muted-foreground">
                            · Attempt {session.attemptNumber}
                          </span>
                        ) : null}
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
              This finalizes the prospect&rsquo;s already-autosaved answers as
              submitted. Use this only when the prospect cannot submit
              themselves (e.g. a lost connection past the time window). This
              cannot be undone.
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
              rescored. The prospect will get a fresh attempt the next time they
              redeem their access code.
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
