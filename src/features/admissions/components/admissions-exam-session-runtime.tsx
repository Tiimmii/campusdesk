"use client";

import {
  useActionState,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CheckCircle2, Clock } from "lucide-react";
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
import { Spinner } from "@/components/ui/spinner";
import { ThemeToggle } from "@/components/theme-toggle";
import {
  GOOGLE_FONTS_HREF,
  resolveFontStack,
} from "@/features/branding/font-stacks";
import {
  getAdmissionsExamSessionState,
  recordAdmissionsExamSessionExit,
  saveAdmissionsExamAnswer,
  sendAdmissionsExamSessionHeartbeat,
  submitAdmissionsExamSession,
  type AdmissionsExamResultPreview,
  type AdmissionsExamSessionActionState,
  type AdmissionsExamSessionQuestion,
  type AdmissionsExamSessionState,
} from "@/features/admissions/exam-session-actions";
import type { PublicAdmissionsExamBranding } from "@/features/admissions/public-admissions-exam-entry-queries";

// Forked from examinations/components/assessment-session-runtime.tsx, not
// reused - that component hardcodes direct imports of its Server Actions
// (getAssessmentSessionState, saveAssessmentAnswer, etc. from
// assessment-session-actions.ts) rather than taking them as props, so it
// cannot render against the admissions delivery RPCs without a fork. Kept
// as close to line-for-line as possible (timer, autosave debounce, question
// navigation, submit/exit dialogs are all unchanged) - this is UI that
// already works, not a redesign. The submitted screen now mirrors the
// student version's resultPreview block (000096) and auto-redirects to the
// shared /exam/:tenantSlug landing page's "Prospect" tab after a short
// countdown - user request: "All assessments submission should land on a
// confirmation page before redirecting to the tenant exam landing page."
// "Exit without submitting" instead returns to this exam's own
// entry/runtime route, which doubles as the resume point since a live
// session cookie re-renders the runtime there.

const initialActionState: AdmissionsExamSessionActionState = {
  ok: false,
  error: { code: "IDLE", message: "" },
};

const RESYNC_INTERVAL_MS = 30_000;
const HEARTBEAT_INTERVAL_MS = 60_000;
const AUTOSAVE_DEBOUNCE_MS = 800;
const SUBMITTED_REDIRECT_SECONDS = 10;

// multiple_choice submits its selected option ids as a JSON array (parsed
// back out in saveAdmissionsExamAnswer) - String() on an array would
// produce a useless comma-joined string instead.
function serializeAnswerFieldValue(value: string | boolean | string[] | null) {
  if (value === null) return "";
  if (Array.isArray(value)) return JSON.stringify(value);
  return String(value);
}

function formatRemaining(ms: number) {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${seconds.toString().padStart(2, "0")}`;
}

function QuestionNavigator({
  questions,
  currentIndex,
  onNavigate,
  primaryColor,
}: {
  questions: AdmissionsExamSessionQuestion[];
  currentIndex: number;
  onNavigate: (index: number) => void;
  primaryColor?: string;
}) {
  return (
    <nav aria-label="Question navigator" className="flex flex-wrap gap-2">
      {questions.map((question, index) => {
        const answered = Array.isArray(question.answer)
          ? question.answer.length > 0
          : question.answer !== null && question.answer !== undefined;
        const isCurrent = index === currentIndex;
        return (
          <button
            aria-current={isCurrent ? "step" : undefined}
            aria-label={`Question ${index + 1}${answered ? ", answered" : ", not answered"}${isCurrent ? ", current" : ""}`}
            className={`h-9 w-9 rounded-md border text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
              isCurrent
                ? primaryColor
                  ? "text-white"
                  : "border-primary bg-primary text-primary-foreground"
                : answered
                  ? "border-emerald-500/50 bg-emerald-500/10"
                  : "border-input bg-background"
            }`}
            key={question.assessmentQuestionId}
            onClick={() => onNavigate(index)}
            style={
              isCurrent && primaryColor
                ? { backgroundColor: primaryColor, borderColor: primaryColor }
                : undefined
            }
            type="button"
          >
            {index + 1}
          </button>
        );
      })}
    </nav>
  );
}

// Shared by every return branch below (submitted/expired/no-questions/main
// runtime) - Google Fonts link + fontStack, matching the entry page's
// established pattern.
// showFloatingToggle defaults to true (submitted/expired/no-questions have
// no header of their own to place a toggle in) - the main in-progress
// runtime passes false and puts its own ThemeToggle inline in its header
// instead, since a fixed top-right toggle would otherwise overlap that
// header's own timer/exit-button area.
function SessionShell({
  branding,
  className,
  showFloatingToggle = true,
  children,
}: {
  branding: PublicAdmissionsExamBranding;
  className: string;
  showFloatingToggle?: boolean;
  children: React.ReactNode;
}) {
  const fontStack = resolveFontStack(branding.fontFamily);
  return (
    <>
      {fontStack ? <link href={GOOGLE_FONTS_HREF} rel="stylesheet" /> : null}
      {showFloatingToggle ? (
        <div className="fixed right-4 top-4 z-10">
          <ThemeToggle />
        </div>
      ) : null}
      <main
        className={className}
        style={fontStack ? { fontFamily: fontStack } : undefined}
      >
        {children}
      </main>
    </>
  );
}

function QuestionAnswerInput({
  question,
  value,
  onChange,
}: {
  question: AdmissionsExamSessionQuestion;
  value: string | boolean | string[] | null;
  onChange: (value: string | boolean | string[] | null) => void;
}) {
  if (question.type === "single_choice") {
    return (
      <fieldset className="space-y-2">
        <legend className="sr-only">Choose one option</legend>
        {(question.options ?? []).map((option) => (
          <label
            className="flex items-center gap-2 rounded-md border p-3 text-sm has-[:checked]:border-primary"
            key={option.id}
          >
            <input
              checked={value === option.id}
              name={`question-${question.assessmentQuestionId}`}
              onChange={() => onChange(option.id)}
              type="radio"
            />
            {option.text}
          </label>
        ))}
      </fieldset>
    );
  }

  if (question.type === "multiple_choice") {
    const selected = Array.isArray(value) ? value : [];
    return (
      <fieldset className="space-y-2">
        <legend className="sr-only">Choose every option that applies</legend>
        {(question.options ?? []).map((option) => (
          <label
            className="flex items-center gap-2 rounded-md border p-3 text-sm has-[:checked]:border-primary"
            key={option.id}
          >
            <input
              checked={selected.includes(option.id)}
              onChange={() => {
                const next = selected.includes(option.id)
                  ? selected.filter((id) => id !== option.id)
                  : [...selected, option.id];
                onChange(next);
              }}
              type="checkbox"
            />
            {option.text}
          </label>
        ))}
      </fieldset>
    );
  }

  if (question.type === "true_false") {
    return (
      <fieldset className="flex items-center gap-4">
        <legend className="sr-only">True or False</legend>
        <label className="flex items-center gap-1.5 text-sm">
          <input
            checked={value === true}
            name={`question-${question.assessmentQuestionId}`}
            onChange={() => onChange(true)}
            type="radio"
          />
          True
        </label>
        <label className="flex items-center gap-1.5 text-sm">
          <input
            checked={value === false}
            name={`question-${question.assessmentQuestionId}`}
            onChange={() => onChange(false)}
            type="radio"
          />
          False
        </label>
      </fieldset>
    );
  }

  return (
    <label className="grid gap-1 text-sm font-medium">
      <span className="sr-only">Your answer</span>
      <textarea
        className="min-h-32 rounded-md border border-input bg-background px-3 py-2 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring"
        onChange={(event) => onChange(event.target.value)}
        value={typeof value === "string" ? value : ""}
      />
    </label>
  );
}

export function AdmissionsExamSessionRuntime({
  tenantId,
  tenantSlug,
  admissionsExamId,
  initialState,
  branding,
}: {
  tenantId: string;
  tenantSlug: string;
  admissionsExamId: string;
  initialState: AdmissionsExamSessionState;
  branding: PublicAdmissionsExamBranding;
}) {
  const router = useRouter();
  const primaryColor = branding.primaryColor ?? undefined;
  const [sessionState, setSessionState] = useState(initialState);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [answers, setAnswers] = useState<
    Record<string, string | boolean | string[] | null>
  >(() =>
    Object.fromEntries(
      initialState.questions.map((q) => [q.assessmentQuestionId, q.answer]),
    ),
  );
  const [saveStatus, setSaveStatus] = useState<
    "idle" | "saving" | "saved" | "error"
  >("idle");
  const [remainingMs, setRemainingMs] = useState(() =>
    initialState.expectedEndsAt
      ? new Date(initialState.expectedEndsAt).getTime() - Date.now()
      : 0,
  );
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [exitConfirmOpen, setExitConfirmOpen] = useState(false);
  const [resultPreview, setResultPreview] =
    useState<AdmissionsExamResultPreview | null>(null);
  const [redirectSeconds, setRedirectSeconds] = useState(
    SUBMITTED_REDIRECT_SECONDS,
  );
  const autosaveTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hasAutoSubmittedRef = useRef(false);
  const resyncFailureNotifiedRef = useRef(false);
  const pendingSaveRef = useRef<{
    assessmentQuestionId: string;
    questionType: AdmissionsExamSessionQuestion["type"];
    value: string | boolean | string[] | null;
  } | null>(null);

  const [submitState, submitFormAction, isSubmitting] = useActionState(
    submitAdmissionsExamSession,
    initialActionState,
  );

  const currentQuestion = sessionState.questions[currentIndex];
  const isActive = sessionState.status === "in_progress";

  function flushPendingSave() {
    if (autosaveTimeoutRef.current) {
      clearTimeout(autosaveTimeoutRef.current);
      autosaveTimeoutRef.current = null;
    }
    const pending = pendingSaveRef.current;
    if (!pending) return;
    pendingSaveRef.current = null;

    const formData = new FormData();
    formData.set("tenantId", tenantId);
    formData.set("tenantSlug", tenantSlug);
    formData.set("admissionsExamId", admissionsExamId);
    formData.set("assessmentQuestionId", pending.assessmentQuestionId);
    formData.set("questionType", pending.questionType);
    formData.set("answer", serializeAnswerFieldValue(pending.value));
    void saveAdmissionsExamAnswer(initialActionState, formData);
  }

  // Server-truth resync - the countdown ticks locally for smooth UX, but
  // expected_ends_at is periodically re-fetched, never computed purely
  // client-side.
  const resync = useCallback(async () => {
    const result = await getAdmissionsExamSessionState(
      tenantId,
      admissionsExamId,
    );
    if (result.ok) {
      resyncFailureNotifiedRef.current = false;
      setSessionState(result.data);
      // Server truth wins on every resync - an answer saved from a second
      // tab/device during the same session must appear here too.
      setAnswers(
        Object.fromEntries(
          result.data.questions.map((q) => [q.assessmentQuestionId, q.answer]),
        ),
      );
      return;
    }

    // If the session became invalid mid-exam (stale cookie, etc.) the
    // prospect must not be left staring at a frozen, still-interactive
    // screen with zero indication anything was wrong. Notify once, not
    // every 30s.
    if (!resyncFailureNotifiedRef.current) {
      resyncFailureNotifiedRef.current = true;
      toast.error(
        "Your assessment session could not be refreshed. Please reload this page.",
      );
    }
  }, [tenantId, admissionsExamId]);

  // All three intervals below stop once the session leaves in_progress -
  // they must not keep firing indefinitely after submission, which would
  // also mean a successful submit never actually looks "submitted" until
  // the next resync tick happens to succeed.
  useEffect(() => {
    if (!isActive) return;
    const interval = setInterval(resync, RESYNC_INTERVAL_MS);
    return () => clearInterval(interval);
  }, [resync, isActive]);

  useEffect(() => {
    if (!isActive) return;
    const interval = setInterval(() => {
      sendAdmissionsExamSessionHeartbeat(
        initialActionState,
        (() => {
          const fd = new FormData();
          fd.set("tenantId", tenantId);
          fd.set("tenantSlug", tenantSlug);
          fd.set("admissionsExamId", admissionsExamId);
          return fd;
        })(),
      );
    }, HEARTBEAT_INTERVAL_MS);
    return () => clearInterval(interval);
  }, [tenantId, tenantSlug, admissionsExamId, isActive]);

  useEffect(() => {
    if (!isActive || !sessionState.expectedEndsAt) return;
    const endsAt = new Date(sessionState.expectedEndsAt).getTime();
    const tick = () => setRemainingMs(endsAt - Date.now());
    tick();
    const interval = setInterval(tick, 1000);
    return () => clearInterval(interval);
  }, [sessionState.expectedEndsAt, isActive]);

  // Flush any pending debounced autosave on unmount - covers client-side
  // route changes; a hard tab close still cannot be guaranteed to complete
  // a Server Action request.
  useEffect(() => {
    return () => {
      flushPendingSave();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const submitRef = useRef<HTMLFormElement>(null);

  // Auto-submit-on-timeout calls the identical submit action - not a
  // separate code path.
  useEffect(() => {
    if (isActive && remainingMs <= 0 && !hasAutoSubmittedRef.current) {
      hasAutoSubmittedRef.current = true;
      toast.info("Time is up - submitting your assessment.");
      submitRef.current?.requestSubmit();
    }
  }, [remainingMs, isActive]);

  useEffect(() => {
    if (submitState.ok) {
      toast.success(submitState.message ?? "Assessment submitted.");
      setSessionState((prev) => ({ ...prev, status: "submitted" }));
      setResultPreview(submitState.data.resultPreview ?? null);
    } else if (submitState.error.code !== "IDLE") {
      toast.error(submitState.error.message);
    }
  }, [submitState]);

  // Auto-redirect to the shared tenant landing page a short while after
  // landing on the submitted confirmation - fires whether "submitted" was
  // just reached via this submit action or the page loaded directly into
  // an already-submitted session (a reload/revisit, which is exactly the
  // case this whole confirmation screen exists to handle - see 000096).
  // The countdown is purely a courtesy; the manual link below still works
  // immediately for anyone who doesn't want to wait.
  useEffect(() => {
    if (sessionState.status !== "submitted") return;
    setRedirectSeconds(SUBMITTED_REDIRECT_SECONDS);
    const interval = setInterval(() => {
      setRedirectSeconds((prev) => Math.max(0, prev - 1));
    }, 1000);
    return () => clearInterval(interval);
  }, [sessionState.status]);

  useEffect(() => {
    if (sessionState.status !== "submitted" || redirectSeconds > 0) return;
    router.push(`/exam/${tenantSlug}`);
  }, [sessionState.status, redirectSeconds, router, tenantSlug]);

  function handleAnswerChange(value: string | boolean | string[] | null) {
    if (!currentQuestion) return;
    const assessmentQuestionId = currentQuestion.assessmentQuestionId;
    const questionType = currentQuestion.type;
    setAnswers((prev) => ({ ...prev, [assessmentQuestionId]: value }));
    setSaveStatus("saving");

    pendingSaveRef.current = { assessmentQuestionId, questionType, value };

    if (autosaveTimeoutRef.current) clearTimeout(autosaveTimeoutRef.current);
    autosaveTimeoutRef.current = setTimeout(async () => {
      const pending = pendingSaveRef.current;
      if (!pending) return;
      pendingSaveRef.current = null;

      const formData = new FormData();
      formData.set("tenantId", tenantId);
      formData.set("tenantSlug", tenantSlug);
      formData.set("admissionsExamId", admissionsExamId);
      formData.set("assessmentQuestionId", pending.assessmentQuestionId);
      formData.set("questionType", pending.questionType);
      formData.set("answer", serializeAnswerFieldValue(pending.value));

      const result = await saveAdmissionsExamAnswer(
        initialActionState,
        formData,
      );
      setSaveStatus(result.ok ? "saved" : "error");
    }, AUTOSAVE_DEBOUNCE_MS);
  }

  // A prospect can exit without submitting, same as a student - a
  // confirmed, explicit action (not a plain back button), since an
  // accidental click during a timed exam would be a real problem. The
  // session itself is untouched - it stays in_progress and is fully
  // resumable from this exam's own entry page (there is no separate
  // landing page here to resume from).
  //
  // Also records exited_at (awaited, before navigating away) so an officer
  // with admissions.exam.manage can see the prospect left deliberately,
  // rather than just an unchanging "last seen" timestamp.
  async function handleExitWithoutSubmitting() {
    flushPendingSave();
    const formData = new FormData();
    formData.set("tenantId", tenantId);
    formData.set("tenantSlug", tenantSlug);
    formData.set("admissionsExamId", admissionsExamId);
    await recordAdmissionsExamSessionExit(initialActionState, formData);
    setExitConfirmOpen(false);
    router.push(`/admissions-exam/${tenantSlug}/${admissionsExamId}`);
  }

  if (sessionState.status === "submitted") {
    return (
      <SessionShell
        branding={branding}
        className="mx-auto flex min-h-dvh w-full max-w-xl flex-col items-center justify-center gap-4 px-6 py-16 text-center"
      >
        {branding.logoUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            alt=""
            className="h-10 w-auto object-contain"
            src={branding.logoUrl}
          />
        ) : null}
        <CheckCircle2
          aria-hidden="true"
          className="size-10 text-emerald-600 dark:text-emerald-400"
        />
        <h1 className="text-2xl font-semibold">Assessment submitted</h1>
        {resultPreview ? (
          <div className="w-full space-y-1 rounded-lg border bg-card p-4 shadow-sm">
            <p className="text-lg font-semibold tabular-nums">
              {resultPreview.scoreSoFar} / {resultPreview.maxPossibleScore}
            </p>
            <p className="text-xs text-muted-foreground">
              {resultPreview.fullyGraded
                ? "This is your final score."
                : `${resultPreview.pendingQuestionCount} question${resultPreview.pendingQuestionCount === 1 ? "" : "s"} still awaiting grading - this score may change.`}
            </p>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">
            Your responses have been recorded. The school will be in touch once
            your results are ready.
          </p>
        )}
        <p className="text-xs text-muted-foreground">
          Redirecting to the assessment entry page in {redirectSeconds}s…
        </p>
        <Link
          className="text-sm text-muted-foreground underline-offset-4 hover:underline"
          href={`/exam/${tenantSlug}`}
        >
          Back to assessment entry now
        </Link>
      </SessionShell>
    );
  }

  if (sessionState.status === "expired") {
    return (
      <SessionShell
        branding={branding}
        className="mx-auto flex min-h-dvh w-full max-w-xl flex-col items-center justify-center gap-4 px-6 py-16 text-center"
      >
        {branding.logoUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            alt=""
            className="h-10 w-auto object-contain"
            src={branding.logoUrl}
          />
        ) : null}
        <Clock aria-hidden="true" className="size-10 text-muted-foreground" />
        <h1 className="text-2xl font-semibold">Assessment session expired</h1>
        <p className="text-sm text-muted-foreground">
          This session was not submitted before its time window closed. Contact
          the school for help.
        </p>
        <Link
          className="text-sm text-muted-foreground underline-offset-4 hover:underline"
          href={`/exam/${tenantSlug}`}
        >
          Back to assessment entry
        </Link>
      </SessionShell>
    );
  }

  if (!currentQuestion) {
    return (
      <SessionShell
        branding={branding}
        className="mx-auto flex min-h-dvh w-full max-w-xl flex-col items-center justify-center gap-4 px-6 py-16 text-center"
      >
        <p className="text-sm text-muted-foreground">
          This assessment has no questions yet.
        </p>
      </SessionShell>
    );
  }

  return (
    <SessionShell
      branding={branding}
      className="mx-auto w-full max-w-3xl space-y-6 px-6 py-10"
      showFloatingToggle={false}
    >
      <header
        className="flex flex-wrap items-center justify-between gap-4 rounded-lg border bg-card p-4 shadow-sm"
        style={primaryColor ? { borderColor: primaryColor } : undefined}
      >
        <div className="flex items-center gap-3">
          {branding.logoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              alt=""
              className="h-8 w-auto object-contain"
              src={branding.logoUrl}
            />
          ) : null}
          <div>
            <h1 className="text-lg font-semibold">{sessionState.examTitle}</h1>
            <p className="text-xs text-muted-foreground">
              Question {currentIndex + 1} of {sessionState.questions.length}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-3">
          <div
            aria-live="polite"
            className="rounded-md border bg-muted/30 px-3 py-1.5 text-lg font-semibold tabular-nums"
            style={primaryColor ? { borderColor: primaryColor } : undefined}
          >
            <span className="sr-only">Time remaining: </span>
            {formatRemaining(remainingMs)}
          </div>
          <Button
            onClick={() => setExitConfirmOpen(true)}
            size="sm"
            type="button"
            variant="ghost"
          >
            Exit without submitting
          </Button>
          <ThemeToggle />
        </div>
      </header>

      <QuestionNavigator
        currentIndex={currentIndex}
        onNavigate={setCurrentIndex}
        primaryColor={primaryColor}
        questions={sessionState.questions}
      />

      <section
        aria-labelledby="current-question-heading"
        className="space-y-4 rounded-lg border bg-card p-5 shadow-sm"
        style={primaryColor ? { borderColor: primaryColor } : undefined}
      >
        <h2 className="sr-only" id="current-question-heading">
          Question {currentIndex + 1}
        </h2>
        <p className="text-sm leading-6">{currentQuestion.prompt}</p>
        <QuestionAnswerInput
          onChange={handleAnswerChange}
          question={currentQuestion}
          value={answers[currentQuestion.assessmentQuestionId] ?? null}
        />
        <p aria-live="polite" className="text-xs text-muted-foreground">
          {saveStatus === "saving"
            ? "Saving…"
            : saveStatus === "saved"
              ? "Saved."
              : saveStatus === "error"
                ? "Save failed - retrying on your next change."
                : ""}
        </p>
      </section>

      <div className="flex items-center justify-between">
        <Button
          disabled={currentIndex === 0}
          onClick={() => setCurrentIndex((i) => Math.max(0, i - 1))}
          type="button"
          variant="outline"
        >
          Previous
        </Button>
        {currentIndex < sessionState.questions.length - 1 ? (
          <Button
            onClick={() =>
              setCurrentIndex((i) =>
                Math.min(sessionState.questions.length - 1, i + 1),
              )
            }
            type="button"
          >
            Next
          </Button>
        ) : (
          <Button onClick={() => setConfirmOpen(true)} type="button">
            Review and submit
          </Button>
        )}
      </div>

      <form action={submitFormAction} className="hidden" ref={submitRef}>
        <input name="tenantId" type="hidden" value={tenantId} />
        <input name="tenantSlug" type="hidden" value={tenantSlug} />
        <input name="admissionsExamId" type="hidden" value={admissionsExamId} />
      </form>

      <Dialog onOpenChange={setConfirmOpen} open={confirmOpen}>
        <DialogContent showCloseButton={!isSubmitting}>
          <DialogHeader>
            <DialogTitle>Submit assessment?</DialogTitle>
            <DialogDescription>
              You have answered{" "}
              {
                Object.values(answers).filter((value) =>
                  Array.isArray(value)
                    ? value.length > 0
                    : value !== null && value !== undefined,
                ).length
              }{" "}
              of {sessionState.questions.length} questions. This cannot be
              undone.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              disabled={isSubmitting}
              onClick={() => setConfirmOpen(false)}
              type="button"
              variant="outline"
            >
              Keep working
            </Button>
            <Button
              aria-disabled={isSubmitting}
              disabled={isSubmitting}
              onClick={() => submitRef.current?.requestSubmit()}
              type="button"
            >
              {isSubmitting ? (
                <Spinner aria-hidden="true" label="Submitting…" />
              ) : null}
              <span aria-live="polite">
                {isSubmitting ? "Submitting…" : "Submit"}
              </span>
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog onOpenChange={setExitConfirmOpen} open={exitConfirmOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Exit without submitting?</DialogTitle>
            <DialogDescription>
              Your answers so far are saved. You can come back and finish this
              assessment later from this same link, as long as the time window
              hasn&rsquo;t closed.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              onClick={() => setExitConfirmOpen(false)}
              type="button"
              variant="outline"
            >
              Keep working
            </Button>
            <Button onClick={handleExitWithoutSubmitting} type="button">
              Exit
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </SessionShell>
  );
}
