"use client";

import { useActionState, useEffect, useRef } from "react";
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
  archiveQuestionBank,
  createQuestionBank,
  deleteQuestionBank,
  updateQuestionBank,
} from "@/features/examinations/examination-actions";
import type { ExaminationAcademicOptions } from "@/features/examinations/examination-queries";
import type { QuestionBankRow } from "@/features/examinations/question-bank-list-query";

const inputClass =
  "h-10 rounded-md border border-input bg-background px-3 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring";

function QuestionBankFields({
  academicOptions,
  defaults,
  errorFieldErrors,
}: {
  academicOptions: ExaminationAcademicOptions;
  defaults?: QuestionBankRow;
  errorFieldErrors?: Record<string, string[]>;
}) {
  return (
    <>
      <label className="grid gap-1 text-sm font-medium">
        Name
        <input
          className={inputClass}
          defaultValue={defaults?.name}
          name="name"
          placeholder="e.g. Mathematics — JSS1 Term 1"
          required
        />
        {errorFieldErrors?.name?.[0] ? (
          <span className="text-xs text-destructive">
            {errorFieldErrors.name[0]}
          </span>
        ) : null}
      </label>
      <label className="grid gap-1 text-sm font-medium">
        Description
        <textarea
          className="min-h-20 rounded-md border border-input bg-background px-3 py-2 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring"
          defaultValue={defaults?.description ?? ""}
          name="description"
        />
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
      <p className="text-xs text-muted-foreground">
        Academic level and department are optional — leave blank to make this
        bank usable across all of them within your scope.
      </p>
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
    </>
  );
}

export function QuestionBankCreateDialog({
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
    createQuestionBank,
    initialExaminationActionState,
  );
  const error = state.ok === false ? state.error : null;
  const previousSuccessIdRef = useRef("");

  useEffect(() => {
    if (
      state.ok &&
      state.data.id &&
      state.data.id !== previousSuccessIdRef.current
    ) {
      previousSuccessIdRef.current = state.data.id;
      toast.success(state.message ?? "Question bank created.");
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
            <DialogTitle>Add question bank</DialogTitle>
            <DialogDescription>
              Create a reusable question bank within your assigned academic
              scope.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-4">
            <QuestionBankFields
              academicOptions={academicOptions}
              errorFieldErrors={error?.fieldErrors}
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
              Add question bank
            </PendingButton>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function QuestionBankEditDialog({
  tenantId,
  tenantSlug,
  questionBank,
  academicOptions,
  open,
  onOpenChange,
  onMutated,
}: {
  tenantId: string;
  tenantSlug: string;
  questionBank: QuestionBankRow;
  academicOptions: ExaminationAcademicOptions;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onMutated: () => void;
}) {
  const [state, formAction, isPending] = useActionState(
    updateQuestionBank,
    initialExaminationActionState,
  );
  const error = state.ok === false ? state.error : null;
  const previousSuccessIdRef = useRef("");

  useEffect(() => {
    if (
      state.ok &&
      state.data.id &&
      state.data.id !== previousSuccessIdRef.current
    ) {
      previousSuccessIdRef.current = state.data.id;
      toast.success(state.message ?? "Question bank updated.");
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
          <input name="id" type="hidden" value={questionBank.id} />
          <input
            name="expectedUpdatedAt"
            type="hidden"
            value={questionBank.updatedAt}
          />
          <DialogHeader>
            <DialogTitle>Edit question bank</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-4">
            <QuestionBankFields
              academicOptions={academicOptions}
              defaults={questionBank}
              errorFieldErrors={error?.fieldErrors}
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

export function QuestionBankArchiveDialog({
  tenantId,
  tenantSlug,
  questionBank,
  open,
  onOpenChange,
  onMutated,
}: {
  tenantId: string;
  tenantSlug: string;
  questionBank: QuestionBankRow;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onMutated: () => void;
}) {
  const [state, formAction, isPending] = useActionState(
    archiveQuestionBank,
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
      toast.success(state.message ?? "Question bank archived.");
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
          <input name="id" type="hidden" value={questionBank.id} />
          <input
            name="expectedUpdatedAt"
            type="hidden"
            value={questionBank.updatedAt}
          />
          <DialogHeader>
            <DialogTitle>Archive question bank</DialogTitle>
            <DialogDescription>
              Archiving keeps this question bank and its questions in history
              but hides it from new assessment creation.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-4">
            <p className="rounded-lg border bg-muted/50 p-4 text-sm font-medium">
              {questionBank.name}
            </p>
            <label className="flex items-start gap-2 text-sm font-medium">
              <input
                className="mt-1 h-4 w-4"
                name="confirmation"
                required
                type="checkbox"
                value="confirm-question-bank-archive"
              />
              I confirm this question bank should be archived.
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

export function QuestionBankDeleteDialog({
  tenantId,
  tenantSlug,
  questionBank,
  open,
  onOpenChange,
  onMutated,
}: {
  tenantId: string;
  tenantSlug: string;
  questionBank: QuestionBankRow;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onMutated: () => void;
}) {
  const [state, formAction, isPending] = useActionState(
    deleteQuestionBank,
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
      toast.success(state.message ?? "Question bank deleted.");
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
          <input name="id" type="hidden" value={questionBank.id} />
          <input
            name="expectedUpdatedAt"
            type="hidden"
            value={questionBank.updatedAt}
          />
          <DialogHeader>
            <DialogTitle>Delete question bank</DialogTitle>
            <DialogDescription>
              This permanently deletes the question bank and every question in
              it. This cannot be undone.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-4">
            <p className="rounded-lg border bg-muted/50 p-4 text-sm font-medium">
              {questionBank.name}
            </p>
            <label className="flex items-start gap-2 text-sm font-medium">
              <input
                className="mt-1 h-4 w-4"
                name="confirmation"
                required
                type="checkbox"
                value="confirm-question-bank-delete"
              />
              I confirm this question bank should be permanently deleted.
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
