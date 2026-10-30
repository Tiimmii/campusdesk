// S17-2 (Epic 13, Story 13.2), Task 4: bulk student ID card PDF generation
// (AC3), reusing architecture.md's "dynamic PDF/image generation" Supabase
// Edge Function category. A general-purpose Records capability (bulk
// printing cards for a class/cohort), not attendance-specific - lives in
// its own function rather than folded into attendance-intake.
//
// Envelope/routing shape copied verbatim from supabase/functions/paystack/
// index.ts, same as attendance-intake. This function's own job is pure
// rendering: the calling Server Action (src/features/records/
// id-card-actions.ts) already ensured every studentId has a qr_token
// (issue_or_rotate_student_qr_tokens_batch) before invoking this.
// Trust boundary: the caller's own claimed tenantId/studentIds are never
// taken at face value - the student read below goes through
// get_students_for_id_cards, a security-definer RPC that forwards and
// revalidates the caller's own records.student.manage (Code review fix -
// the original version read via a plain RLS-gated `.read`-only select,
// which meant any caller holding records.student.read but not .manage
// could call this function directly and read another student's live
// qr_token, bypassing the Server Action's own .manage gate entirely). A
// student outside the caller's tenant/scope/permission simply doesn't
// come back, and a row-count mismatch (after deduping the request) is
// treated as a hard failure rather than silently printing a partial
// batch.

import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2";
import QRCode from "npm:qrcode@1.5.4";
import { PDFDocument, PDFImage, StandardFonts, rgb } from "npm:pdf-lib@1.17.1";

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

function jsonResponse<T>(body: ApiResponse<T>, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

type StudentRow = {
  id: string;
  first_name: string;
  last_name: string;
  admission_number: string | null;
  qr_token: string | null;
  photo_path: string | null;
};

// Maps get_students_for_id_cards' own raised STUDENT_RECORD_* error codes
// (000169) into this function's ID_CARDS_* envelope - mirroring
// attendance-intake's rpcErrorCode, but this RPC's codes are specific
// enough to map individually rather than pass through as-is.
function studentsRpcErrorCode(message: string): string {
  if (message.includes("STUDENT_RECORD_TENANT_NOT_FOUND")) {
    return "ID_CARDS_TENANT_NOT_FOUND";
  }
  if (message.includes("STUDENT_RECORD_TENANT_SUSPENDED")) {
    return "ID_CARDS_TENANT_SUSPENDED";
  }
  if (message.includes("STUDENT_RECORD_TENANT_NOT_ACTIVE")) {
    return "ID_CARDS_TENANT_NOT_ACTIVE";
  }
  if (message.includes("STUDENT_RECORD_MODULE_DISABLED")) {
    return "ID_CARDS_MODULE_DISABLED";
  }
  if (
    message.includes("STUDENT_RECORD_FORBIDDEN") ||
    message.includes("STUDENT_RECORD_PROFILE_REQUIRED")
  ) {
    return "ID_CARDS_FORBIDDEN";
  }
  return "ID_CARDS_STUDENTS_LOOKUP_FAILED";
}

// Card layout: student name/admission number at the top, photo bottom-left
// and QR bottom-right (same size, side by side) - a card with only a QR
// code is not very useful to the humans checking it, only to a scanner.
// Still deliberately minimal otherwise (Subtask 4.4) - no branding/logo
// work here, that's design polish out of this story's scope.
const CARD_WIDTH = 280;
const CARD_HEIGHT = 180;
const PHOTO_SIZE = 90;
const QR_SIZE = 90;

// Downloads a student's photo (if any) through the caller's own forwarded
// JWT - the same student_photos storage RLS (000170) that gated
// get_students_for_id_cards' own read already applies, so this is not a
// separate trust boundary. Returns null (never throws) on a missing
// photo_path, a download failure, or an unrecognized extension - a broken
// photo must degrade to "no photo," not fail the whole batch.
async function embedStudentPhoto(
  supabase: SupabaseClient,
  pdfDoc: PDFDocument,
  student: StudentRow,
): Promise<PDFImage | null> {
  if (!student.photo_path) return null;

  const { data, error } = await supabase.storage
    .from("student-photos")
    .download(student.photo_path);
  if (error || !data) return null;

  const bytes = new Uint8Array(await data.arrayBuffer());
  const isJpeg = /\.jpe?g$/i.test(student.photo_path);

  try {
    return isJpeg
      ? await pdfDoc.embedJpg(bytes)
      : await pdfDoc.embedPng(bytes);
  } catch {
    return null;
  }
}

async function generateBatch(
  requestId: string,
  authHeader: string | null,
  tenantId: unknown,
  tenantSlug: unknown,
  studentIds: unknown,
): Promise<ApiResponse<{ pdfBase64: string; cardCount: number }>> {
  if (
    typeof tenantId !== "string" ||
    typeof tenantSlug !== "string" ||
    !Array.isArray(studentIds) ||
    studentIds.length === 0 ||
    !studentIds.every((id) => typeof id === "string")
  ) {
    return fail(
      "ID_CARDS_INVALID_REQUEST",
      "tenantId, tenantSlug, and a non-empty studentIds array are required.",
      requestId,
    );
  }

  if (!authHeader) {
    return fail("ID_CARDS_FORBIDDEN", "Authentication is required.", requestId);
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  if (!supabaseUrl || !anonKey) {
    throw new Error("SUPABASE_URL/SUPABASE_ANON_KEY are not configured");
  }

  // Forwards the caller's own JWT so get_students_for_id_cards' internal
  // auth.uid() resolves to the actual calling user - same
  // forward-and-revalidate shape as attendance-intake/record_qr_attendance.
  const supabase = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: authHeader } },
  });

  // Dedupe before comparing counts - a duplicate id in the request must
  // not be mistaken for a student not found/out of scope.
  const uniqueStudentIds = Array.from(new Set(studentIds));

  const { data: students, error } = await supabase.rpc(
    "get_students_for_id_cards",
    {
      p_tenant_id: tenantId,
      p_tenant_slug: tenantSlug,
      p_student_ids: uniqueStudentIds,
    },
  );

  if (error) {
    return fail(studentsRpcErrorCode(error.message), error.message, requestId);
  }

  const rows = (students ?? []) as StudentRow[];
  if (rows.length !== uniqueStudentIds.length) {
    return fail(
      "ID_CARDS_FORBIDDEN",
      "One or more selected students could not be found in your scope.",
      requestId,
    );
  }

  const missingToken = rows.find((row) => !row.qr_token);
  if (missingToken) {
    return fail(
      "ID_CARDS_TOKEN_MISSING",
      `${missingToken.first_name} ${missingToken.last_name} has no QR code issued yet.`,
      requestId,
    );
  }

  const pdfDoc = await PDFDocument.create();
  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const boldFont = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  for (const student of rows) {
    const qrDataUrl = await QRCode.toDataURL(student.qr_token as string, {
      margin: 1,
      width: QR_SIZE,
    });
    const qrPngBytes = Uint8Array.from(
      atob(qrDataUrl.split(",")[1]),
      (c) => c.charCodeAt(0),
    );
    const qrImage = await pdfDoc.embedPng(qrPngBytes);

    // A missing or unreadable photo degrades to no image on the card
    // (matching this codebase's own "broken/absent asset never blocks
    // rendering the rest of the surface" convention, e.g. branding's
    // logoUrl) - it must never fail the whole batch print.
    const photoImage = await embedStudentPhoto(supabase, pdfDoc, student);

    const page = pdfDoc.addPage([CARD_WIDTH, CARD_HEIGHT]);

    page.drawText(`${student.first_name} ${student.last_name}`, {
      x: 12,
      y: CARD_HEIGHT - 24,
      size: 13,
      font: boldFont,
      color: rgb(0, 0, 0),
    });
    page.drawText(student.admission_number ?? "", {
      x: 12,
      y: CARD_HEIGHT - 40,
      size: 9,
      font,
      color: rgb(0.3, 0.3, 0.3),
    });

    if (photoImage) {
      page.drawImage(photoImage, {
        x: 12,
        y: 12,
        width: PHOTO_SIZE,
        height: PHOTO_SIZE,
      });
    } else {
      // Neutral placeholder so every card keeps the same layout whether
      // or not a photo has been uploaded yet.
      page.drawRectangle({
        x: 12,
        y: 12,
        width: PHOTO_SIZE,
        height: PHOTO_SIZE,
        borderColor: rgb(0.7, 0.7, 0.7),
        borderWidth: 1,
        color: rgb(0.92, 0.92, 0.92),
      });
    }

    page.drawImage(qrImage, {
      x: CARD_WIDTH - QR_SIZE - 12,
      y: 12,
      width: QR_SIZE,
      height: QR_SIZE,
    });
  }

  const pdfBytes = await pdfDoc.save();
  let binary = "";
  for (const byte of pdfBytes) {
    binary += String.fromCharCode(byte);
  }
  const pdfBase64 = btoa(binary);

  return ok({ pdfBase64, cardCount: rows.length }, requestId);
}

Deno.serve(async (req: Request) => {
  const requestId = crypto.randomUUID();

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
    switch (body.action) {
      case "generate-batch": {
        const result = await generateBatch(
          requestId,
          req.headers.get("Authorization"),
          body.tenantId,
          body.tenantSlug,
          body.studentIds,
        );
        return jsonResponse(result, 200);
      }
      default:
        return jsonResponse(
          fail("UNKNOWN_ACTION", `Unknown action: ${String(body.action)}`, requestId),
          400,
        );
    }
  } catch (error) {
    console.error(`[id-cards:${requestId}]`, error);
    return jsonResponse(
      fail("INTERNAL_ERROR", "Something went wrong generating the ID cards.", requestId),
      500,
    );
  }
});
