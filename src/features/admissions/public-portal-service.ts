import "server-only";

import { createServiceRoleSupabaseClient } from "@/lib/supabase/service-role";

// Neither the client-declared file.type nor the filename extension can be
// trusted - both are attacker-controlled. The Storage object's real
// content-type/extension is derived here from the file's own magic bytes,
// checked against exactly the three types the admissions-documents bucket
// permits (supabase/migrations/000037_admissions_public_portal.sql).
const ALLOWED_DOCUMENT_SIGNATURES: {
  mimeType: string;
  extension: string;
  signature: number[];
}[] = [
  {
    mimeType: "application/pdf",
    extension: "pdf",
    signature: [0x25, 0x50, 0x44, 0x46],
  },
  {
    mimeType: "image/png",
    extension: "png",
    signature: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
  },
  { mimeType: "image/jpeg", extension: "jpg", signature: [0xff, 0xd8, 0xff] },
];

function sniffAllowedDocumentType(
  bytes: Uint8Array,
): { mimeType: string; extension: string } | null {
  for (const candidate of ALLOWED_DOCUMENT_SIGNATURES) {
    const matches = candidate.signature.every(
      (byte, index) => bytes[index] === byte,
    );
    if (matches) {
      return { mimeType: candidate.mimeType, extension: candidate.extension };
    }
  }
  return null;
}

export type CreatePublicProspectSubmissionInput = {
  tenantId: string;
  admissionPeriodId: string;
  admissionPeriodSlug: string;
  firstName: string;
  lastName: string;
  email?: string;
  phone?: string;
  dateOfBirth?: string;
  sourceMetadata: Record<string, unknown>;
  guardian: {
    firstName: string;
    lastName: string;
    relationshipLabel: string;
    email?: string;
    phone?: string;
  };
  answers: { requirementId: string; value: string }[];
  documents: { requirementId: string; file: File }[];
};

export type CreatedPublicProspectSubmission = {
  id: string;
};

// Not a single database transaction - each step is a separate service-role
// call (prospect insert, guardian/link insert, per-file Storage upload, then
// answer-row insert). A failure partway (most likely a Storage upload) leaves
// the prospect row and any already-uploaded documents in place with no
// automatic rollback or retry. Accepted, documented limitation for this
// story rather than building compensating-transaction logic; flagged
// explicitly in the story's Dev Agent Record, not silently accepted.
export async function createPublicProspectSubmission(
  input: CreatePublicProspectSubmissionInput,
): Promise<CreatedPublicProspectSubmission> {
  const supabase = createServiceRoleSupabaseClient();

  // Sniff every document's real content type *before* the prospect row is
  // created - a mismatched/disguised file now fails as a clean, early
  // PUBLIC_ADMISSIONS_DOCUMENT_TYPE_REJECTED instead of surfacing only after
  // an insert has already committed (which previously compounded the
  // already-documented orphaned-row risk with a misleading generic 500).
  const sniffedDocuments = await Promise.all(
    input.documents.map(async (document) => {
      const bytes = new Uint8Array(await document.file.arrayBuffer());
      const sniffed = sniffAllowedDocumentType(bytes);
      if (!sniffed) {
        throw new Error("PUBLIC_ADMISSIONS_DOCUMENT_TYPE_REJECTED");
      }
      return { requirementId: document.requirementId, bytes, sniffed };
    }),
  );

  const { data: prospect, error: prospectError } = await supabase
    .from("prospects")
    .insert({
      tenant_id: input.tenantId,
      first_name: input.firstName,
      last_name: input.lastName,
      email: input.email || null,
      phone: input.phone || null,
      date_of_birth: input.dateOfBirth || null,
      admission_period_id: input.admissionPeriodId,
      source_metadata: input.sourceMetadata,
    })
    .select("id")
    .single();

  if (prospectError || !prospect?.id) {
    throw new Error("PUBLIC_ADMISSIONS_PROSPECT_PERSISTENCE_FAILED");
  }

  const prospectId = prospect.id as string;

  const { data: guardian, error: guardianError } = await supabase
    .from("guardians")
    .insert({
      tenant_id: input.tenantId,
      first_name: input.guardian.firstName,
      last_name: input.guardian.lastName,
      email: input.guardian.email || null,
      phone: input.guardian.phone || null,
      metadata: {
        source: "public_admissions",
        prospect_id: prospectId,
        admission_period_id: input.admissionPeriodId,
        admission_period_slug: input.admissionPeriodSlug,
      },
    })
    .select("id")
    .single();

  if (guardianError || !guardian?.id) {
    throw new Error("PUBLIC_ADMISSIONS_GUARDIAN_PERSISTENCE_FAILED");
  }

  const { error: linkError } = await supabase
    .from("prospect_guardians")
    .insert({
      tenant_id: input.tenantId,
      prospect_id: prospectId,
      guardian_id: guardian.id,
      relationship_label: input.guardian.relationshipLabel,
      is_primary_contact: true,
    });

  if (linkError) {
    throw new Error("PUBLIC_ADMISSIONS_GUARDIAN_LINK_PERSISTENCE_FAILED");
  }

  const answerRows = input.answers.map((answer) => ({
    tenant_id: input.tenantId,
    admission_period_id: input.admissionPeriodId,
    prospect_id: prospectId,
    requirement_id: answer.requirementId,
    kind: "question" as const,
    value: answer.value,
  }));

  const documentRows: {
    tenant_id: string;
    admission_period_id: string;
    prospect_id: string;
    requirement_id: string;
    kind: "document";
    value: string;
  }[] = [];

  for (const document of sniffedDocuments) {
    const fileId = crypto.randomUUID();
    const path = `tenants/${input.tenantId}/admissions/${input.admissionPeriodId}/prospects/${prospectId}/documents/${fileId}.${document.sniffed.extension}`;

    const { error: uploadError } = await supabase.storage
      .from("admissions-documents")
      .upload(path, document.bytes, {
        contentType: document.sniffed.mimeType,
      });

    if (uploadError) {
      throw new Error("PUBLIC_ADMISSIONS_DOCUMENT_UPLOAD_FAILED");
    }

    documentRows.push({
      tenant_id: input.tenantId,
      admission_period_id: input.admissionPeriodId,
      prospect_id: prospectId,
      requirement_id: document.requirementId,
      kind: "document",
      value: path,
    });
  }

  const allAnswerRows = [...answerRows, ...documentRows];
  if (allAnswerRows.length > 0) {
    const { error: answersError } = await supabase
      .from("admissions_application_answers")
      .insert(allAnswerRows);

    if (answersError) {
      throw new Error("PUBLIC_ADMISSIONS_ANSWERS_PERSISTENCE_FAILED");
    }
  }

  return { id: prospectId };
}
