import { NextResponse } from "next/server";

import { recordAuditEvent } from "@/lib/audit/record-event";
import {
  AUDIT_ACTIONS,
  AUDIT_ENTITY_TYPES,
  AUDIT_MODULE_SLUGS,
  AUDIT_OUTCOMES,
  AUDIT_SOURCES,
} from "@/lib/audit/events";
import {
  assertPublicAdmissionPeriodStillAccepting,
  resolvePublicAdmissionPeriodPortal,
} from "@/features/admissions/public-portal-queries";
import { checkPublicAdmissionsRateLimit } from "@/features/admissions/public-portal-rate-limit";
import {
  buildPublicAdmissionsSubmissionSchema,
  MAX_DOCUMENT_SIZE_BYTES,
} from "@/features/admissions/public-portal-schemas";
import { createPublicProspectSubmission } from "@/features/admissions/public-portal-service";
import { triggerProspectApplicationConfirmation } from "@/features/admissions/prospect-confirmation-trigger";

// Overhead budget for text fields (name, email, phone, question answers,
// multipart boundaries) on top of whatever document uploads a tenant's
// configuration allows.
const REQUEST_SIZE_OVERHEAD_BYTES = 64 * 1024;

function toFieldErrors(
  flattened: Record<string, string[] | undefined>,
): Record<string, string[]> {
  return Object.fromEntries(
    Object.entries(flattened).filter(
      (entry): entry is [string, string[]] => entry[1] !== undefined,
    ),
  );
}

// Public intake responses must stay user-safe: no table names, stack
// traces, provider errors, or hints about *why* the portal or a submission
// was rejected (AC3). Mirrors src/app/api/request-access/route.ts's exact
// response shape (not architecture.md's more formal ApiResponse<T> shape,
// which that existing precedent doesn't actually follow either - matching
// the real precedent takes priority over the doc here, flagged in this
// story's Dev Agent Record).
type PublicAdmissionsResponse =
  | { ok: true; message: string; prospectId: string }
  | {
      ok: false;
      error: {
        code: string;
        message: string;
        fieldErrors?: Record<string, string[]>;
      };
    };

const GENERIC_UNAVAILABLE_MESSAGE =
  "Admissions applications are not available for this school right now.";
const GENERIC_FAILURE_MESSAGE =
  "We could not submit this application right now. Please try again later.";
const SUCCESS_MESSAGE = "We received your application.";

function response(body: PublicAdmissionsResponse, init?: ResponseInit) {
  return NextResponse.json(body, init);
}

function getClientIp(request: Request) {
  return (
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    request.headers.get("x-real-ip") ||
    null
  );
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ tenantSlug: string; periodSlug: string }> },
) {
  const { tenantSlug, periodSlug } = await params;

  const portal = await resolvePublicAdmissionPeriodPortal({
    tenantSlug,
    periodSlug,
  });
  if (!portal.ok) {
    // Same generic message and 404 status regardless of whether the tenant
    // doesn't exist, is suspended, or has the admissions module disabled -
    // AC3 requires these are indistinguishable to the caller.
    return response(
      {
        ok: false,
        error: { code: "NOT_FOUND", message: GENERIC_UNAVAILABLE_MESSAGE },
      },
      { status: 404 },
    );
  }

  // Reject an oversized body before buffering it - the per-file 5MB Storage
  // limit only rejects a file after the entire multipart body has already
  // been received. Only enforced when the header is present (a request
  // missing Content-Length is not blocked here; formData() parsing and the
  // per-file Zod size check downstream remain the authoritative guards).
  const documentRequirementCount = portal.requirements.filter(
    (requirement) => requirement.kind === "document",
  ).length;
  const maxRequestBytes =
    documentRequirementCount * MAX_DOCUMENT_SIZE_BYTES +
    REQUEST_SIZE_OVERHEAD_BYTES;
  const contentLengthHeader = request.headers.get("content-length");
  if (contentLengthHeader && Number(contentLengthHeader) > maxRequestBytes) {
    return response(
      {
        ok: false,
        error: {
          code: "VALIDATION_ERROR",
          message: "Check the form and try again.",
        },
      },
      { status: 413 },
    );
  }

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return response(
      {
        ok: false,
        error: {
          code: "VALIDATION_ERROR",
          message: "Check the form and try again.",
        },
      },
      { status: 400 },
    );
  }

  const rawEntries = Object.fromEntries(formData.entries());
  const schema = buildPublicAdmissionsSubmissionSchema(portal.requirements);
  const parsed = schema.safeParse(rawEntries);

  if (!parsed.success) {
    return response(
      {
        ok: false,
        error: {
          code: "VALIDATION_ERROR",
          message: "Check the form and try again.",
          fieldErrors: toFieldErrors(parsed.error.flatten().fieldErrors),
        },
      },
      { status: 400 },
    );
  }

  const ipAddress = getClientIp(request);
  const userAgent = request.headers.get("user-agent");
  const email = (parsed.data as Record<string, unknown>).email as
    | string
    | undefined;
  const website = (parsed.data as Record<string, unknown>).website as string;

  const rateLimit = checkPublicAdmissionsRateLimit({
    tenantId: portal.tenant.id,
    ipAddress,
    email: email || `${tenantSlug}-${periodSlug}-no-email`,
    honeypotValue: website,
  });

  if (!rateLimit.ok) {
    return response(
      {
        ok: false,
        error: { code: "RATE_LIMITED", message: rateLimit.message },
      },
      { status: 429 },
    );
  }

  const sourceMetadata = {
    ...rateLimit.sourceMetadata,
    route: "/api/public-admissions",
    public_path: `/api/public-admissions/${tenantSlug}/${periodSlug}`,
    tenant_slug: tenantSlug,
    admission_period_id: portal.period.id,
    admission_period_slug: portal.period.slug,
    ip_source: ipAddress ? "request_header" : "unavailable",
    has_user_agent: Boolean(userAgent),
  };

  const data = parsed.data as Record<string, unknown>;
  const answers: { requirementId: string; value: string }[] = [];
  const documents: { requirementId: string; file: File }[] = [];

  for (const requirement of portal.requirements) {
    if (requirement.kind === "question") {
      const value = data[`answer_${requirement.id}`];
      if (typeof value === "string" && value.length > 0) {
        answers.push({ requirementId: requirement.id, value });
      }
    }
    if (requirement.kind === "document") {
      const file = data[`document_${requirement.id}`];
      if (file instanceof File && file.size > 0) {
        documents.push({ requirementId: requirement.id, file });
      }
    }
  }

  let created: { id: string };
  try {
    const stillAccepting = await assertPublicAdmissionPeriodStillAccepting({
      tenantId: portal.tenant.id,
      admissionPeriodId: portal.period.id,
    });

    if (!stillAccepting) {
      return response(
        {
          ok: false,
          error: { code: "NOT_FOUND", message: GENERIC_UNAVAILABLE_MESSAGE },
        },
        { status: 404 },
      );
    }

    created = await createPublicProspectSubmission({
      tenantId: portal.tenant.id,
      admissionPeriodId: portal.period.id,
      admissionPeriodSlug: portal.period.slug,
      firstName: data.firstName as string,
      lastName: data.lastName as string,
      email: email || undefined,
      phone: (data.phone as string) || undefined,
      dateOfBirth: (data.dateOfBirth as string) || undefined,
      sourceMetadata,
      guardian: {
        firstName: data.guardianFirstName as string,
        lastName: data.guardianLastName as string,
        relationshipLabel: data.guardianRelationship as string,
        email: (data.guardianEmail as string) || undefined,
        phone: (data.guardianPhone as string) || undefined,
      },
      answers,
      documents,
    });
  } catch {
    return response(
      {
        ok: false,
        error: { code: "SUBMISSION_FAILED", message: GENERIC_FAILURE_MESSAGE },
      },
      { status: 500 },
    );
  }

  // The prospect now genuinely exists - a failure past this point (e.g.
  // recordAuditEvent throwing rather than returning { ok: false }, which is
  // already tolerated below) must never turn into a false SUBMISSION_FAILED
  // response, or an applicant who actually succeeded could be prompted to
  // resubmit and create a duplicate prospect.
  try {
    const auditResult = await recordAuditEvent({
      targetTenantId: portal.tenant.id,
      // No human actor exists for a public submission - this asserts a
      // trusted server-side Route Handler context (not literal platform
      // authority) so the audit event can still carry the real tenant_id.
      // Resolved directly with the user (Open Question 5) rather than
      // silently picked.
      platformActor: { verifiedPlatformActor: true },
      action: AUDIT_ACTIONS.RECORDS_PROSPECT_CREATED,
      entityType: AUDIT_ENTITY_TYPES.PROSPECT,
      entityId: created.id,
      outcome: AUDIT_OUTCOMES.SUCCESS,
      moduleSlug: AUDIT_MODULE_SLUGS.ADMISSIONS,
      source: AUDIT_SOURCES.ROUTE_HANDLER,
      ipAddress: ipAddress ?? undefined,
      userAgent: userAgent ?? undefined,
      sourceMetadata,
      data: {
        admissionPeriodId: portal.period.id,
        admissionPeriodSlug: portal.period.slug,
        answerCount: answers.length,
        documentCount: documents.length,
      },
      critical: false,
    });

    if (!auditResult.ok) {
      console.warn(
        "Public admissions submission audit event could not be recorded.",
        {
          prospectId: created.id,
        },
      );
    }
  } catch {
    console.warn(
      "Public admissions submission audit event threw unexpectedly.",
      { prospectId: created.id },
    );
  }

  // Story 10.5: bills and (if the school has an active module + sufficient
  // credits) sends the "application received" confirmation. Swallows its
  // own errors internally (never throws) - same "nothing past prospect
  // creation may fail this response" posture as the audit event above.
  await triggerProspectApplicationConfirmation(portal.tenant.id, created.id);

  return response({
    ok: true,
    message: SUCCESS_MESSAGE,
    prospectId: created.id,
  });
}
