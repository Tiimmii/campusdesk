"use client";

import { useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { FeedbackMessage } from "@/components/ui/feedback-message";
import { createBrowserSupabaseClient } from "@/lib/supabase/client";
import { composeBroadcast } from "@/features/broadcasts/actions";
import type { AudienceFilterOptions } from "@/features/broadcasts/queries";
import type { AudienceCandidateRow } from "@/features/broadcasts/recipient-candidates";
import { RecipientPicker } from "@/features/broadcasts/components/recipient-picker";
import {
  MAX_ATTACHMENTS_PER_BROADCAST,
  removeBroadcastAttachment,
  uploadBroadcastAttachment,
  type UploadedBroadcastAttachment,
} from "@/features/broadcasts/attachment-upload";
import {
  CATEGORY_LABELS,
  recipientKey,
  type AudienceCategory,
} from "@/features/broadcasts/audience-labels";

const inputClass =
  "h-10 rounded-md border border-input bg-background px-3 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring";

type Step = "audience" | "compose" | "confirm";

const RECIPIENT_PREVIEW_LIMIT = 25;

export function ComposeBroadcastWizard({
  tenantId,
  tenantSlug,
  currentBalance,
  filterOptions,
}: {
  tenantId: string;
  tenantSlug: string;
  currentBalance: number | null;
  filterOptions: AudienceFilterOptions;
}) {
  const router = useRouter();
  const [step, setStep] = useState<Step>("audience");
  const [category, setCategory] = useState<AudienceCategory>("staff");
  // Live feedback: selections used to reset on every category switch, so an
  // audience could only ever be one category at a time. Selections now
  // persist across switches - each entry remembers which category it was
  // picked under (needed since 'staff' and 'student' both resolve to the
  // same recipientType, "profile", so recipientType alone can't tell them
  // apart for the audience-label breakdown below).
  const [selected, setSelected] = useState<
    Map<string, { row: AudienceCandidateRow; category: AudienceCategory }>
  >(new Map());
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [attachments, setAttachments] = useState<UploadedBroadcastAttachment[]>(
    [],
  );
  const [isUploadingAttachment, setIsUploadingAttachment] = useState(false);
  const [attachmentError, setAttachmentError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  // Rotated only after a successful submit, so a retry after a failed
  // attempt safely reuses the same key - matches every other compose/send
  // action's idempotency-key handling this session (s14-2's grant control).
  // Lazy-init via a null-check rather than useRef(crypto.randomUUID()) -
  // useRef only *keeps* its first argument, but still evaluates (and
  // discards) a fresh UUID on every render otherwise.
  const idempotencyKeyRef = useRef<string | null>(null);
  if (idempotencyKeyRef.current === null) {
    idempotencyKeyRef.current = crypto.randomUUID();
  }

  const selectedRows = useMemo(
    () => Array.from(selected.values()).map((entry) => entry.row),
    [selected],
  );
  const recipientCount = selectedRows.length;
  const insufficientCredits =
    currentBalance !== null && recipientCount > currentBalance;

  // Selections persisting across categories means a broadcast's audience
  // can now genuinely span more than one category - the label describes a
  // breakdown ("Staff (3), Parents (2)") rather than a single category
  // name, and drops the old per-category filter-name suffix (a single
  // "Engineering" tag can't honestly represent a selection that might span
  // several different filter passes across categories or within one).
  const selectedCountsByCategory = useMemo(() => {
    const counts = new Map<AudienceCategory, number>();
    for (const entry of selected.values()) {
      counts.set(entry.category, (counts.get(entry.category) ?? 0) + 1);
    }
    return counts;
  }, [selected]);
  const audienceLabel =
    Array.from(selectedCountsByCategory.entries())
      .map(([cat, count]) => `${CATEGORY_LABELS[cat]} (${count})`)
      .join(", ") || CATEGORY_LABELS[category];

  // A checkbox-only view of the current selection, keyed the same way
  // RecipientPicker already expects (it only needs to know "is this row
  // selected", not which category it came from).
  const selectedRowsByKey = useMemo(() => {
    const map = new Map<string, AudienceCandidateRow>();
    for (const [key, entry] of selected) {
      map.set(key, entry.row);
    }
    return map;
  }, [selected]);

  function toggleRecipient(row: AudienceCandidateRow) {
    setSelected((prev) => {
      const next = new Map(prev);
      const key = recipientKey(row);
      if (next.has(key)) {
        next.delete(key);
      } else {
        next.set(key, { row, category });
      }
      return next;
    });
  }

  // Backs the recipient picker's "select all matching" header control -
  // batches the whole set into one setSelected call rather than looping
  // toggleRecipient (which would otherwise copy the Map once per row).
  function toggleManyRecipients(rows: AudienceCandidateRow[], select: boolean) {
    setSelected((prev) => {
      const next = new Map(prev);
      for (const row of rows) {
        const key = recipientKey(row);
        if (select) {
          next.set(key, { row, category });
        } else {
          next.delete(key);
        }
      }
      return next;
    });
  }

  function changeCategory(next: AudienceCategory) {
    // Live feedback: this used to also clear the selection on every switch
    // ("an audience is a single category" was the original design) -
    // selections now persist across categories instead, so a broadcast can
    // genuinely mix Staff, Students, Parents, and Prospects into one send.
    setCategory(next);
  }

  function clearSelection() {
    setSelected(new Map());
  }

  // Live feedback: "I was also expecting attachments being included in
  // messages to be broadcasted if user wants to" - optional, up to 3 files.
  // Uploaded eagerly on file selection (matches branding-form.tsx's own
  // upload-on-select pattern), anchored to this wizard's own idempotency
  // key rather than a broadcast_id, since the broadcast row doesn't exist
  // until final submit - queue_broadcast re-validates the path falls under
  // that exact tenant/idempotency-key prefix (000141).
  async function handleAttachmentFileChange(
    event: React.ChangeEvent<HTMLInputElement>,
  ) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;

    setAttachmentError(null);

    if (attachments.length >= MAX_ATTACHMENTS_PER_BROADCAST) {
      setAttachmentError(
        `Attach ${MAX_ATTACHMENTS_PER_BROADCAST} files or fewer.`,
      );
      return;
    }

    setIsUploadingAttachment(true);
    try {
      const supabase = createBrowserSupabaseClient();
      const result = await uploadBroadcastAttachment(
        supabase,
        tenantId,
        idempotencyKeyRef.current as string,
        file,
      );

      if (!result.ok) {
        setAttachmentError(result.error);
        return;
      }

      setAttachments((prev) => [...prev, result.attachment]);
    } finally {
      setIsUploadingAttachment(false);
    }
  }

  function removeAttachment(storagePath: string) {
    setAttachments((prev) =>
      prev.filter((attachment) => attachment.storagePath !== storagePath),
    );
    // Best-effort cleanup - an orphaned object under this idempotency key's
    // prefix is harmless (never referenced by any broadcast), so a failed
    // delete here isn't worth surfacing to the user.
    const supabase = createBrowserSupabaseClient();
    void removeBroadcastAttachment(supabase, storagePath);
  }

  async function handleSubmit() {
    setIsSubmitting(true);
    setSubmitError(null);

    try {
      const result = await composeBroadcast({
        tenantId,
        tenantSlug,
        idempotencyKey: idempotencyKeyRef.current as string,
        subject,
        body,
        audienceLabel,
        recipients: selectedRows.map((row) => ({
          recipientType: row.recipientType,
          recipientId: row.recipientId,
          email: row.email ?? "",
          displayName: row.displayName,
        })),
        attachments,
      });

      if (!result.ok) {
        setSubmitError(result.error.message);
        toast.error(result.error.message);
        return;
      }

      if (result.data.status === "blocked") {
        toast.error(
          "Not enough credits for this broadcast. Ask Platform for more credits.",
        );
        return;
      }

      idempotencyKeyRef.current = crypto.randomUUID();
      toast.success(result.message ?? "Broadcast queued.");
      router.push(`/${tenantSlug}/broadcasts`);
    } catch {
      // composeBroadcast/triggerBroadcastSend can reject (network failure,
      // etc.) rather than resolving to an ActionResult - without this catch,
      // isSubmitting never resets and the button is stuck "Sending" forever.
      const message = "Something went wrong sending this broadcast. Try again.";
      setSubmitError(message);
      toast.error(message);
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <div className="space-y-6">
      <ol className="flex flex-wrap gap-2 text-sm font-medium text-muted-foreground">
        <li className={step === "audience" ? "text-foreground" : undefined}>
          1. Audience
        </li>
        <span aria-hidden="true">&rarr;</span>
        <li className={step === "compose" ? "text-foreground" : undefined}>
          2. Message
        </li>
        <span aria-hidden="true">&rarr;</span>
        <li className={step === "confirm" ? "text-foreground" : undefined}>
          3. Confirm &amp; send
        </li>
      </ol>

      {step === "audience" ? (
        <div className="space-y-4">
          <RecipientPicker
            category={category}
            filterOptions={filterOptions}
            onCategoryChange={changeCategory}
            onToggle={toggleRecipient}
            onToggleMany={toggleManyRecipients}
            selected={selectedRowsByKey}
            tenantId={tenantId}
            totalSelectedCount={recipientCount}
          />
          <div className="flex flex-col gap-3 rounded-lg border bg-muted/50 p-4 text-sm sm:flex-row sm:items-center sm:justify-between">
            <div className="space-y-1">
              <p className="font-medium">
                {recipientCount.toLocaleString()} recipient
                {recipientCount === 1 ? "" : "s"} selected
                {recipientCount > 0 ? ` — ${audienceLabel}` : ""}
              </p>
              {recipientCount > 0 ? (
                <button
                  className="text-xs font-medium text-muted-foreground underline-offset-2 hover:underline"
                  onClick={clearSelection}
                  type="button"
                >
                  Clear selection
                </button>
              ) : null}
            </div>
            <Button
              disabled={recipientCount === 0}
              onClick={() => setStep("compose")}
              type="button"
            >
              Next: Write message
            </Button>
          </div>
        </div>
      ) : null}

      {step === "compose" ? (
        <div className="space-y-4">
          <label className="flex flex-col gap-1 text-sm font-medium">
            Subject
            <input
              className={inputClass}
              maxLength={200}
              onChange={(e) => setSubject(e.target.value)}
              required
              type="text"
              value={subject}
            />
          </label>
          <label className="flex flex-col gap-1 text-sm font-medium">
            Message
            <textarea
              className="min-h-48 w-full rounded-md border border-input bg-background px-3 py-2 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring"
              maxLength={20000}
              onChange={(e) => setBody(e.target.value)}
              required
              value={body}
            />
          </label>
          <div className="space-y-2">
            <p className="text-sm font-medium">
              Attachments{" "}
              <span className="font-normal text-muted-foreground">
                (optional, up to {MAX_ATTACHMENTS_PER_BROADCAST} files)
              </span>
            </p>
            {attachments.length > 0 ? (
              <ul className="space-y-1">
                {attachments.map((attachment) => (
                  <li
                    className="flex items-center justify-between gap-3 rounded-md border bg-muted/50 px-3 py-2 text-sm"
                    key={attachment.storagePath}
                  >
                    <span className="truncate">{attachment.fileName}</span>
                    <button
                      className="shrink-0 text-xs font-medium text-muted-foreground underline-offset-2 hover:underline"
                      onClick={() => removeAttachment(attachment.storagePath)}
                      type="button"
                    >
                      Remove
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
            {attachments.length < MAX_ATTACHMENTS_PER_BROADCAST ? (
              <input
                accept=".pdf,.png,.jpg,.jpeg,.docx,.xlsx"
                className="block text-sm text-muted-foreground file:mr-3 file:rounded file:border file:border-input file:bg-background file:px-3 file:py-1 file:text-sm file:font-medium"
                disabled={isUploadingAttachment}
                onChange={handleAttachmentFileChange}
                type="file"
              />
            ) : null}
            {isUploadingAttachment ? (
              <p className="text-xs text-muted-foreground">Uploading…</p>
            ) : null}
            {attachmentError ? (
              <FeedbackMessage tone="error">{attachmentError}</FeedbackMessage>
            ) : null}
          </div>
          <div className="flex items-center justify-between">
            <Button
              onClick={() => setStep("audience")}
              type="button"
              variant="outline"
            >
              Back
            </Button>
            <Button
              disabled={subject.trim().length === 0 || body.trim().length === 0}
              onClick={() => setStep("confirm")}
              type="button"
            >
              Next: Review
            </Button>
          </div>
        </div>
      ) : null}

      {step === "confirm" ? (
        <div className="space-y-4">
          <div className="space-y-3 rounded-lg border bg-muted/50 p-4 text-sm">
            <p className="font-medium">Confirm broadcast</p>
            <p className="text-muted-foreground">
              Audience: {audienceLabel} ({recipientCount.toLocaleString()}{" "}
              recipient
              {recipientCount === 1 ? "" : "s"})
            </p>
            <p className="text-muted-foreground">Subject: {subject}</p>
            {attachments.length > 0 ? (
              <p className="text-muted-foreground">
                Attachments: {attachments.map((a) => a.fileName).join(", ")}
              </p>
            ) : null}
            <p className="text-muted-foreground">
              Estimated cost: {recipientCount.toLocaleString()} credit
              {recipientCount === 1 ? "" : "s"}
              {currentBalance !== null
                ? ` (current balance: ${currentBalance.toLocaleString()})`
                : ""}
            </p>
            {insufficientCredits ? (
              <FeedbackMessage tone="error">
                This school does not have enough credits for this broadcast. Ask
                Platform to grant more credits before sending.
              </FeedbackMessage>
            ) : null}
          </div>

          <div className="space-y-2 rounded-lg border p-4 text-sm">
            <p className="font-medium">Who&apos;s included</p>
            <ul className="max-h-48 space-y-1 overflow-y-auto text-muted-foreground">
              {selectedRows.slice(0, RECIPIENT_PREVIEW_LIMIT).map((row) => (
                <li key={recipientKey(row)}>
                  {row.displayName}
                  {row.email ? ` (${row.email})` : ""}
                </li>
              ))}
            </ul>
            {recipientCount > RECIPIENT_PREVIEW_LIMIT ? (
              <p className="text-xs text-muted-foreground">
                +{(recipientCount - RECIPIENT_PREVIEW_LIMIT).toLocaleString()}{" "}
                more
              </p>
            ) : null}
          </div>

          {submitError ? (
            <FeedbackMessage tone="error">{submitError}</FeedbackMessage>
          ) : null}

          <div className="flex items-center justify-between">
            <Button
              disabled={isSubmitting}
              onClick={() => setStep("compose")}
              type="button"
              variant="outline"
            >
              Back
            </Button>
            {/* Not a real <form action> submission (the recipient list can't
                round-trip through FormData), so useFormStatus-based
                PendingButton wouldn't track this click - a plain Button
                with manually-driven disabled/label state instead. */}
            <Button
              disabled={isSubmitting || insufficientCredits}
              onClick={handleSubmit}
              type="button"
            >
              {isSubmitting ? "Sending" : "Send broadcast"}
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
