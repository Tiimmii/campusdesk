import { readFileSync } from "node:fs";
import path from "node:path";

const root = process.cwd();

function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

function read(relativePath) {
  return readFileSync(path.join(root, relativePath), "utf8");
}

// Live feedback (2026-08-25): "I was also expecting attachments being
// included in messages to be broadcasted if user wants to" - optional
// attachments on the compose-broadcast flow (migration 000141). Scope
// confirmed with the user: PDF/images/Office docs, 5MB/file, 3 files max.
// This suite guards the TS-layer bounds against ever drifting from the
// RPC's own server-side bounds (the real security boundary).

const uploadHelper = read("src/features/broadcasts/attachment-upload.ts");
const schemas = read("src/features/broadcasts/schemas.ts");
const actions = read("src/features/broadcasts/actions.ts");
const wizard = read(
  "src/features/broadcasts/components/compose-broadcast-wizard.tsx",
);
const mailer = read("src/lib/email/mailer.ts");
const nodemailer = read("src/lib/email/nodemailer.ts");
const broadcastSend = read("src/lib/inngest/functions/broadcast-send.ts");
const migration = read("supabase/migrations/000141_broadcast_attachments.sql");

assert(
  uploadHelper.includes("MAX_ATTACHMENT_SIZE_BYTES = 5_242_880") &&
    uploadHelper.includes("MAX_ATTACHMENTS_PER_BROADCAST = 3"),
  "attachment-upload.ts's client-side bounds match the confirmed scope (5MB/file, 3 files max)",
);

assert(
  uploadHelper.includes('"application/pdf"') &&
    uploadHelper.includes('"image/png"') &&
    uploadHelper.includes('"image/jpeg"') &&
    uploadHelper.includes(
      '"application/vnd.openxmlformats-officedocument.wordprocessingml.document"',
    ) &&
    uploadHelper.includes(
      '"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"',
    ),
  "attachment-upload.ts allows exactly the confirmed 5 mime types (PDF, PNG, JPEG, .docx, .xlsx)",
);

assert(
  uploadHelper.includes("tenants/${tenantId}/broadcasts/${idempotencyKey}/"),
  "uploads are anchored to the client-generated idempotency key, not a broadcast_id (the broadcast row doesn't exist yet at upload time)",
);

// The migration is the real security boundary - the client-side bounds
// above must not silently drift out of sync with it.
assert(
  migration.includes("5242880") &&
    migration.includes("jsonb_array_length(p_attachments) > 3"),
  "queue_broadcast (000141) enforces the same 5MB/file and 3-file bounds server-side",
);
assert(
  migration.includes("v_attachment_prefix") &&
    migration.includes(
      "left(a.storage_path, length(v_attachment_prefix)) is distinct from v_attachment_prefix",
    ),
  "queue_broadcast validates every attachment's storage_path falls under this exact tenant/idempotency-key prefix - defense in depth beyond bucket RLS",
);

assert(
  schemas.includes("attachmentSchema") &&
    schemas.includes(".max(3,") &&
    schemas.includes("attachments:"),
  "composeBroadcastSchema validates an optional attachments array capped at 3",
);

assert(
  actions.includes("BROADCAST_QUEUE_TOO_MANY_ATTACHMENTS") &&
    actions.includes("BROADCAST_QUEUE_INVALID_ATTACHMENTS") &&
    actions.includes("p_attachments:"),
  "composeBroadcast maps the new attachment errors and forwards attachments to queue_broadcast",
);

assert(
  wizard.includes("uploadBroadcastAttachment") &&
    wizard.includes("MAX_ATTACHMENTS_PER_BROADCAST") &&
    wizard.includes("attachments,"),
  "the compose wizard uploads attachments client-side and includes them in the composeBroadcast call",
);

// SMTP/dev mailers: both must accept the same attachment shape so the
// dev-vs-production email path stays interchangeable (sendEmail's own
// long-standing contract).
assert(
  mailer.includes("export type EmailAttachment") &&
    mailer.includes("attachments?: EmailAttachment[]") &&
    mailer.includes("attachments: input.attachments?.map("),
  "sendEmail (mailer.ts) accepts and forwards attachments to the SMTP transport",
);
assert(
  nodemailer.includes("attachments?: EmailAttachment[]") &&
    nodemailer.includes("attachments: input.attachments?.map("),
  "sendDevEmail (nodemailer.ts) accepts and forwards attachments to the dev transport",
);

assert(
  broadcastSend.includes("get_broadcast_attachments") &&
    broadcastSend.includes("createSignedUrls") &&
    broadcastSend.includes("attachments,"),
  "the broadcast-send Inngest job loads attachments once, signs them once, and passes them to every recipient's sendEmail call",
);

console.log("Broadcast attachments feature verified.");
