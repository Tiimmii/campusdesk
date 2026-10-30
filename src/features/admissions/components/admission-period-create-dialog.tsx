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
import { initialAdmissionPeriodActionState } from "@/features/admissions/action-states";
import { createAdmissionPeriod } from "@/features/admissions/period-actions";
import {
  ADMISSION_PERIOD_STATUS_LABELS,
  ADMISSION_PERIOD_STATUS_VALUES,
  admissionPeriodPublicPath,
  type AdmissionPeriodStatus,
} from "@/features/admissions/period-constants";

function slugify(value: string) {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .replace(/-{2,}/g, "-");
}

// Lightly sanitize as the user types (lowercase, drop characters that could
// never appear in a slug) without collapsing/stripping hyphens mid-edit —
// running the full `slugify` on every keystroke made it impossible to type a
// hyphen at all, since a hyphen at the end of the string is stripped as a
// "trailing" hyphen the instant it's typed. Full normalization still runs on
// blur and at submission via `normalizedSlug` below.
function sanitizeSlugTyping(value: string) {
  return value.toLowerCase().replace(/[^a-z0-9-]/g, "");
}

const RANDOM_SLUG_CHARSET = "abcdefghijklmnopqrstuvwxyz0123456789";

// An unguessable alternative to a title-derived slug, for periods where
// admins would rather the public link not reveal/pattern-match the intake
// name. Uses crypto.getRandomValues rather than Math.random since the whole
// point is unguessability.
function randomSlug(length = 25) {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  return Array.from(
    bytes,
    (byte) => RANDOM_SLUG_CHARSET[byte % RANDOM_SLUG_CHARSET.length],
  ).join("");
}

function toIsoFromLocal(value: string) {
  if (!value) return "";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : date.toISOString();
}

export function AdmissionPeriodCreateDialog({
  tenantId,
  tenantSlug,
}: {
  tenantId: string;
  tenantSlug: string;
}) {
  const [state, formAction, isPending] = useActionState(
    createAdmissionPeriod,
    initialAdmissionPeriodActionState,
  );
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [slug, setSlug] = useState("");
  const [status, setStatus] = useState<AdmissionPeriodStatus>("draft");
  const [opensAt, setOpensAt] = useState("");
  const [closesAt, setClosesAt] = useState("");

  const error = state.ok === false ? state.error : null;
  const previousSuccessIdRef = useRef("");

  useEffect(() => {
    if (
      state.ok &&
      state.data.id &&
      state.data.id !== previousSuccessIdRef.current
    ) {
      previousSuccessIdRef.current = state.data.id;
      toast.success(state.message ?? "Admission period created.");
      setIsDialogOpen(false);
      setTitle("");
      setSlug("");
      setStatus("draft");
      setOpensAt("");
      setClosesAt("");
    }
    if (!state.ok && !state.error.fieldErrors) {
      toast.error(state.error.message);
    }
  }, [state]);

  const normalizedSlug = slugify(slug);
  const publicLinkPreview = normalizedSlug
    ? admissionPeriodPublicPath({ tenantSlug, periodSlug: normalizedSlug })
    : "/admissions/{tenant}/{period}";

  return (
    <>
      <Button onClick={() => setIsDialogOpen(true)} type="button">
        Create admission period
      </Button>

      <Dialog open={isDialogOpen} onOpenChange={setIsDialogOpen}>
        <DialogContent
          onEscapeKeyDown={(event) => {
            if (isPending) event.preventDefault();
          }}
          onInteractOutside={(event) => {
            if (isPending) event.preventDefault();
          }}
          showCloseButton={!isPending}
        >
          <form action={formAction}>
            <input name="tenantId" type="hidden" value={tenantId} />
            <input name="tenantSlug" type="hidden" value={tenantSlug} />
            <input name="slug" type="hidden" value={normalizedSlug} />
            <input name="status" type="hidden" value={status} />
            <input
              name="opensAt"
              type="hidden"
              value={toIsoFromLocal(opensAt)}
            />
            <input
              name="closesAt"
              type="hidden"
              value={toIsoFromLocal(closesAt)}
            />

            <DialogHeader>
              <DialogTitle>Create admission period</DialogTitle>
              <DialogDescription>
                Create a named intake with its own lifecycle and future public
                link identity.
              </DialogDescription>
            </DialogHeader>

            <div className="space-y-4 py-4">
              <label className="grid gap-1 text-sm font-medium">
                Title
                <input
                  className="h-10 rounded-md border border-input bg-background px-3 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring"
                  name="title"
                  onChange={(event) => {
                    const nextTitle = event.target.value;
                    setTitle(nextTitle);
                    if (!slug) setSlug(slugify(nextTitle));
                  }}
                  placeholder="e.g. 2026/2027 Main Intake"
                  value={title}
                />
                {error?.fieldErrors?.title?.[0] ? (
                  <span className="text-xs text-destructive">
                    {error.fieldErrors.title[0]}
                  </span>
                ) : null}
              </label>

              <label className="grid gap-1 text-sm font-medium">
                <span className="flex items-center justify-between gap-2">
                  Public-link slug
                  <span className="flex items-center gap-3">
                    <button
                      className="text-xs font-medium text-primary underline-offset-4 hover:underline disabled:pointer-events-none disabled:opacity-50"
                      disabled={!title.trim()}
                      onClick={() => setSlug(slugify(title))}
                      type="button"
                    >
                      Generate from title
                    </button>
                    <button
                      className="text-xs font-medium text-primary underline-offset-4 hover:underline"
                      onClick={() => setSlug(randomSlug())}
                      type="button"
                    >
                      Randomize
                    </button>
                  </span>
                </span>
                <input
                  className="h-10 rounded-md border border-input bg-background px-3 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring"
                  onBlur={() => setSlug(normalizedSlug)}
                  onChange={(event) =>
                    setSlug(sanitizeSlugTyping(event.target.value))
                  }
                  placeholder="2026-2027-main-intake"
                  value={slug}
                />
                <span className="text-xs text-muted-foreground">
                  Public link preview: {publicLinkPreview}
                </span>
                {error?.fieldErrors?.slug?.[0] ? (
                  <span className="text-xs text-destructive">
                    {error.fieldErrors.slug[0]}
                  </span>
                ) : null}
              </label>

              <label className="grid gap-1 text-sm font-medium">
                Lifecycle status
                <select
                  className="h-10 rounded-md border border-input bg-background px-3 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring"
                  onChange={(event) =>
                    setStatus(event.target.value as AdmissionPeriodStatus)
                  }
                  value={status}
                >
                  {ADMISSION_PERIOD_STATUS_VALUES.filter(
                    (value) => value !== "archived",
                  ).map((value) => (
                    <option key={value} value={value}>
                      {ADMISSION_PERIOD_STATUS_LABELS[value]}
                    </option>
                  ))}
                </select>
              </label>

              <div className="grid gap-4 sm:grid-cols-2">
                <label className="grid gap-1 text-sm font-medium">
                  Opens at
                  <input
                    className="h-10 rounded-md border border-input bg-background px-3 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring"
                    onChange={(event) => setOpensAt(event.target.value)}
                    type="datetime-local"
                    value={opensAt}
                  />
                </label>
                <label className="grid gap-1 text-sm font-medium">
                  Closes at
                  <input
                    className="h-10 rounded-md border border-input bg-background px-3 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring"
                    onChange={(event) => setClosesAt(event.target.value)}
                    type="datetime-local"
                    value={closesAt}
                  />
                  {error?.fieldErrors?.closesAt?.[0] ? (
                    <span className="text-xs text-destructive">
                      {error.fieldErrors.closesAt[0]}
                    </span>
                  ) : null}
                </label>
              </div>

              <div className="rounded-lg border bg-muted/50 p-4 text-sm">
                <p className="font-medium">What this changes</p>
                <p className="mt-1 text-muted-foreground">
                  This creates a tenant-scoped admissions intake. Later sprint
                  stories will attach requirements, public submissions,
                  assessments, and conversions to this period.
                </p>
              </div>

              <label className="flex items-start gap-2 text-sm font-medium">
                <input
                  className="mt-1 h-4 w-4"
                  name="confirmation"
                  required
                  type="checkbox"
                  value="confirm-admission-period-create"
                />
                I confirm this admission period should be created.
              </label>
              {error?.fieldErrors?.confirmation?.[0] ? (
                <p className="text-xs text-destructive">
                  {error.fieldErrors.confirmation[0]}
                </p>
              ) : null}
            </div>

            <DialogFooter>
              <Button
                disabled={isPending}
                onClick={() => setIsDialogOpen(false)}
                type="button"
                variant="outline"
              >
                Cancel
              </Button>
              <PendingButton
                disabled={!title.trim() || !normalizedSlug}
                pendingLabel="Creating"
              >
                Create admission period
              </PendingButton>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
