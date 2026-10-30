"use client";

import { useActionState, useEffect, useRef, useState } from "react";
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
import { PendingButton } from "@/components/ui/pending-button";
import {
  initialEnrollStudentInSubjectState,
  initialUnenrollStudentFromSubjectState,
} from "@/features/academic-structure/action-states";
import {
  enrollStudentInSubject,
  listSubjectEnrolledStudents,
  listSubjectEnrollmentCandidates,
  unenrollStudentFromSubject,
  type SubjectEnrolledStudent,
  type SubjectEnrollmentCandidate,
} from "@/features/academic-structure/subject-enrollment-actions";

const SEARCH_DEBOUNCE_MS = 350;

const inputClass =
  "h-10 w-full rounded-md border border-input bg-background px-3 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring";

function candidateName(candidate: { firstName: string; lastName: string }) {
  return `${candidate.firstName} ${candidate.lastName}`;
}

// A single enrolled student's own remove button - a separate component
// (not a shared top-level action) so each row carries its own independent
// useActionState/pending state, matching this codebase's useActionState
// convention while still supporting a list where any row can be acted on
// at any time (a single shared action instance can only track one pending
// submission at once).
function EnrolledStudentRow({
  tenantId,
  tenantSlug,
  subjectId,
  student,
  onRemoved,
}: {
  tenantId: string;
  tenantSlug: string;
  subjectId: string;
  student: SubjectEnrolledStudent;
  onRemoved: (studentId: string) => void;
}) {
  const [state, formAction] = useActionState(
    unenrollStudentFromSubject,
    initialUnenrollStudentFromSubjectState,
  );
  const previousStateRef = useRef(state);

  useEffect(() => {
    if (state === previousStateRef.current) return;
    previousStateRef.current = state;
    if (state.ok) {
      toast.success(state.message ?? "Student unenrolled.");
      onRemoved(student.studentId);
    } else {
      toast.error(state.error.message);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);

  return (
    <form
      action={formAction}
      className="flex items-center justify-between gap-2 rounded-md p-2 text-sm"
    >
      <input name="tenantId" type="hidden" value={tenantId} />
      <input name="tenantSlug" type="hidden" value={tenantSlug} />
      <input name="studentId" type="hidden" value={student.studentId} />
      <input name="subjectId" type="hidden" value={subjectId} />
      <span>
        {candidateName(student)}
        {student.admissionNumber ? (
          <span className="text-muted-foreground">
            {" "}
            · {student.admissionNumber}
          </span>
        ) : null}
      </span>
      <PendingButton pendingLabel="Removing" size="sm" variant="outline">
        Remove
      </PendingButton>
    </form>
  );
}

// A single candidate's own "Add" button - mirrors EnrolledStudentRow's
// own-form/own-useActionState shape so simultaneous Add clicks across
// different rows stay independent, instead of sharing one form/hidden
// input across the whole candidate list.
function CandidateRow({
  tenantId,
  tenantSlug,
  subjectId,
  candidate,
  onEnrolled,
}: {
  tenantId: string;
  tenantSlug: string;
  subjectId: string;
  candidate: SubjectEnrollmentCandidate;
  onEnrolled: () => void;
}) {
  const [state, formAction] = useActionState(
    enrollStudentInSubject,
    initialEnrollStudentInSubjectState,
  );
  const previousStateRef = useRef(state);

  useEffect(() => {
    if (state === previousStateRef.current) return;
    previousStateRef.current = state;
    if (state.ok) {
      toast.success(state.message ?? "Student enrolled.");
      onEnrolled();
    } else {
      toast.error(state.error.message);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);

  return (
    <form
      action={formAction}
      className="flex items-center justify-between gap-2 rounded-md p-2 text-sm hover:bg-muted/50"
    >
      <input name="tenantId" type="hidden" value={tenantId} />
      <input name="tenantSlug" type="hidden" value={tenantSlug} />
      <input name="studentId" type="hidden" value={candidate.studentId} />
      <input name="subjectId" type="hidden" value={subjectId} />
      <span>
        {candidateName(candidate)}
        {candidate.admissionNumber ? (
          <span className="text-muted-foreground">
            {" "}
            · {candidate.admissionNumber}
          </span>
        ) : null}
      </span>
      {candidate.alreadyEnrolled ? (
        <Badge variant="success">Enrolled</Badge>
      ) : (
        <PendingButton pendingLabel="Adding" size="sm" variant="outline">
          Add
        </PendingButton>
      )}
    </form>
  );
}

// Task 4, Subtask 4.1 - search-then-multi-select, with a persistent
// "Currently enrolled (N)" list shown alongside the search-to-add list
// (not single-select-into-a-sub-view like FingerprintEnrollmentDialog -
// enrollment is a batch/ongoing roster-management action, not a
// per-student consent flow).
export function SubjectEnrollmentDialog({
  tenantId,
  tenantSlug,
  subjectId,
  subjectName,
  open,
  onOpenChange,
}: {
  tenantId: string;
  tenantSlug: string;
  subjectId: string;
  subjectName: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [search, setSearch] = useState("");
  const [candidates, setCandidates] = useState<SubjectEnrollmentCandidate[]>(
    [],
  );
  const [loadingCandidates, setLoadingCandidates] = useState(false);
  const [enrolled, setEnrolled] = useState<SubjectEnrolledStudent[]>([]);
  const [loadingEnrolled, setLoadingEnrolled] = useState(false);
  const searchDebounceRef = useRef<number | null>(null);
  const requestIdRef = useRef(0);

  function fetchCandidates(term: string) {
    const requestId = ++requestIdRef.current;
    setLoadingCandidates(true);
    listSubjectEnrollmentCandidates(tenantId, tenantSlug, subjectId, term)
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

  function fetchEnrolled() {
    setLoadingEnrolled(true);
    listSubjectEnrolledStudents(tenantId, tenantSlug, subjectId)
      .then((result) => {
        if (!result.ok) {
          toast.error(result.error.message);
          setEnrolled([]);
          return;
        }
        setEnrolled(result.data);
      })
      .finally(() => setLoadingEnrolled(false));
  }

  useEffect(() => {
    if (!open) return;
    fetchCandidates("");
    fetchEnrolled();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, subjectId]);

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

  function reset() {
    if (searchDebounceRef.current) {
      window.clearTimeout(searchDebounceRef.current);
      searchDebounceRef.current = null;
    }
    setSearch("");
    setCandidates([]);
    setEnrolled([]);
  }

  function handleEnrolled() {
    fetchCandidates(search.trim());
    fetchEnrolled();
  }

  function handleRemoved(studentId: string) {
    setEnrolled((current) =>
      current.filter((row) => row.studentId !== studentId),
    );
    fetchCandidates(search.trim());
  }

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
          <DialogTitle>Manage enrollment - {subjectName}</DialogTitle>
          <DialogDescription>
            Add or remove students enrolled in this subject. Enrolled students
            can come from any academic level or department.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-2">
          <p className="text-sm font-medium">
            Currently enrolled ({enrolled.length})
          </p>
          <div className="max-h-40 space-y-1 overflow-y-auto rounded-md border p-1">
            {loadingEnrolled ? (
              <p className="p-3 text-sm text-muted-foreground">Loading…</p>
            ) : enrolled.length === 0 ? (
              <p className="p-3 text-sm text-muted-foreground">
                No students enrolled yet.
              </p>
            ) : (
              enrolled.map((student) => (
                <EnrolledStudentRow
                  key={student.studentId}
                  onRemoved={handleRemoved}
                  student={student}
                  subjectId={subjectId}
                  tenantId={tenantId}
                  tenantSlug={tenantSlug}
                />
              ))
            )}
          </div>
        </div>

        <div className="space-y-3">
          <input
            className={inputClass}
            onChange={(event) => handleSearchChange(event.target.value)}
            placeholder="Search by name or admission number"
            value={search}
          />
          <div className="max-h-56 space-y-1 overflow-y-auto rounded-md border p-1">
            {loadingCandidates ? (
              <p className="p-3 text-sm text-muted-foreground">Loading…</p>
            ) : candidates.length === 0 ? (
              <p className="p-3 text-sm text-muted-foreground">
                No students found.
              </p>
            ) : (
              candidates.map((candidate) => (
                <CandidateRow
                  candidate={candidate}
                  key={candidate.studentId}
                  onEnrolled={handleEnrolled}
                  subjectId={subjectId}
                  tenantId={tenantId}
                  tenantSlug={tenantSlug}
                />
              ))
            )}
          </div>
        </div>

        <DialogFooter>
          <Button
            onClick={() => onOpenChange(false)}
            type="button"
            variant="outline"
          >
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
