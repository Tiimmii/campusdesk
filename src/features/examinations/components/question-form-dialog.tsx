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
import { createBrowserSupabaseClient } from "@/lib/supabase/client";
import { initialExaminationActionState } from "@/features/examinations/action-states";
import {
  archiveQuestion,
  createQuestion,
  deleteQuestion,
  updateQuestion,
} from "@/features/examinations/examination-actions";
import {
  MAX_UPLOAD_MB,
  getExaminationMediaSignedUrls,
  uploadExaminationMedia,
} from "@/features/examinations/examination-media-upload";
import type {
  QuestionOption,
  QuestionRow,
} from "@/features/examinations/question-list-query";
import {
  QUESTION_DIFFICULTIES,
  type QuestionDifficulty,
  type QuestionType,
} from "@/features/examinations/examination-schemas";

const DIFFICULTY_LABELS: Record<QuestionDifficulty, string> = {
  easy: "Easy",
  medium: "Medium",
  hard: "Hard",
};

const fileInputClass =
  "block text-sm text-muted-foreground file:mr-3 file:rounded file:border file:border-input file:bg-background file:px-3 file:py-1 file:text-sm file:font-medium";

const inputClass =
  "h-10 rounded-md border border-input bg-background px-3 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring";

function newOption(): QuestionOption {
  return { id: crypto.randomUUID(), text: "" };
}

export function QuestionFormDialog({
  tenantId,
  tenantSlug,
  questionBankId,
  existing,
  open,
  onOpenChange,
  onMutated,
}: {
  tenantId: string;
  tenantSlug: string;
  questionBankId: string;
  existing?: QuestionRow;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onMutated: () => void;
}) {
  const [state, formAction, isPending] = useActionState(
    existing ? updateQuestion : createQuestion,
    initialExaminationActionState,
  );
  const error = state.ok === false ? state.error : null;
  const previousSuccessIdRef = useRef("");

  const [type, setType] = useState<QuestionType>(
    existing?.type ?? "single_choice",
  );
  const [options, setOptions] = useState<QuestionOption[]>(
    (existing?.type === "single_choice" ||
      existing?.type === "multiple_choice") &&
      existing.options
      ? existing.options
      : [newOption(), newOption()],
  );
  const [correctOptionId, setCorrectOptionId] = useState(
    existing?.type === "single_choice" &&
      typeof existing.correctAnswer === "string"
      ? existing.correctAnswer
      : "",
  );
  const [correctOptionIds, setCorrectOptionIds] = useState<Set<string>>(
    existing?.type === "multiple_choice" &&
      Array.isArray(existing.correctAnswer)
      ? new Set(existing.correctAnswer)
      : new Set(),
  );
  const [trueFalseAnswer, setTrueFalseAnswer] = useState(
    existing?.type === "true_false" &&
      typeof existing.correctAnswer === "boolean"
      ? existing.correctAnswer
      : true,
  );
  const [difficulty, setDifficulty] = useState<QuestionDifficulty>(
    existing?.difficulty ?? "medium",
  );
  const [mediaPath, setMediaPath] = useState(existing?.mediaPath ?? "");
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  // Local object URL for the just-picked file, shown immediately - not a
  // network round trip, since the bucket is private and can't be linked to
  // directly. Mirrors branding-form.tsx's established logoPreviewUrl
  // pattern exactly (create on pick, revoke on replace/error/unmount).
  const [mediaPreviewUrl, setMediaPreviewUrl] = useState<string | null>(null);
  const [optionUploadState, setOptionUploadState] = useState<
    Record<
      string,
      { uploading: boolean; error: string | null; previewUrl?: string }
    >
  >({});

  useEffect(() => {
    if (
      state.ok &&
      state.data.id &&
      state.data.id !== previousSuccessIdRef.current
    ) {
      previousSuccessIdRef.current = state.data.id;
      toast.success(state.message ?? "Question saved.");
      onOpenChange(false);
      onMutated();
    }
    if (!state.ok && !state.error.fieldErrors) {
      toast.error(state.error.message);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onOpenChange, state]);

  // This dialog is a single persistent component instance reused across
  // every "Add question" click (QuestionEditorSheet never unmounts it), so
  // without this, opening it a second time showed whatever options/answer
  // state was left over from the previous question instead of a blank
  // form. Reset to fresh defaults every time it opens for a NEW question
  // (existing is only ever set for the edit dialog, a separate instance).
  useEffect(() => {
    if (!open || existing) return;
    setType("single_choice");
    setOptions([newOption(), newOption()]);
    setCorrectOptionId("");
    setCorrectOptionIds(new Set());
    setTrueFalseAnswer(true);
    setDifficulty("medium");
    setMediaPath("");
    setUploadError(null);
    setMediaPreviewUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return null;
    });
    setOptionUploadState((prev) => {
      for (const state of Object.values(prev)) {
        if (state.previewUrl) URL.revokeObjectURL(state.previewUrl);
      }
      return {};
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Edit dialog only (a fresh component instance per editTarget, unlike the
  // persistent create dialog above) - the bucket is private, so an
  // already-saved media path needs a signed URL before it can be
  // previewed, unlike a just-picked file (URL.createObjectURL, no network
  // round trip). Batches the question's own path with every option's into
  // one request.
  useEffect(() => {
    if (!existing) return;
    const optionPaths =
      (existing.type === "single_choice" ||
        existing.type === "multiple_choice") &&
      existing.options
        ? existing.options
            .filter((option) => option.mediaPath)
            .map((option) => option.mediaPath!)
        : [];
    const paths = existing.mediaPath
      ? [existing.mediaPath, ...optionPaths]
      : optionPaths;
    if (paths.length === 0) return;

    let cancelled = false;
    const supabase = createBrowserSupabaseClient();
    getExaminationMediaSignedUrls(supabase, paths).then((urls) => {
      if (cancelled) return;
      if (existing.mediaPath && urls[existing.mediaPath]) {
        setMediaPreviewUrl(urls[existing.mediaPath]);
      }
      if (optionPaths.length > 0) {
        setOptionUploadState((prev) => {
          const next = { ...prev };
          for (const option of existing.options ?? []) {
            if (option.mediaPath && urls[option.mediaPath]) {
              next[option.id] = {
                uploading: false,
                error: null,
                previewUrl: urls[option.mediaPath],
              };
            }
          }
          return next;
        });
      }
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleFileChange(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    setUploadError(null);
    setMediaPreviewUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return URL.createObjectURL(file);
    });
    setUploading(true);
    const supabase = createBrowserSupabaseClient();
    const result = await uploadExaminationMedia(
      supabase,
      tenantId,
      questionBankId,
      "question",
      file,
    );
    setUploading(false);
    if (!result.ok) {
      setUploadError(result.error);
      toast.error(result.error);
      setMediaPreviewUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return null;
      });
      return;
    }
    setMediaPath(result.path);
  }

  async function handleOptionFileChange(
    optionId: string,
    event: React.ChangeEvent<HTMLInputElement>,
  ) {
    const file = event.target.files?.[0];
    if (!file) return;
    const previousPreviewUrl = optionUploadState[optionId]?.previewUrl;
    if (previousPreviewUrl) URL.revokeObjectURL(previousPreviewUrl);
    const previewUrl = URL.createObjectURL(file);
    setOptionUploadState((prev) => ({
      ...prev,
      [optionId]: { uploading: true, error: null, previewUrl },
    }));
    const supabase = createBrowserSupabaseClient();
    const result = await uploadExaminationMedia(
      supabase,
      tenantId,
      questionBankId,
      "option",
      file,
    );
    if (!result.ok) {
      toast.error(result.error);
      URL.revokeObjectURL(previewUrl);
      setOptionUploadState((prev) => ({
        ...prev,
        [optionId]: { uploading: false, error: result.error },
      }));
      return;
    }
    setOptionUploadState((prev) => ({
      ...prev,
      [optionId]: { uploading: false, error: null, previewUrl },
    }));
    setOptions((prev) =>
      prev.map((option) =>
        option.id === optionId ? { ...option, mediaPath: result.path } : option,
      ),
    );
  }

  const anyOptionUploading = Object.values(optionUploadState).some(
    (state) => state.uploading,
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent showCloseButton={!isPending}>
        <form action={formAction}>
          <input name="tenantId" type="hidden" value={tenantId} />
          <input name="tenantSlug" type="hidden" value={tenantSlug} />
          <input name="questionBankId" type="hidden" value={questionBankId} />
          {existing ? (
            <>
              <input name="id" type="hidden" value={existing.id} />
              <input
                name="expectedUpdatedAt"
                type="hidden"
                value={existing.updatedAt}
              />
            </>
          ) : null}
          <input name="type" type="hidden" value={type} />
          <input name="difficulty" type="hidden" value={difficulty} />
          <input name="mediaPath" type="hidden" value={mediaPath} />
          {type === "single_choice" || type === "multiple_choice" ? (
            <input
              name="optionsJson"
              type="hidden"
              value={JSON.stringify(options)}
            />
          ) : null}
          {type === "single_choice" ? (
            <input name="correctAnswer" type="hidden" value={correctOptionId} />
          ) : null}
          {type === "multiple_choice" ? (
            <input
              name="correctAnswerJson"
              type="hidden"
              value={JSON.stringify(Array.from(correctOptionIds))}
            />
          ) : null}
          {type === "true_false" ? (
            <input
              name="correctAnswer"
              type="hidden"
              value={String(trueFalseAnswer)}
            />
          ) : null}

          <DialogHeader>
            <DialogTitle>
              {existing ? "Edit question" : "Add question"}
            </DialogTitle>
            <DialogDescription>
              Answer keys are only visible to actors with question bank access.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-4">
            <label className="grid gap-1 text-sm font-medium">
              Type
              <select
                className={inputClass}
                onChange={(event) =>
                  setType(event.target.value as QuestionType)
                }
                value={type}
              >
                <option value="single_choice">Single choice</option>
                <option value="multiple_choice">Multiple choice</option>
                <option value="true_false">True / False</option>
                <option value="short_answer">Short answer</option>
              </select>
            </label>

            <label className="grid gap-1 text-sm font-medium">
              Difficulty
              <select
                className={inputClass}
                onChange={(event) =>
                  setDifficulty(event.target.value as QuestionDifficulty)
                }
                value={difficulty}
              >
                {QUESTION_DIFFICULTIES.map((level) => (
                  <option key={level} value={level}>
                    {DIFFICULTY_LABELS[level]}
                  </option>
                ))}
              </select>
            </label>

            <label className="grid gap-1 text-sm font-medium">
              Prompt
              <textarea
                className="min-h-20 rounded-md border border-input bg-background px-3 py-2 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring"
                defaultValue={existing?.prompt}
                name="prompt"
                required
              />
              {error?.fieldErrors?.prompt?.[0] ? (
                <span className="text-xs text-destructive">
                  {error.fieldErrors.prompt[0]}
                </span>
              ) : null}
            </label>

            <div className="space-y-1.5">
              <p className="text-sm font-medium">Media (optional)</p>
              {mediaPreviewUrl ? (
                <div className="space-y-1.5">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    alt="Question media preview"
                    className="max-h-64 w-full max-w-md rounded-md border bg-muted/30 object-contain p-2"
                    src={mediaPreviewUrl}
                  />
                  <p className="text-xs text-muted-foreground">
                    {uploading ? "Uploading…" : "Image attached."}
                  </p>
                </div>
              ) : mediaPath ? (
                <p className="text-xs text-muted-foreground">Image attached.</p>
              ) : null}
              <input
                accept="image/png,image/jpeg"
                className={fileInputClass}
                disabled={uploading}
                onChange={handleFileChange}
                type="file"
              />
              <p className="text-xs text-muted-foreground">
                PNG or JPG, up to {MAX_UPLOAD_MB} MB.
              </p>
              {uploadError ? (
                <p className="text-xs text-destructive">{uploadError}</p>
              ) : null}
              {error?.fieldErrors?.mediaPath?.[0] ? (
                <p className="text-xs text-destructive">
                  {error.fieldErrors.mediaPath[0]}
                </p>
              ) : null}
            </div>

            {type === "single_choice" || type === "multiple_choice" ? (
              <div className="space-y-2">
                <p className="text-sm font-medium">Options (2-6)</p>
                {error?.fieldErrors?.options?.[0] ? (
                  <p className="text-xs text-destructive">
                    {error.fieldErrors.options[0]}
                  </p>
                ) : null}
                {options.map((option, index) => {
                  const uploadState = optionUploadState[option.id];
                  return (
                    <div
                      className="space-y-1.5 rounded-md border p-2"
                      key={option.id}
                    >
                      <div className="flex items-center gap-2">
                        {type === "single_choice" ? (
                          <input
                            checked={correctOptionId === option.id}
                            name="correctOptionRadio"
                            onChange={() => setCorrectOptionId(option.id)}
                            type="radio"
                          />
                        ) : (
                          <input
                            checked={correctOptionIds.has(option.id)}
                            onChange={() =>
                              setCorrectOptionIds((prev) => {
                                const next = new Set(prev);
                                if (next.has(option.id)) {
                                  next.delete(option.id);
                                } else {
                                  next.add(option.id);
                                }
                                return next;
                              })
                            }
                            type="checkbox"
                          />
                        )}
                        <input
                          className={`${inputClass} flex-1`}
                          onChange={(event) => {
                            const nextText = event.target.value;
                            setOptions((prev) =>
                              prev.map((o, i) =>
                                i === index ? { ...o, text: nextText } : o,
                              ),
                            );
                          }}
                          placeholder={`Option ${index + 1}`}
                          value={option.text}
                        />
                        {options.length > 2 ? (
                          <Button
                            onClick={() => {
                              setOptions((prev) =>
                                prev.filter((o) => o.id !== option.id),
                              );
                              if (correctOptionId === option.id) {
                                setCorrectOptionId("");
                              }
                              setCorrectOptionIds((prev) => {
                                if (!prev.has(option.id)) return prev;
                                const next = new Set(prev);
                                next.delete(option.id);
                                return next;
                              });
                              const previewUrl =
                                optionUploadState[option.id]?.previewUrl;
                              if (previewUrl) URL.revokeObjectURL(previewUrl);
                              setOptionUploadState((prev) => {
                                if (!(option.id in prev)) return prev;
                                const next = { ...prev };
                                delete next[option.id];
                                return next;
                              });
                            }}
                            size="sm"
                            type="button"
                            variant="ghost"
                          >
                            Remove
                          </Button>
                        ) : null}
                      </div>
                      <div className="space-y-1.5 pl-6">
                        {uploadState?.previewUrl ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            alt="Option media preview"
                            className="max-h-40 w-full max-w-xs rounded-md border bg-muted/30 object-contain p-1.5"
                            src={uploadState.previewUrl}
                          />
                        ) : null}
                        <div className="flex flex-wrap items-center gap-2">
                          <input
                            accept="image/png,image/jpeg"
                            className={`${fileInputClass} text-xs file:py-0.5`}
                            disabled={uploadState?.uploading}
                            onChange={(event) =>
                              handleOptionFileChange(option.id, event)
                            }
                            title={`PNG or JPG, up to ${MAX_UPLOAD_MB} MB.`}
                            type="file"
                          />
                          {uploadState?.uploading ? (
                            <span className="text-xs text-muted-foreground">
                              Uploading…
                            </span>
                          ) : option.mediaPath ? (
                            <>
                              <span className="text-xs text-muted-foreground">
                                Image attached.
                              </span>
                              <button
                                className="text-xs text-destructive underline-offset-4 hover:underline"
                                onClick={() => {
                                  const previewUrl =
                                    optionUploadState[option.id]?.previewUrl;
                                  if (previewUrl)
                                    URL.revokeObjectURL(previewUrl);
                                  setOptionUploadState((prev) => {
                                    const next = { ...prev };
                                    delete next[option.id];
                                    return next;
                                  });
                                  setOptions((prev) =>
                                    prev.map((o) =>
                                      o.id === option.id
                                        ? { ...o, mediaPath: undefined }
                                        : o,
                                    ),
                                  );
                                }}
                                type="button"
                              >
                                Remove image
                              </button>
                            </>
                          ) : null}
                          {uploadState?.error ? (
                            <span className="text-xs text-destructive">
                              {uploadState.error}
                            </span>
                          ) : null}
                        </div>
                      </div>
                    </div>
                  );
                })}
                {options.length < 6 ? (
                  <Button
                    onClick={() => setOptions((prev) => [...prev, newOption()])}
                    size="sm"
                    type="button"
                    variant="outline"
                  >
                    Add option
                  </Button>
                ) : (
                  <p className="text-xs text-muted-foreground">
                    A question can have at most 6 options.
                  </p>
                )}
                <p className="text-xs text-muted-foreground">
                  {type === "single_choice"
                    ? "Select the radio button next to the correct option."
                    : "Check every option that is correct. All must be selected to earn credit."}
                </p>
                {error?.fieldErrors?.correctAnswer?.[0] ? (
                  <p className="text-xs text-destructive">
                    {error.fieldErrors.correctAnswer[0]}
                  </p>
                ) : null}
              </div>
            ) : null}

            {type === "true_false" ? (
              <div className="space-y-1.5">
                <p className="text-sm font-medium">Correct answer</p>
                <div className="flex items-center gap-2">
                  <Button
                    onClick={() => setTrueFalseAnswer(true)}
                    size="sm"
                    type="button"
                    variant={trueFalseAnswer ? "default" : "outline"}
                  >
                    True
                  </Button>
                  <Button
                    onClick={() => setTrueFalseAnswer(false)}
                    size="sm"
                    type="button"
                    variant={!trueFalseAnswer ? "default" : "outline"}
                  >
                    False
                  </Button>
                </div>
              </div>
            ) : null}

            {type === "short_answer" ? (
              <p className="text-xs text-muted-foreground">
                Short-answer questions are always graded manually.
              </p>
            ) : null}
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
            <PendingButton
              disabled={uploading || anyOptionUploading}
              pendingLabel="Saving"
            >
              {existing ? "Save changes" : "Add question"}
            </PendingButton>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function QuestionArchiveDialog({
  tenantId,
  tenantSlug,
  question,
  open,
  onOpenChange,
  onMutated,
}: {
  tenantId: string;
  tenantSlug: string;
  question: QuestionRow;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onMutated: () => void;
}) {
  const [state, formAction, isPending] = useActionState(
    archiveQuestion,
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
      toast.success(state.message ?? "Question archived.");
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
          <input name="id" type="hidden" value={question.id} />
          <input
            name="expectedUpdatedAt"
            type="hidden"
            value={question.updatedAt}
          />
          <DialogHeader>
            <DialogTitle>Archive question</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-4">
            <p className="rounded-lg border bg-muted/50 p-4 text-sm">
              {question.prompt}
            </p>
            <label className="flex items-start gap-2 text-sm font-medium">
              <input
                className="mt-1 h-4 w-4"
                name="confirmation"
                required
                type="checkbox"
                value="confirm-question-archive"
              />
              I confirm this question should be archived.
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

export function QuestionDeleteDialog({
  tenantId,
  tenantSlug,
  question,
  open,
  onOpenChange,
  onMutated,
}: {
  tenantId: string;
  tenantSlug: string;
  question: QuestionRow;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onMutated: () => void;
}) {
  const [state, formAction, isPending] = useActionState(
    deleteQuestion,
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
      toast.success(state.message ?? "Question deleted.");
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
          <input name="id" type="hidden" value={question.id} />
          <input
            name="expectedUpdatedAt"
            type="hidden"
            value={question.updatedAt}
          />
          <DialogHeader>
            <DialogTitle>Delete question</DialogTitle>
            <DialogDescription>
              This permanently deletes the question. This cannot be undone.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-4">
            <p className="rounded-lg border bg-muted/50 p-4 text-sm">
              {question.prompt}
            </p>
            <label className="flex items-start gap-2 text-sm font-medium">
              <input
                className="mt-1 h-4 w-4"
                name="confirmation"
                required
                type="checkbox"
                value="confirm-question-delete"
              />
              I confirm this question should be permanently deleted.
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
