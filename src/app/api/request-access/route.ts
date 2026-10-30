import { NextResponse } from "next/server";

import { recordAuditEvent } from "@/lib/audit/record-event";
import {
  AUDIT_ACTIONS,
  AUDIT_ENTITY_TYPES,
  AUDIT_MODULE_SLUGS,
  AUDIT_OUTCOMES,
  AUDIT_SOURCES,
} from "@/lib/audit/events";
import { checkRequestAccessRateLimit } from "@/features/access-requests/rate-limit";
import { createAccessRequest } from "@/features/access-requests/service";
import {
  requestAccessSchema,
  type RequestAccessResponse,
} from "@/features/access-requests/schemas";

const GENERIC_FAILURE_MESSAGE =
  "We could not accept this request right now. Please try again later.";
const SUCCESS_MESSAGE =
  "We received your request. The Platform team will review it and follow up.";

// Public intake responses must stay user-safe: no table names, stack traces, or provider errors.
function response(body: RequestAccessResponse, init?: ResponseInit) {
  return NextResponse.json(body, init);
}

function getClientIp(request: Request) {
  return (
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    request.headers.get("x-real-ip") ||
    null
  );
}

function validationErrors(error: {
  flatten: () => { fieldErrors: Record<string, string[]> };
}) {
  return error.flatten().fieldErrors;
}

export async function POST(request: Request) {
  let payload: unknown;

  try {
    payload = await request.json();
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

  const parsed = requestAccessSchema.safeParse(payload);

  if (!parsed.success) {
    return response(
      {
        ok: false,
        error: {
          code: "VALIDATION_ERROR",
          message: "Check the form and try again.",
          fieldErrors: validationErrors(parsed.error),
        },
      },
      { status: 400 },
    );
  }

  const ipAddress = getClientIp(request);
  const userAgent = request.headers.get("user-agent");
  const rateLimit = checkRequestAccessRateLimit({
    ipAddress,
    payload: parsed.data,
  });

  if (!rateLimit.ok) {
    return response(
      {
        ok: false,
        error: {
          code: "RATE_LIMITED",
          message: rateLimit.message,
        },
      },
      { status: 429 },
    );
  }

  const sourceMetadata = {
    route: "/api/request-access",
    ip_source: ipAddress ? "request_header" : "unavailable",
    has_user_agent: Boolean(userAgent),
    module_count: parsed.data.modulesOfInterest.length,
    ...rateLimit.sourceMetadata,
  };

  try {
    const created = await createAccessRequest({
      ...parsed.data,
      sourceMetadata,
    });

    const auditResult = await recordAuditEvent({
      action: AUDIT_ACTIONS.ACCESS_REQUEST_SUBMITTED,
      entityType: AUDIT_ENTITY_TYPES.ACCESS_REQUEST,
      entityId: created.id,
      outcome: AUDIT_OUTCOMES.PENDING,
      moduleSlug: AUDIT_MODULE_SLUGS.PLATFORM,
      source: AUDIT_SOURCES.ROUTE_HANDLER,
      ipAddress: ipAddress ?? undefined,
      userAgent: userAgent ?? undefined,
      sourceMetadata,
      data: {
        schoolName: parsed.data.schoolName,
        contactEmail: parsed.data.email,
        schoolType: parsed.data.schoolType,
        estimatedStudentCount: parsed.data.estimatedStudentCount,
        modulesOfInterest: parsed.data.modulesOfInterest,
      },
      critical: false,
    });

    if (!auditResult.ok) {
      console.warn("Request access audit event could not be recorded.", {
        requestId: created.id,
      });
    }

    return response({
      ok: true,
      message: SUCCESS_MESSAGE,
      requestId: created.id,
    });
  } catch {
    return response(
      {
        ok: false,
        error: {
          code: "REQUEST_FAILED",
          message: GENERIC_FAILURE_MESSAGE,
        },
      },
      { status: 500 },
    );
  }
}
