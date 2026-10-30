"use client";

import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { FeedbackMessage } from "@/components/ui/feedback-message";
import { createBrowserSupabaseClient } from "@/lib/supabase/client";
import { updateProspectPhoto } from "@/features/records/prospect-actions";

const ALLOWED_TYPES = ["image/png", "image/jpeg"];
const MAX_SIZE_BYTES = 2_097_152;
const SIGNED_URL_TTL_SECONDS = 60 * 5;

// Records avatars follow-up: mirrors StudentPhotoDialog exactly (upload
// to Storage directly from the browser, then a Server Action persists the
// resulting path) - prospects have no login account the way students
// usually don't either, so this is the same admin-upload shape, not
// Staff/Guardian's self-service avatar_url.
export function ProspectPhotoDialog({
  tenantId,
  tenantSlug,
  prospectId,
  prospectName,
  photoPath,
  open,
  onOpenChange,
}: {
  tenantId: string;
  tenantSlug: string;
  prospectId: string;
  prospectName: string;
  photoPath: string | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [currentPhotoUrl, setCurrentPhotoUrl] = useState<string | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [pendingPath, setPendingPath] = useState<string | null>(null);
  const [isUploading, setIsUploading] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  // Resolve a signed URL for the CURRENT photo only when the dialog opens -
  // the bucket is private, so photoPath alone isn't a usable <img src>.
  useEffect(() => {
    if (!open) return;
    setPreviewUrl(null);
    setPendingPath(null);
    setError(null);
    if (!photoPath) {
      setCurrentPhotoUrl(null);
      return;
    }
    let cancelled = false;
    createBrowserSupabaseClient()
      .storage.from("prospect-photos")
      .createSignedUrl(photoPath, SIGNED_URL_TTL_SECONDS)
      .then(({ data }) => {
        if (!cancelled) setCurrentPhotoUrl(data?.signedUrl ?? null);
      });
    return () => {
      cancelled = true;
    };
  }, [open, photoPath]);

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  async function handleFileChange(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;

    setError(null);

    if (!ALLOWED_TYPES.includes(file.type)) {
      setError("Only PNG and JPG files are accepted.");
      event.target.value = "";
      return;
    }
    if (file.size > MAX_SIZE_BYTES) {
      setError("File must be under 2 MB.");
      event.target.value = "";
      return;
    }

    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setPreviewUrl(URL.createObjectURL(file));
    setIsUploading(true);

    try {
      const supabase = createBrowserSupabaseClient();
      const mimeToExt: Record<string, string> = {
        "image/png": "png",
        "image/jpeg": "jpg",
      };
      const ext = mimeToExt[file.type] ?? "png";
      const path = `tenants/${tenantId}/prospects/${prospectId}/${crypto.randomUUID()}.${ext}`;
      const { data, error: uploadError } = await supabase.storage
        .from("prospect-photos")
        .upload(path, file);

      if (uploadError || !data) {
        setError("Upload failed. Try again.");
        setPreviewUrl(null);
      } else {
        setPendingPath(data.path);
      }
    } finally {
      setIsUploading(false);
    }
  }

  async function handleSave() {
    setIsSaving(true);
    try {
      const result = await updateProspectPhoto({
        tenantId,
        tenantSlug,
        prospectId,
        photoPath: pendingPath,
      });
      if (!result.ok) {
        toast.error(result.error.message);
        return;
      }
      toast.success(result.message ?? "Photo updated.");
      onOpenChange(false);
    } finally {
      setIsSaving(false);
    }
  }

  async function handleRemove() {
    setIsSaving(true);
    try {
      const result = await updateProspectPhoto({
        tenantId,
        tenantSlug,
        prospectId,
        photoPath: null,
      });
      if (!result.ok) {
        toast.error(result.error.message);
        return;
      }
      toast.success(result.message ?? "Photo removed.");
      onOpenChange(false);
    } finally {
      setIsSaving(false);
    }
  }

  const displayUrl = previewUrl ?? currentPhotoUrl;
  const busy = isUploading || isSaving;

  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogContent
        onEscapeKeyDown={(e) => {
          if (busy) e.preventDefault();
        }}
        onInteractOutside={(e) => {
          if (busy) e.preventDefault();
        }}
        showCloseButton={!busy}
      >
        <DialogHeader>
          <DialogTitle>Photo for {prospectName}</DialogTitle>
          <DialogDescription>
            Shown on this prospect&apos;s record.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3 py-2">
          {displayUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              alt={`${prospectName}'s photo`}
              className="h-32 w-32 rounded border object-cover"
              src={displayUrl}
            />
          ) : (
            <div className="flex h-32 w-32 items-center justify-center rounded border bg-muted/40 text-xs text-muted-foreground">
              No photo yet
            </div>
          )}

          <input
            accept=".png,.jpg,.jpeg"
            className="block text-sm text-muted-foreground file:mr-3 file:rounded file:border file:border-input file:bg-background file:px-3 file:py-1 file:text-sm file:font-medium"
            disabled={busy}
            onChange={handleFileChange}
            ref={inputRef}
            type="file"
          />
          {isUploading ? (
            <p className="text-sm text-muted-foreground">Uploading…</p>
          ) : null}
          {error ? (
            <FeedbackMessage tone="error">{error}</FeedbackMessage>
          ) : null}
        </div>

        <DialogFooter>
          {photoPath && !pendingPath ? (
            <Button
              disabled={busy}
              onClick={handleRemove}
              type="button"
              variant="outline"
            >
              Remove photo
            </Button>
          ) : null}
          <Button
            disabled={busy || !pendingPath}
            onClick={handleSave}
            type="button"
          >
            {isSaving ? "Saving…" : "Save photo"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
