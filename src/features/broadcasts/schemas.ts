import { z } from "zod";

const recipientSchema = z.object({
  recipientType: z.enum(["profile", "guardian", "prospect"]),
  recipientId: z.uuid(),
  email: z.string().trim().min(1).max(320),
  displayName: z.string().trim().max(200).optional(),
});

// Matches queue_broadcast's own server-side bounds (000141) - the RPC is
// the real security boundary, this just gives the same rejection earlier
// and with a friendlier message.
const attachmentSchema = z.object({
  storagePath: z.string().trim().min(1),
  fileName: z.string().trim().min(1).max(255),
  contentType: z.enum([
    "application/pdf",
    "image/png",
    "image/jpeg",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ]),
  fileSizeBytes: z.number().int().positive().max(5_242_880),
});

export const composeBroadcastSchema = z.object({
  tenantId: z.uuid("Choose a valid school."),
  tenantSlug: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Choose a valid school route."),
  idempotencyKey: z.uuid(),
  subject: z
    .string()
    .trim()
    .min(1, "Enter a subject.")
    .max(200, "Keep the subject under 200 characters."),
  body: z
    .string()
    .trim()
    .min(1, "Enter a message.")
    .max(20_000, "Keep the message under 20,000 characters."),
  audienceLabel: z.string().trim().min(1, "Choose an audience.").max(200),
  recipients: z
    .array(recipientSchema)
    .min(1, "Select at least one recipient.")
    // Matches queue_broadcast's own server-side cap (000138) - the RPC is
    // the real security boundary, this just gives the same rejection
    // earlier and with a friendlier message.
    .max(5000, "Select 5,000 recipients or fewer per broadcast."),
  attachments: z
    .array(attachmentSchema)
    .max(3, "Attach 3 files or fewer per broadcast.")
    .optional()
    .default([]),
});

export type ComposeBroadcastInput = z.infer<typeof composeBroadcastSchema>;
