"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { toast } from "sonner";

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
import { initialExaminationActionState } from "@/features/examinations/action-states";
import {
  archiveAssessment,
  createAssessment,
  deleteAssessment,
  updateAssessment,
} from "@/features/examinations/assessment-actions";
import {
  ASSESSMENT_STATUSES,
  type AssessmentStatus,
} from "@/features/examinations/examination-schemas";
import type { ExaminationAcademicOptions } from "@/features/examinations/examination-queries";
import {
  ASSESSMENT_STATUS_LABELS,
  type AssessmentRow,
} from "@/features/examinations/assessment-list-query";

const inputClass =
  "h-10 rounded-md border border-input bg-background px-3 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring";

function toLocalInputValue(iso: string | null | undefined) {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const offsetMs = date.getTimezoneOffset() * 60000;
  return new Date(date.getTime() - offsetMs).toISOString().slice(0, 16);
}

function toIsoFromLocal(value: string) {
  if (!value) return "";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : date.toISOString();
}

function AssessmentFields({
  academicOptions,
  defaults,
  errorFieldErrors,
  status,
  setStatus,
  scheduledOpensAt,
  setScheduledOpensAt,
  scheduledClosesAt,
  setScheduledClosesAt,
}: {
  academicOptions: ExaminationAcademicOptions;
  defaults?: AssessmentRow;
  errorFieldErrors?: Record<string, string[]>;
  status: AssessmentStatus;
  setStatus: (status: AssessmentStatus) => void;
  scheduledOpensAt: string;
  setScheduledOpensAt: (value: string) => void;
  scheduledClosesAt: string;
  setScheduledClosesAt: (value: string) => void;
}) {
  return (
    <>
      {/* Code review follow-up: only submit the schedule window while
          status is actually "scheduled" - previously these hidden fields
          always mirrored the (possibly stale) local state even after the
          user switched back to "Draft" and the visible date fields
          disappeared, silently resubmitting a schedule the user could no
          longer see or edit. */}
      <input
        name="scheduledOpensAt"
        type="hidden"
        value={status === "scheduled" ? toIsoFromLocal(scheduledOpensAt) : ""}
      />
      <input
        name="scheduledClosesAt"
        type="hidden"
        value={status === "scheduled" ? toIsoFromLocal(scheduledClosesAt) : ""}
      />
      <label className="grid gap-1 text-sm font-medium">
        Title
        <input
          className={inputClass}
          defaultValue={defaults?.title}
          name="title"
          placeholder="e.g. Mid-term Mathematics Exam"
          required
        />
        {errorFieldErrors?.title?.[0] ? (
          <span className="text-xs text-destructive">
            {errorFieldErrors.title[0]}
          </span>
        ) : null}
      </label>
      <label className="grid gap-1 text-sm font-medium">
        Subject
        <select
          className={inputClass}
          defaultValue={defaults?.subjectId ?? ""}
          name="subjectId"
          required
        >
          <option disabled value="">
            Choose a subject
          </option>
          {academicOptions.subjects.map((subject) => (
            <option key={subject.id} value={subject.id}>
              {subject.name}
            </option>
          ))}
        </select>
        {errorFieldErrors?.subjectId?.[0] ? (
          <span className="text-xs text-destructive">
            {errorFieldErrors.subjectId[0]}
          </span>
        ) : null}
      </label>
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="grid gap-1 text-sm font-medium">
          Academic level
          <select
            className={inputClass}
            defaultValue={defaults?.academicLevelId ?? ""}
            name="academicLevelId"
          >
            <option value="">Any level</option>
            {academicOptions.levels.map((level) => (
              <option key={level.id} value={level.id}>
                {level.name}
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-1 text-sm font-medium">
          Department
          <select
            className={inputClass}
            defaultValue={defaults?.departmentId ?? ""}
            name="departmentId"
          >
            <option value="">Any department</option>
            {academicOptions.departments.map((department) => (
              <option key={department.id} value={department.id}>
                {department.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="grid gap-1 text-sm font-medium">
          Duration (minutes)
          <input
            className={inputClass}
            defaultValue={defaults?.durationMinutes}
            min={1}
            name="durationMinutes"
            required
            type="number"
          />
          {errorFieldErrors?.durationMinutes?.[0] ? (
            <span className="text-xs text-destructive">
              {errorFieldErrors.durationMinutes[0]}
            </span>
          ) : null}
        </label>
        <label className="grid gap-1 text-sm font-medium">
          Passing score
          <input
            className={inputClass}
            defaultValue={defaults?.passingScore ?? ""}
            min={0}
            name="passingScore"
            step="any"
            type="number"
          />
        </label>
      </div>
      <label className="grid gap-1 text-sm font-medium">
        Status
        <select
          className={inputClass}
          name="status"
          onChange={(event) =>
            setStatus(event.target.value as AssessmentStatus)
          }
          value={status}
        >
          {ASSESSMENT_STATUSES.map((value) => (
            <option key={value} value={value}>
              {ASSESSMENT_STATUS_LABELS[value]}
            </option>
          ))}
        </select>
      </label>
      {status === "scheduled" ? (
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="grid gap-1 text-sm font-medium">
            Opens at
            <input
              className={inputClass}
              onChange={(event) => setScheduledOpensAt(event.target.value)}
              type="datetime-local"
              value={scheduledOpensAt}
            />
            {errorFieldErrors?.scheduledOpensAt?.[0] ? (
              <span className="text-xs text-destructive">
                {errorFieldErrors.scheduledOpensAt[0]}
              </span>
            ) : null}
          </label>
          <label className="grid gap-1 text-sm font-medium">
            Closes at
            <input
              className={inputClass}
              onChange={(event) => setScheduledClosesAt(event.target.value)}
              type="datetime-local"
              value={scheduledClosesAt}
            />
            {errorFieldErrors?.scheduledClosesAt?.[0] ? (
              <span className="text-xs text-destructive">
                {errorFieldErrors.scheduledClosesAt[0]}
              </span>
            ) : null}
          </label>
        </div>
      ) : null}
      {/* User-reported: a checkbox row with inline helper text (e.g. "Show
          results immediately after submission (auto-graded score, with a
          pending note...)") wrapped across multiple lines in this narrow
          fieldset with items-center, leaving the checkbox visually
          floating away from its own label text. Every checkbox row now
          stacks its label above its (optional) helper text in a column
          next to the checkbox, with the checkbox top-aligned via
          items-start, so wrapping never disconnects the two. */}
      <fieldset className="grid gap-3 rounded-md border p-3">
        <legend className="px-1 text-sm font-medium">Delivery settings</legend>
        <label className="flex items-start gap-2 text-sm">
          <input
            className="mt-0.5 h-4 w-4 shrink-0 rounded border-input"
            defaultChecked={defaults?.randomizeQuestions ?? false}
            name="randomizeQuestions"
            type="checkbox"
          />
          Randomize question order for each participant
        </label>
        <label className="flex items-start gap-2 text-sm">
          <input
            className="mt-0.5 h-4 w-4 shrink-0 rounded border-input"
            defaultChecked={defaults?.randomizeOptions ?? false}
            name="randomizeOptions"
            type="checkbox"
          />
          Randomize answer option order for each participant
        </label>
        <label className="flex items-start gap-2 text-sm">
          <input
            className="mt-0.5 h-4 w-4 shrink-0 rounded border-input"
            defaultChecked={defaults?.enableProctoring ?? false}
            name="enableProctoring"
            type="checkbox"
          />
          <span className="flex flex-col gap-0.5">
            <span>Enable proctoring</span>
            <span className="text-xs text-muted-foreground">
              Monitoring not yet implemented.
            </span>
          </span>
        </label>
        <label className="flex items-start gap-2 text-sm">
          <input
            className="mt-0.5 h-4 w-4 shrink-0 rounded border-input"
            defaultChecked={defaults?.revealResultsImmediately ?? false}
            name="revealResultsImmediately"
            type="checkbox"
          />
          <span className="flex flex-col gap-0.5">
            <span>Show results immediately after submission</span>
            <span className="text-xs text-muted-foreground">
              Auto-graded score, with a pending note for any ungraded
              short-answer questions.
            </span>
          </span>
        </label>
        <label className="flex items-start gap-2 text-sm">
          <input
            className="mt-0.5 h-4 w-4 shrink-0 rounded border-input"
            defaultChecked={defaults?.accessCodeOnly ?? false}
            name="accessCodeOnly"
            type="checkbox"
          />
          <span className="flex flex-col gap-0.5">
            <span>Access code only</span>
            <span className="text-xs text-muted-foreground">
              Hidden from a student&apos;s own dashboard - can only be sat with
              a staff-issued access code and PIN, e.g. in an ICT lab.
            </span>
          </span>
        </label>
        <label className="grid gap-1 text-sm font-medium">
          Questions per participant (optional)
          <input
            className={inputClass}
            defaultValue={defaults?.questionPickCount ?? ""}
            min={1}
            name="questionPickCount"
            placeholder="e.g. 50"
            type="number"
          />
          <span className="text-xs text-muted-foreground">
            Leave blank to give every participant every attached question. If
            set, each participant receives this many questions randomly drawn
            from the pool.
          </span>
          {errorFieldErrors?.questionPickCount?.[0] ? (
            <span className="text-xs text-destructive">
              {errorFieldErrors.questionPickCount[0]}
            </span>
          ) : null}
        </label>
      </fieldset>
    </>
  );
}

export function AssessmentCreateDialog({
  tenantId,
  tenantSlug,
  academicOptions,
  open,
  onOpenChange,
  onMutated,
}: {
  tenantId: string;
  tenantSlug: string;
  academicOptions: ExaminationAcademicOptions;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onMutated: () => void;
}) {
  const [state, formAction, isPending] = useActionState(
    createAssessment,
    initialExaminationActionState,
  );
  const error = state.ok === false ? state.error : null;
  const previousSuccessIdRef = useRef("");
  const [status, setStatus] = useState<AssessmentStatus>("draft");
  const [scheduledOpensAt, setScheduledOpensAt] = useState("");
  const [scheduledClosesAt, setScheduledClosesAt] = useState("");

  useEffect(() => {
    if (
      state.ok &&
      state.data.id &&
      state.data.id !== previousSuccessIdRef.current
    ) {
      previousSuccessIdRef.current = state.data.id;
      toast.success(state.message ?? "Assessment created.");
      onOpenChange(false);
      onMutated();
    }
    if (!state.ok && !state.error.fieldErrors) {
      toast.error(state.error.message);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onOpenChange, state]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent showCloseButton={!isPending}>
        <form action={formAction}>
          <input name="tenantId" type="hidden" value={tenantId} />
          <input name="tenantSlug" type="hidden" value={tenantSlug} />
          <DialogHeader>
            <DialogTitle>Add assessment</DialogTitle>
            <DialogDescription>
              Create an assessment within your assigned academic scope.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-4">
            <AssessmentFields
              academicOptions={academicOptions}
              errorFieldErrors={error?.fieldErrors}
              scheduledClosesAt={scheduledClosesAt}
              scheduledOpensAt={scheduledOpensAt}
              setScheduledClosesAt={setScheduledClosesAt}
              setScheduledOpensAt={setScheduledOpensAt}
              setStatus={setStatus}
              status={status}
            />
          </div>
          <DialogFooter>
            <Button
              disabled={isPending}
              onClick={() => onOpenChange(false)}
              type="button"
              variant="outline"
            >
              Cancel
            </Button>
            <PendingButton pendingLabel="Creating">
              Add assessment
            </PendingButton>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function AssessmentEditDialog({
  tenantId,
  tenantSlug,
  assessment,
  academicOptions,
  open,
  onOpenChange,
  onMutated,
}: {
  tenantId: string;
  tenantSlug: string;
  assessment: AssessmentRow;
  academicOptions: ExaminationAcademicOptions;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onMutated: () => void;
}) {
  const [state, formAction, isPending] = useActionState(
    updateAssessment,
    initialExaminationActionState,
  );
  const error = state.ok === false ? state.error : null;
  const previousSuccessIdRef = useRef("");
  const [status, setStatus] = useState<AssessmentStatus>(
    assessment.status === "scheduled" ? "scheduled" : "draft",
  );
  const [scheduledOpensAt, setScheduledOpensAt] = useState(
    toLocalInputValue(assessment.scheduledOpensAt),
  );
  const [scheduledClosesAt, setScheduledClosesAt] = useState(
    toLocalInputValue(assessment.scheduledClosesAt),
  );

  useEffect(() => {
    if (
      state.ok &&
      state.data.id &&
      state.data.id !== previousSuccessIdRef.current
    ) {
      previousSuccessIdRef.current = state.data.id;
      toast.success(state.message ?? "Assessment updated.");
      onOpenChange(false);
      onMutated();
    }
    if (!state.ok && !state.error.fieldErrors) {
      toast.error(state.error.message);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onOpenChange, state]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent showCloseButton={!isPending}>
        <form action={formAction}>
          <input name="tenantId" type="hidden" value={tenantId} />
          <input name="tenantSlug" type="hidden" value={tenantSlug} />
          <input name="id" type="hidden" value={assessment.id} />
          <input
            name="expectedUpdatedAt"
            type="hidden"
            value={assessment.updatedAt}
          />
          <DialogHeader>
            <DialogTitle>Edit assessment</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-4">
            <AssessmentFields
              academicOptions={academicOptions}
              defaults={assessment}
              errorFieldErrors={error?.fieldErrors}
              scheduledClosesAt={scheduledClosesAt}
              scheduledOpensAt={scheduledOpensAt}
              setScheduledClosesAt={setScheduledClosesAt}
              setScheduledOpensAt={setScheduledOpensAt}
              setStatus={setStatus}
              status={status}
            />
          </div>
          <DialogFooter>
            <Button
              disabled={isPending}
              onClick={() => onOpenChange(false)}
              type="button"
              variant="outline"
            >
              Cancel
            </Button>
            <PendingButton pendingLabel="Saving">Save changes</PendingButton>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function AssessmentArchiveDialog({
  tenantId,
  tenantSlug,
  assessment,
  open,
  onOpenChange,
  onMutated,
}: {
  tenantId: string;
  tenantSlug: string;
  assessment: AssessmentRow;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onMutated: () => void;
}) {
  const [state, formAction, isPending] = useActionState(
    archiveAssessment,
    initialExaminationActionState,
  );
  const previousSuccessIdRef = useRef("");

  useEffect(() => {
    if (
      state.ok &&
      state.data.id &&
      state.data.id !== previousSuccessIdRef.current
    ) {
      previousSuccessIdRef.current = state.data.id;
      toast.success(state.message ?? "Assessment archived.");
      onOpenChange(false);
      onMutated();
    }
    if (!state.ok && !state.error.fieldErrors) {
      toast.error(state.error.message);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onOpenChange, state]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent showCloseButton={!isPending}>
        <form action={formAction}>
          <input name="tenantId" type="hidden" value={tenantId} />
          <input name="tenantSlug" type="hidden" value={tenantSlug} />
          <input name="id" type="hidden" value={assessment.id} />
          <input
            name="expectedUpdatedAt"
            type="hidden"
            value={assessment.updatedAt}
          />
          <DialogHeader>
            <DialogTitle>Archive assessment</DialogTitle>
            <DialogDescription>
              Archiving keeps this assessment in history but hides it from
              active use.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-4">
            <p className="rounded-lg border bg-muted/50 p-4 text-sm font-medium">
              {assessment.title}
            </p>
            <label className="flex items-start gap-2 text-sm font-medium">
              <input
                className="mt-1 h-4 w-4"
                name="confirmation"
                required
                type="checkbox"
                value="confirm-assessment-archive"
              />
              I confirm this assessment should be archived.
            </label>
          </div>
          <DialogFooter>
            <Button
              disabled={isPending}
              onClick={() => onOpenChange(false)}
              type="button"
              variant="outline"
            >
              Cancel
            </Button>
            <PendingButton pendingLabel="Archiving" variant="destructive">
              Archive
            </PendingButton>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function AssessmentDeleteDialog({
  tenantId,
  tenantSlug,
  assessment,
  open,
  onOpenChange,
  onMutated,
}: {
  tenantId: string;
  tenantSlug: string;
  assessment: AssessmentRow;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onMutated: () => void;
}) {
  const [state, formAction, isPending] = useActionState(
    deleteAssessment,
    initialExaminationActionState,
  );
  const previousSuccessIdRef = useRef("");

  useEffect(() => {
    if (
      state.ok &&
      state.data.id &&
      state.data.id !== previousSuccessIdRef.current
    ) {
      previousSuccessIdRef.current = state.data.id;
      toast.success(state.message ?? "Assessment deleted.");
      onOpenChange(false);
      onMutated();
    }
    if (!state.ok && !state.error.fieldErrors) {
      toast.error(state.error.message);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onOpenChange, state]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent showCloseButton={!isPending}>
        <form action={formAction}>
          <input name="tenantId" type="hidden" value={tenantId} />
          <input name="tenantSlug" type="hidden" value={tenantSlug} />
          <input name="id" type="hidden" value={assessment.id} />
          <input
            name="expectedUpdatedAt"
            type="hidden"
            value={assessment.updatedAt}
          />
          <DialogHeader>
            <DialogTitle>Delete assessment</DialogTitle>
            <DialogDescription>
              This permanently deletes the assessment and its question list.
              This cannot be undone. Only draft assessments can be deleted.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-4">
            <p className="rounded-lg border bg-muted/50 p-4 text-sm font-medium">
              {assessment.title}
            </p>
            <label className="flex items-start gap-2 text-sm font-medium">
              <input
                className="mt-1 h-4 w-4"
                name="confirmation"
                required
                type="checkbox"
                value="confirm-assessment-delete"
              />
              I confirm this assessment should be permanently deleted.
            </label>
          </div>
          <DialogFooter>
            <Button
              disabled={isPending}
              onClick={() => onOpenChange(false)}
              type="button"
              variant="outline"
            >
              Cancel
            </Button>
            <PendingButton pendingLabel="Deleting" variant="destructive">
              Delete
            </PendingButton>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
