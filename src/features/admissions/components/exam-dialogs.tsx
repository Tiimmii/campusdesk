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
import { initialAdmissionsExamActionState } from "@/features/admissions/action-states";
import {
  archiveAdmissionsExam,
  createAdmissionsExam,
  updateAdmissionsExam,
} from "@/features/admissions/exam-actions";
import {
  ADMISSIONS_EXAM_STATUSES,
  type AdmissionsExamFormStatus,
} from "@/features/admissions/exam-schemas";
import {
  ADMISSIONS_EXAM_STATUS_LABELS,
  type AdmissionsExamRow,
} from "@/features/admissions/exam-list-query";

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

function AdmissionsExamFields({
  defaults,
  errorFieldErrors,
  status,
  setStatus,
  scheduledOpensAt,
  setScheduledOpensAt,
  scheduledClosesAt,
  setScheduledClosesAt,
}: {
  defaults?: AdmissionsExamRow;
  errorFieldErrors?: Record<string, string[]>;
  status: AdmissionsExamFormStatus;
  setStatus: (status: AdmissionsExamFormStatus) => void;
  scheduledOpensAt: string;
  setScheduledOpensAt: (value: string) => void;
  scheduledClosesAt: string;
  setScheduledClosesAt: (value: string) => void;
}) {
  return (
    <>
      {/* Only submit the schedule window while status is actually
          "scheduled" - mirrors assessment-dialogs.tsx's own fix for the
          same "hidden fields silently resubmit a schedule the user can no
          longer see" trap. */}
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
          placeholder="e.g. Junior Secondary Entrance Exam"
          required
        />
        {errorFieldErrors?.title?.[0] ? (
          <span className="text-xs text-destructive">
            {errorFieldErrors.title[0]}
          </span>
        ) : null}
      </label>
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
            setStatus(event.target.value as AdmissionsExamFormStatus)
          }
          value={status}
        >
          {ADMISSIONS_EXAM_STATUSES.map((value) => (
            <option key={value} value={value}>
              {ADMISSIONS_EXAM_STATUS_LABELS[value]}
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
      <fieldset className="grid gap-3 rounded-md border p-3">
        <legend className="px-1 text-sm font-medium">Delivery settings</legend>
        <label className="flex items-center gap-2 text-sm">
          <input
            className="h-4 w-4 rounded border-input"
            defaultChecked={defaults?.randomizeQuestions ?? false}
            name="randomizeQuestions"
            type="checkbox"
          />
          Randomize question order for each participant
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input
            className="h-4 w-4 rounded border-input"
            defaultChecked={defaults?.randomizeOptions ?? false}
            name="randomizeOptions"
            type="checkbox"
          />
          Randomize answer option order for each participant
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input
            className="h-4 w-4 rounded border-input"
            defaultChecked={defaults?.enableProctoring ?? false}
            name="enableProctoring"
            type="checkbox"
          />
          Enable proctoring
          <span className="text-xs text-muted-foreground">
            (monitoring not yet implemented)
          </span>
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input
            className="h-4 w-4 rounded border-input"
            defaultChecked={defaults?.revealResultsImmediately ?? false}
            name="revealResultsImmediately"
            type="checkbox"
          />
          Show results immediately after submission
          <span className="text-xs text-muted-foreground">
            (auto-graded score, with a pending note for any ungraded
            short-answer questions)
          </span>
        </label>
        <label className="grid gap-1 text-sm font-medium">
          Questions per participant (optional)
          <input
            className={inputClass}
            defaultValue={defaults?.questionPickCount ?? ""}
            min={1}
            name="questionPickCount"
            placeholder="e.g. 30"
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

export function AdmissionsExamCreateDialog({
  tenantId,
  tenantSlug,
  open,
  onOpenChange,
  onMutated,
}: {
  tenantId: string;
  tenantSlug: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onMutated: () => void;
}) {
  const [state, formAction, isPending] = useActionState(
    createAdmissionsExam,
    initialAdmissionsExamActionState,
  );
  const error = state.ok === false ? state.error : null;
  const previousSuccessIdRef = useRef("");
  const [status, setStatus] = useState<AdmissionsExamFormStatus>("draft");
  const [scheduledOpensAt, setScheduledOpensAt] = useState("");
  const [scheduledClosesAt, setScheduledClosesAt] = useState("");

  useEffect(() => {
    if (
      state.ok &&
      state.data.id &&
      state.data.id !== previousSuccessIdRef.current
    ) {
      previousSuccessIdRef.current = state.data.id;
      toast.success(state.message ?? "Exam created.");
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
            <DialogTitle>Add entrance exam</DialogTitle>
            <DialogDescription>
              Create a real online entrance exam for prospects.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-4">
            <AdmissionsExamFields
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
            <PendingButton pendingLabel="Creating">Add exam</PendingButton>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function AdmissionsExamEditDialog({
  tenantId,
  tenantSlug,
  exam,
  open,
  onOpenChange,
  onMutated,
}: {
  tenantId: string;
  tenantSlug: string;
  exam: AdmissionsExamRow;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onMutated: () => void;
}) {
  const [state, formAction, isPending] = useActionState(
    updateAdmissionsExam,
    initialAdmissionsExamActionState,
  );
  const error = state.ok === false ? state.error : null;
  const previousSuccessIdRef = useRef("");
  const [status, setStatus] = useState<AdmissionsExamFormStatus>(
    exam.status === "scheduled" ? "scheduled" : "draft",
  );
  const [scheduledOpensAt, setScheduledOpensAt] = useState(
    toLocalInputValue(exam.scheduledOpensAt),
  );
  const [scheduledClosesAt, setScheduledClosesAt] = useState(
    toLocalInputValue(exam.scheduledClosesAt),
  );

  useEffect(() => {
    if (
      state.ok &&
      state.data.id &&
      state.data.id !== previousSuccessIdRef.current
    ) {
      previousSuccessIdRef.current = state.data.id;
      toast.success(state.message ?? "Exam updated.");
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
          <input name="id" type="hidden" value={exam.id} />
          <input
            name="expectedUpdatedAt"
            type="hidden"
            value={exam.updatedAt}
          />
          <DialogHeader>
            <DialogTitle>Edit entrance exam</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-4">
            <AdmissionsExamFields
              defaults={exam}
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

export function AdmissionsExamArchiveDialog({
  tenantId,
  tenantSlug,
  exam,
  open,
  onOpenChange,
  onMutated,
}: {
  tenantId: string;
  tenantSlug: string;
  exam: AdmissionsExamRow;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onMutated: () => void;
}) {
  const [state, formAction, isPending] = useActionState(
    archiveAdmissionsExam,
    initialAdmissionsExamActionState,
  );
  const previousSuccessIdRef = useRef("");

  useEffect(() => {
    if (
      state.ok &&
      state.data.id &&
      state.data.id !== previousSuccessIdRef.current
    ) {
      previousSuccessIdRef.current = state.data.id;
      toast.success(state.message ?? "Exam archived.");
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
          <input name="id" type="hidden" value={exam.id} />
          <input
            name="expectedUpdatedAt"
            type="hidden"
            value={exam.updatedAt}
          />
          <DialogHeader>
            <DialogTitle>Archive exam</DialogTitle>
            <DialogDescription>
              Archiving keeps this exam in history but hides it from active use.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-4">
            <p className="rounded-lg border bg-muted/50 p-4 text-sm font-medium">
              {exam.title}
            </p>
            <label className="flex items-start gap-2 text-sm font-medium">
              <input
                className="mt-1 h-4 w-4"
                name="confirmation"
                required
                type="checkbox"
                value="confirm-admissions-exam-archive"
              />
              I confirm this exam should be archived.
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
