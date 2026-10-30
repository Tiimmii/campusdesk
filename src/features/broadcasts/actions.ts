"use server";

import { revalidatePath } from "next/cache";

import { requirePermission } from "@/lib/authorization/permissions";
import {
  attachDebugDetail,
  fail,
  ok,
  type ActionResult,
} from "@/lib/errors/action-result";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { triggerBroadcastSend } from "@/lib/inngest/functions/broadcast-send";
import type { ComposeBroadcastState } from "@/features/broadcasts/action-states";
import {
  composeBroadcastSchema,
  type ComposeBroadcastInput,
} from "@/features/broadcasts/schemas";

type QueueBroadcastRpcRow = {
  broadcast_id: string;
  status: string;
  recipient_count: number;
  credits_spent: number;
  new_balance: number;
  audit_event_id: string | null;
};

function mapQueueBroadcastError(message: string): ActionResult<never> {
  if (message.includes("BROADCAST_QUEUE_TENANT_NOT_FOUND")) {
    return fail("VALIDATION_FAILED", "Choose a valid school.", {
      fieldErrors: {
        tenantId: ["Choose a valid school."],
        tenantSlug: ["Choose a valid school route."],
      },
    });
  }

  if (message.includes("BROADCAST_QUEUE_TENANT_NOT_ACTIVE")) {
    return fail(
      "VALIDATION_FAILED",
      "This school's workspace is not active right now.",
    );
  }

  if (message.includes("BROADCAST_QUEUE_MODULE_DISABLED")) {
    return fail(
      "VALIDATION_FAILED",
      "Email Broadcasting is not enabled for this school.",
    );
  }

  if (message.includes("BROADCAST_QUEUE_TOO_MANY_RECIPIENTS")) {
    return fail("VALIDATION_FAILED", "Select fewer recipients and try again.", {
      fieldErrors: { recipients: ["Select fewer recipients."] },
    });
  }

  if (message.includes("BROADCAST_QUEUE_EMPTY_AUDIENCE")) {
    return fail("VALIDATION_FAILED", "Select at least one recipient.", {
      fieldErrors: { recipients: ["Select at least one recipient."] },
    });
  }

  if (message.includes("BROADCAST_QUEUE_INVALID_RECIPIENT")) {
    return fail(
      "VALIDATION_FAILED",
      "One or more selected recipients are no longer valid. Refresh and try again.",
    );
  }

  if (message.includes("BROADCAST_QUEUE_INVALID_SUBJECT")) {
    return fail("VALIDATION_FAILED", "Enter a subject.", {
      fieldErrors: { subject: ["Enter a subject."] },
    });
  }

  if (message.includes("BROADCAST_QUEUE_INVALID_BODY")) {
    return fail("VALIDATION_FAILED", "Enter a message.", {
      fieldErrors: { body: ["Enter a message."] },
    });
  }

  if (message.includes("BROADCAST_QUEUE_TOO_MANY_ATTACHMENTS")) {
    return fail("VALIDATION_FAILED", "Attach 3 files or fewer.", {
      fieldErrors: { attachments: ["Attach 3 files or fewer."] },
    });
  }

  if (message.includes("BROADCAST_QUEUE_INVALID_ATTACHMENTS")) {
    return fail(
      "VALIDATION_FAILED",
      "One or more attachments are no longer valid. Remove and re-upload them.",
      {
        fieldErrors: { attachments: ["Remove and re-upload the attachment."] },
      },
    );
  }

  if (message.includes("BROADCAST_QUEUE_IDEMPOTENCY_KEY_REUSED")) {
    return fail(
      "VALIDATION_FAILED",
      "This broadcast was already submitted with different values. Refresh and try again.",
    );
  }

  if (
    message.includes("BROADCAST_QUEUE_FORBIDDEN") ||
    message.includes("BROADCAST_QUEUE_PROFILE_REQUIRED")
  ) {
    return fail("FORBIDDEN", "You do not have permission to send broadcasts.");
  }

  if (message.includes("BROADCAST_QUEUE_AUDIT_MODULE_NOT_FOUND")) {
    return fail(
      "AUDIT_WRITE_FAILED",
      "The broadcast was not queued because the audit module could not be resolved.",
    );
  }

  return fail("INTERNAL_ERROR", "The broadcast could not be queued.");
}

// Not a FormData/useActionState action - the recipient list is a typed
// array too complex to round-trip through hidden form fields, matching
// getAdmissionsExamSessionState's own "plain Server Action called directly"
// precedent (src/features/admissions/exam-session-actions.ts) rather than
// this feature area's usual useActionState pattern.
export async function composeBroadcast(
  input: ComposeBroadcastInput,
): Promise<ComposeBroadcastState> {
  const parsed = composeBroadcastSchema.safeParse(input);

  if (!parsed.success) {
    return fail("VALIDATION_FAILED", "Check the broadcast fields.", {
      fieldErrors: parsed.error.flatten().fieldErrors,
    });
  }

  const permission = await requirePermission({
    tenantId: parsed.data.tenantId,
    permissionCode: "broadcast.send",
    moduleSlug: "email_broadcasting",
  });

  if (!permission.ok) {
    return permission;
  }

  // Live feedback (2026-08-26): "I thought platform staff has only read
  // access to school" - a real, established rule (see
  // academic-structure/actions.ts, finance-actions.ts, staff-actions.ts,
  // and every other tenant-operational action in this codebase), just
  // never carried over to this feature. An Platform platform actor is
  // rejected here even when they also hold a genuine tenant membership on
  // this exact school - dual-role blocking was reviewed and confirmed
  // intentional design back in S4.1, and every sibling action enforces it
  // via this same isPlatformActor check + message wording.
  if (permission.data.actor.isPlatformActor) {
    return fail(
      "FORBIDDEN",
      "School tenant broadcasts require a matching school tenant membership.",
    );
  }

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc("queue_broadcast", {
    p_tenant_id: parsed.data.tenantId,
    p_tenant_slug: parsed.data.tenantSlug,
    p_idempotency_key: parsed.data.idempotencyKey,
    p_subject: parsed.data.subject,
    p_body: parsed.data.body,
    p_audience_label: parsed.data.audienceLabel,
    p_recipients: parsed.data.recipients.map((recipient) => ({
      recipient_type: recipient.recipientType,
      recipient_id: recipient.recipientId,
      email: recipient.email,
      display_name: recipient.displayName ?? null,
    })),
    p_attachments: parsed.data.attachments.map((attachment) => ({
      storage_path: attachment.storagePath,
      file_name: attachment.fileName,
      content_type: attachment.contentType,
      file_size_bytes: attachment.fileSizeBytes,
    })),
  });

  if (error) {
    return attachDebugDetail(
      mapQueueBroadcastError(error.message),
      error.message,
    );
  }

  const row = Array.isArray(data)
    ? (data[0] as QueueBroadcastRpcRow | undefined)
    : (data as QueueBroadcastRpcRow | null);

  if (!row) {
    return fail("INTERNAL_ERROR", "The broadcast could not be queued.");
  }

  if (row.status === "queued") {
    try {
      await triggerBroadcastSend({
        broadcastId: row.broadcast_id,
        tenantId: parsed.data.tenantId,
      });
    } catch (triggerError) {
      // queue_broadcast has already billed credits and persisted the
      // broadcast as 'queued' by this point - that write cannot be safely
      // rolled back from here (a compensating transaction is a bigger
      // change than this catch belongs in). Surface it as a debug detail
      // rather than letting it throw uncaught (which would show the user a
      // failed compose despite the broadcast already existing and being
      // billed) - the broadcast row remains visible in history as
      // 'queued', an honest reflection of "billed, not yet dispatched".
      console.error(
        `[broadcasts] triggerBroadcastSend failed for broadcast ${row.broadcast_id}:`,
        triggerError,
      );
    }
  }

  revalidatePath(`/${parsed.data.tenantSlug}/broadcasts`);

  return ok(
    {
      broadcastId: row.broadcast_id,
      status: row.status,
      recipientCount: row.recipient_count,
      creditsSpent: row.credits_spent,
      newBalance: row.new_balance,
    },
    row.status === "queued"
      ? `Broadcast queued to ${row.recipient_count.toLocaleString()} recipients.`
      : "Not enough credits for this broadcast.",
  );
}
