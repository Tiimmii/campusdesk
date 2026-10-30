// Direct-to-Supabase-Storage client upload, mirroring
// branding-form.tsx's handleFileChange pattern exactly. Client-side
// type/size checks are a UX nicety only - the bucket's own
// allowed_mime_types/file_size_limit (png/jpeg, 5MB) is the actually
// enforced guardrail (Resolved Decision 6).
import type { createBrowserSupabaseClient } from "@/lib/supabase/client";

type SupabaseClientLike = ReturnType<typeof createBrowserSupabaseClient>;

const ALLOWED_TYPES = ["image/png", "image/jpeg"];
export const MAX_UPLOAD_MB = 5;
const MAX_SIZE_BYTES = MAX_UPLOAD_MB * 1_048_576;

export type MediaUploadResult =
  | { ok: true; path: string }
  | { ok: false; error: string };

export async function uploadExaminationMedia(
  supabase: SupabaseClientLike,
  tenantId: string,
  questionBankId: string,
  kind: "question" | "option",
  file: File,
): Promise<MediaUploadResult> {
  if (!ALLOWED_TYPES.includes(file.type)) {
    return { ok: false, error: "Only PNG and JPG files are accepted." };
  }
  if (file.size > MAX_SIZE_BYTES) {
    return { ok: false, error: `File must be under ${MAX_UPLOAD_MB} MB.` };
  }

  const mimeToExt: Record<string, string> = {
    "image/png": "png",
    "image/jpeg": "jpg",
  };
  const ext = mimeToExt[file.type] ?? "png";
  const path = `tenants/${tenantId}/examinations/question-banks/${questionBankId}/${kind}/${crypto.randomUUID()}.${ext}`;

  const { data, error } = await supabase.storage
    .from("examination-media")
    .upload(path, file);

  if (error || !data) {
    return { ok: false, error: "Upload failed. Try again." };
  }

  return { ok: true, path: data.path };
}

// The bucket is private, so an already-saved media path (as opposed to a
// just-picked local file, previewed via URL.createObjectURL instead) needs
// a signed URL to preview - used for both the question editor dialog
// (editing an existing question/option) and the question list's inline
// thumbnails. Batches every path into one request rather than one call per
// image.
const SIGNED_URL_EXPIRY_SECONDS = 3600;

export async function getExaminationMediaSignedUrls(
  supabase: SupabaseClientLike,
  paths: string[],
): Promise<Record<string, string>> {
  if (paths.length === 0) return {};
  const { data } = await supabase.storage
    .from("examination-media")
    .createSignedUrls(paths, SIGNED_URL_EXPIRY_SECONDS);
  const urls: Record<string, string> = {};
  for (const entry of data ?? []) {
    if (entry.path && entry.signedUrl) {
      urls[entry.path] = entry.signedUrl;
    }
  }
  return urls;
}
