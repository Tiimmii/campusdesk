"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { FeedbackMessage } from "@/components/ui/feedback-message";
import { PendingButton } from "@/components/ui/pending-button";
import { initialEnrollStudentFingerprintState } from "@/features/attendance/action-states";
import { devSimulatedFingerprintCapture } from "@/features/attendance/dev-fingerprint-simulation";
import {
  enrollStudentFingerprint,
  listFingerprintEnrollmentCandidates,
  type FingerprintEnrollmentCandidate,
} from "@/features/attendance/fingerprint-enrollment-actions";

const SEARCH_DEBOUNCE_MS = 350;

const inputClass =
  "h-10 w-full rounded-md border border-input bg-background px-3 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring";

function candidateName(candidate: FingerprintEnrollmentCandidate) {
  return `${candidate.firstName} ${candidate.lastName}`;
}

// Subtask 4.2 - search-then-select (AssessmentAccessCodeDialog's own
// established shape), single-select rather than multi (enrollment is a
// per-student consent action, not a batch operation). Picking a
// not-yet-enrolled candidate switches this same dialog into the
// consent+capture sub-view; picking an already-enrolled one instead hands
// off to the caller (closes this dialog) so removal goes through
// CriticalActionDialog, matching Subtask 4.3's own component choice
// rather than nesting a second Dialog inside this one.
export function FingerprintEnrollmentDialog({
  tenantId,
  tenantSlug,
  open,
  onOpenChange,
  onRequestRemove,
}: {
  tenantId: string;
  tenantSlug: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onRequestRemove: (candidate: FingerprintEnrollmentCandidate) => void;
}) {
  const [search, setSearch] = useState("");
  const [candidates, setCandidates] = useState<
    FingerprintEnrollmentCandidate[]
  >([]);
  const [loadingCandidates, setLoadingCandidates] = useState(false);
  const [selected, setSelected] =
    useState<FingerprintEnrollmentCandidate | null>(null);
  const [consentConfirmed, setConsentConfirmed] = useState(false);
  const [capture, setCapture] = useState("");
  const searchDebounceRef = useRef<number | null>(null);
  const requestIdRef = useRef(0);

  const [state, formAction, isPending] = useActionState(
    enrollStudentFingerprint,
    initialEnrollStudentFingerprintState,
  );

  function fetchCandidates(term: string) {
    const requestId = ++requestIdRef.current;
    setLoadingCandidates(true);
    listFingerprintEnrollmentCandidates(tenantId, tenantSlug, term)
      .then((result) => {
        if (requestId !== requestIdRef.current) return;
        if (!result.ok) {
          toast.error(result.error.message);
          setCandidates([]);
          return;
        }
        setCandidates(result.data);
      })
      .finally(() => {
        if (requestId === requestIdRef.current) setLoadingCandidates(false);
      });
  }

  useEffect(() => {
    if (!open) return;
    fetchCandidates("");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  function handleSearchChange(value: string) {
    setSearch(value);
    if (searchDebounceRef.current) {
      window.clearTimeout(searchDebounceRef.current);
    }
    searchDebounceRef.current = window.setTimeout(() => {
      searchDebounceRef.current = null;
      fetchCandidates(value.trim());
    }, SEARCH_DEBOUNCE_MS);
  }

  function handlePick(candidate: FingerprintEnrollmentCandidate) {
    if (candidate.alreadyEnrolled) {
      onOpenChange(false);
      onRequestRemove(candidate);
      return;
    }
    setSelected(candidate);
    setConsentConfirmed(false);
    setCapture("");
  }

  function reset() {
    // Code review fix: a scheduled (not-yet-fired) debounced search timer
    // used to survive a close/reset within the debounce window - it would
    // fire afterward and overwrite `candidates` with results for a search
    // term no longer shown in the (now-cleared) search box.
    if (searchDebounceRef.current) {
      window.clearTimeout(searchDebounceRef.current);
      searchDebounceRef.current = null;
    }
    setSearch("");
    setSelected(null);
    setConsentConfirmed(false);
    setCapture("");
  }

  const previousStateRef = useRef(state);
  useEffect(() => {
    if (state === previousStateRef.current) return;
    previousStateRef.current = state;
    if (state.ok) {
      toast.success(state.message ?? "Fingerprint enrolled.");
      reset();
      fetchCandidates(search.trim());
    } else if (!state.error.fieldErrors) {
      toast.error(state.error.message);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);

  const error = state.ok === false ? state.error : null;

  return (
    <Dialog
      onOpenChange={(next) => {
        onOpenChange(next);
        if (!next) reset();
      }}
      open={open}
    >
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {selected
              ? `Enroll ${candidateName(selected)}`
              : "Fingerprint enrollment"}
          </DialogTitle>
          <DialogDescription>
            {selected
              ? "Consent must be confirmed before this fingerprint can be enrolled."
              : "Search for a student to enroll or remove their fingerprint."}
          </DialogDescription>
        </DialogHeader>

        {selected ? (
          <form action={formAction} className="space-y-4">
            <input name="tenantId" type="hidden" value={tenantId} />
            <input name="tenantSlug" type="hidden" value={tenantSlug} />
            <input name="studentId" type="hidden" value={selected.studentId} />

            {error ? (
              <FeedbackMessage tone="error">{error.message}</FeedbackMessage>
            ) : null}

            {process.env.NODE_ENV === "production" ? (
              <>
                <FeedbackMessage tone="warning">
                  Fingerprint enrollment needs a compatible scanner connected to
                  this device, which isn&apos;t set up yet.
                </FeedbackMessage>
                <DialogFooter>
                  <Button
                    onClick={() => setSelected(null)}
                    type="button"
                    variant="outline"
                  >
                    Back
                  </Button>
                </DialogFooter>
              </>
            ) : (
              <>
                <input name="capture" type="hidden" value={capture} />
                <div className="space-y-1">
                  <p className="text-sm font-medium">Fingerprint capture</p>
                  <p className="text-xs text-muted-foreground">
                    Dev only - real hardware capture isn&apos;t built yet.
                  </p>
                  <Button
                    onClick={() =>
                      setCapture(
                        devSimulatedFingerprintCapture(selected.studentId),
                      )
                    }
                    size="sm"
                    type="button"
                    variant="outline"
                  >
                    {capture ? "Captured ✓" : "Use test fingerprint (dev only)"}
                  </Button>
                </div>

                <label className="flex items-start gap-2 text-sm">
                  <Checkbox
                    checked={consentConfirmed}
                    name="consentConfirmed"
                    onCheckedChange={(checked) =>
                      setConsentConfirmed(checked === true)
                    }
                  />
                  <span>
                    The student (or their parent/guardian) has consented to
                    fingerprint enrollment for attendance.
                  </span>
                </label>

                <DialogFooter>
                  <Button
                    onClick={() => setSelected(null)}
                    type="button"
                    variant="outline"
                  >
                    Back
                  </Button>
                  <PendingButton
                    disabled={!consentConfirmed || !capture || isPending}
                    pendingLabel="Enrolling"
                  >
                    Enroll
                  </PendingButton>
                </DialogFooter>
              </>
            )}
          </form>
        ) : (
          <div className="space-y-3 py-2">
            <input
              className={inputClass}
              onChange={(event) => handleSearchChange(event.target.value)}
              placeholder="Search by name or admission number"
              value={search}
            />
            <div className="max-h-72 space-y-1 overflow-y-auto rounded-md border p-1">
              {loadingCandidates ? (
                <p className="p-3 text-sm text-muted-foreground">Loading…</p>
              ) : candidates.length === 0 ? (
                <p className="p-3 text-sm text-muted-foreground">
                  No students found.
                </p>
              ) : (
                candidates.map((candidate) => (
                  <button
                    className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-md p-2 text-left text-sm hover:bg-muted/50"
                    key={candidate.studentId}
                    onClick={() => handlePick(candidate)}
                    type="button"
                  >
                    <span>
                      {candidateName(candidate)}
                      {candidate.admissionNumber ? (
                        <span className="text-muted-foreground">
                          {" "}
                          · {candidate.admissionNumber}
                        </span>
                      ) : null}
                    </span>
                    <Badge
                      variant={candidate.alreadyEnrolled ? "success" : "muted"}
                    >
                      {candidate.alreadyEnrolled ? "Enrolled" : "Not enrolled"}
                    </Badge>
                  </button>
                ))
              )}
            </div>
          </div>
        )}

        {!selected ? (
          <DialogFooter>
            <Button
              onClick={() => onOpenChange(false)}
              type="button"
              variant="outline"
            >
              Close
            </Button>
          </DialogFooter>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
