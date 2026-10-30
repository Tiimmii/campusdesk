// S17-3 (Epic 13, Story 13.3): self-matching hardware device attendance.
//
// A standalone device (already resolves identity locally - no biometric
// data reaches this platform in this path at all, architecture.md SS5.4)
// has no Supabase session at all, so this cannot reuse attendance-intake's
// verify_jwt=true/JWT-forwarding shape (13.2). Same fix as paystack-webhook
// (Scope Decision 3): a brand-new, separate function, verify_jwt=false
// (config.toml), authenticated purely via the device's own two-part
// {publicId}.{secret} credential (Scope Decision 4) - not a Supabase JWT,
// not an HMAC signature (there's no shared platform-wide secret the way
// Paystack has one; every device has its own).
//
// Unlike paystack-webhook, this function's caller is OUR OWN vendor-
// agnostic intake contract (architecture.md's own framing), not a
// third-party service with a fixed webhook format we must match - so this
// still returns the same ApiResponse envelope every other Edge Function in
// this codebase uses, copied verbatim from supabase/functions/paystack/
// index.ts, rather than paystack-webhook's plain-text "ok" convention.
//
// No `action` router - unlike attendance-intake/id-cards, a device does
// exactly one thing (record a resolved-identity check-in event), so there
// is nothing to dispatch on.
//
// Uses the SERVICE-ROLE client (Scope Decision 3/Subtask 2.5) - there is no
// user JWT to forward, and record_device_attendance is granted to
// service_role only, not authenticated, so no ordinary logged-in user can
// call it directly with a guessed device key.
//
// Code review fixes: (1) unlike attendance-intake/id-cards (both called
// server-to-server via supabase.functions.invoke(), which only reads
// `data` on a 2xx response), this endpoint is hit directly by real
// hardware/firmware AND by the dev-only browser simulator - both need a
// real HTTP status to branch on, not an always-200 envelope, and the
// browser caller specifically needs CORS headers/an OPTIONS response,
// which this function previously had neither of. (2) an error whose
// message doesn't match a known ATTENDANCE_* code (e.g. a raw Postgres
// type-cast failure from a malformed eventTimestamp) used to forward the
// raw Postgres error text verbatim to this fully unauthenticated
// endpoint - now validated before it can reach Postgres, and any
// still-unrecognized error returns a generic safe message instead of the
// raw one.

import { createClient } from "npm:@supabase/supabase-js@2";

type ApiResponse<T> =
  | { ok: true; data: T; message?: string; requestId: string }
  | {
      ok: false;
      error: { code: string; message: string; details?: unknown };
      requestId: string;
    };

function ok<T>(data: T, requestId: string): ApiResponse<T> {
  return { ok: true, data, requestId };
}

function fail(
  code: string,
  message: string,
  requestId: string,
  details?: unknown,
): ApiResponse<never> {
  return { ok: false, error: { code, message, details }, requestId };
}

// This is the first Edge Function actually fetch()-ed directly from
// browser code (the dev-only simulator) rather than invoked server-to-
// server via supabase.functions.invoke() - real hardware doesn't send a
// browser Origin header at all, but the simulator does, and its request
// (a custom apikey header + JSON body) forces a CORS preflight.
const CORS_HEADERS: Record<string, string> = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "POST, OPTIONS",
  "access-control-allow-headers": "authorization, apikey, content-type",
};

// Business-logic rejections get a real HTTP status so hardware/firmware
// that branches on status (not JSON body parsing) can tell success from
// rejection. Transport-level failures (bad JSON, wrong method, unexpected
// exception) already get their own distinct status elsewhere.
function statusForErrorCode(code: string): number {
  if (code === "ATTENDANCE_DEVICE_KEY_INVALID" || code === "ATTENDANCE_DEVICE_REVOKED") {
    return 401;
  }
  if (code === "ATTENDANCE_DEVICE_INVALID_REQUEST") {
    return 400;
  }
  return 422;
}

function jsonResponse<T>(body: ApiResponse<T>, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...CORS_HEADERS },
  });
}

function getServiceRoleClient() {
  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !serviceRoleKey) {
    throw new Error("SUPABASE_URL/SUPABASE_SERVICE_ROLE_KEY are not configured");
  }
  return createClient(supabaseUrl, serviceRoleKey);
}

type RecordDeviceAttendanceRow = {
  attendance_session_id: string;
  student_id: string;
  student_first_name: string;
  student_last_name: string;
  already_recorded: boolean;
};

type RecordDeviceAttendanceResult = {
  attendanceSessionId: string;
  studentId: string;
  studentFirstName: string;
  studentLastName: string;
  alreadyRecorded: boolean;
};

// Extracts record_device_attendance's own raised error code from a
// Postgres error message. Returns null (not a fallback code) when the
// message doesn't match a known ATTENDANCE_* code, so the caller can
// distinguish "our own intentional exception" (safe to forward as-is -
// these messages are just the bare code, nothing else) from "an
// unexpected Postgres error" (never safe to forward raw to this
// fully unauthenticated endpoint).
function rpcErrorCode(message: string): string | null {
  const match = message.match(/ATTENDANCE_[A-Z_]+/);
  return match ? match[0] : null;
}

async function recordDeviceScan(
  requestId: string,
  deviceKey: unknown,
  qrToken: unknown,
  eventTimestamp: unknown,
): Promise<ApiResponse<RecordDeviceAttendanceResult>> {
  if (
    typeof deviceKey !== "string" ||
    typeof qrToken !== "string" ||
    typeof eventTimestamp !== "string" ||
    Number.isNaN(Date.parse(eventTimestamp))
  ) {
    return fail(
      "ATTENDANCE_DEVICE_INVALID_REQUEST",
      "deviceKey, qrToken, and a valid eventTimestamp are required.",
      requestId,
    );
  }

  const supabase = getServiceRoleClient();

  const { data, error } = await supabase
    .rpc("record_device_attendance", {
      p_device_key: deviceKey,
      p_qr_token: qrToken,
      p_event_timestamp: eventTimestamp,
    })
    .single<RecordDeviceAttendanceRow>();

  if (error || !data) {
    const message = error?.message ?? "Unknown error.";
    const code = rpcErrorCode(message);
    if (code) {
      return fail(code, message, requestId);
    }
    return fail(
      "ATTENDANCE_DEVICE_SCAN_FAILED",
      "This scan could not be recorded.",
      requestId,
    );
  }

  return ok(
    {
      attendanceSessionId: data.attendance_session_id,
      studentId: data.student_id,
      studentFirstName: data.student_first_name,
      studentLastName: data.student_last_name,
      alreadyRecorded: data.already_recorded,
    },
    requestId,
  );
}

Deno.serve(async (req: Request) => {
  const requestId = crypto.randomUUID();

  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }

  if (req.method !== "POST") {
    return jsonResponse(fail("METHOD_NOT_ALLOWED", "Use POST.", requestId), 405);
  }

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return jsonResponse(
      fail("INVALID_JSON", "Request body must be valid JSON.", requestId),
      400,
    );
  }

  try {
    const result = await recordDeviceScan(
      requestId,
      body.deviceKey,
      body.qrToken,
      body.eventTimestamp,
    );
    const status = result.ok ? 200 : statusForErrorCode(result.error.code);
    return jsonResponse(result, status);
  } catch (error) {
    console.error(`[attendance-device-intake:${requestId}]`, error);
    return jsonResponse(
      fail("INTERNAL_ERROR", "Something went wrong recording attendance.", requestId),
      500,
    );
  }
});
