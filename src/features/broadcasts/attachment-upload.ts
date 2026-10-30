// Mirrors branding-form.tsx's client-direct-upload pattern (validate, then
// upload straight to Supabase Storage from the browser) - the established
// convention for every user-upload feature in this codebase. Client-side
// checks here are a UX nicety only; the real enforcement is the
// broadcast-attachments bucket's own file_size_limit/allowed_mime_types
// (000141) and queue_broadcast's server-side re-validation of the same
// bounds plus the storage path itself.
import type { createBrowserSupabaseClient } from "@/lib/supabase/client";

type SupabaseClientLike = ReturnType<typeof createBrowserSupabaseClient>;

// Scope confirmed with the user (2026-08-25): PDF, images, and Office docs;
// 5MB per file (matches examination-media/admissions-documents' own cap);
// 3 files max per broadcast (keeps the aggregate well under Resend's
// documented 40MB-per-email limit).
export const ALLOWED_ATTACHMENT_TYPES = [
  "application/pdf",
  "image/png",
  "image/jpeg",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
] as const;

export const MAX_ATTACHMENT_SIZE_BYTES = 5_242_880;
export const MAX_ATTACHMENTS_PER_BROADCAST = 3;

const EXTENSION_BY_TYPE: Record<string, string> = {
  "application/pdf": "pdf",
  "image/png": "png",
  "image/jpeg": "jpg",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document":
    "docx",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx",
};

type AllowedAttachmentType = (typeof ALLOWED_ATTACHMENT_TYPES)[number];

export type UploadedBroadcastAttachment = {
  storagePath: string;
  fileName: string;
  contentType: AllowedAttachmentType;
  fileSizeBytes: number;
};

// idempotencyKey (not broadcastId) anchors the path - the broadcast row
// does not exist yet while the user is still composing (queue_broadcast
// only creates it on final submit), and this is the same key the compose
// wizard already generates up front for the broadcast itself.
export async function uploadBroadcastAttachment(
  supabase: SupabaseClientLike,
  tenantId: string,
  idempotencyKey: string,
  file: File,
): Promise<
  | { ok: true; attachment: UploadedBroadcastAttachment }
  | { ok: false; error: string }
> {
  const contentType = file.type as AllowedAttachmentType;
  if (!ALLOWED_ATTACHMENT_TYPES.includes(contentType)) {
    return {
      ok: false,
      error: "Only PDF, PNG, JPG, DOCX, and XLSX files are accepted.",
    };
  }

  if (file.size > MAX_ATTACHMENT_SIZE_BYTES) {
    return { ok: false, error: "File must be under 5 MB." };
  }

  const ext = EXTENSION_BY_TYPE[file.type] ?? "bin";
  const path = `tenants/${tenantId}/broadcasts/${idempotencyKey}/${crypto.randomUUID()}.${ext}`;

  const { data, error } = await supabase.storage
    .from("broadcast-attachments")
    .upload(path, file);

  if (error || !data) {
    return { ok: false, error: "Upload failed. Try again." };
  }

  return {
    ok: true,
    attachment: {
      storagePath: data.path,
      fileName: file.name,
      contentType,
      fileSizeBytes: file.size,
    },
  };
}

export async function removeBroadcastAttachment(
  supabase: SupabaseClientLike,
  storagePath: string,
): Promise<void> {
  await supabase.storage.from("broadcast-attachments").remove([storagePath]);
}
