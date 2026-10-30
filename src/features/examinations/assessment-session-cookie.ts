import "server-only";

import { cookies } from "next/headers";

// New pattern in this codebase (no existing cookie utility to extend) -
// the session_key itself is the secret (a high-entropy random UUID), so a
// plain httpOnly/secure/SameSite=Lax cookie is sufficient; do not add
// client-side encryption, that solves a problem that doesn't exist here
// (Resolved Decision 1, s11-3 story). One cookie per assessment, keyed by
// assessmentId, so a participant can plausibly have more than one
// in-progress session across different assessments without collision.
function cookieName(assessmentId: string) {
  return `exam_session_${assessmentId}`;
}

const COOKIE_MAX_AGE_SECONDS = 60 * 60 * 6; // 6 hours - generously above any realistic assessment duration.

export async function setAssessmentSessionCookie(
  assessmentId: string,
  sessionKey: string,
) {
  const cookieStore = await cookies();
  cookieStore.set(cookieName(assessmentId), sessionKey, {
    httpOnly: true,
    secure: true,
    sameSite: "lax",
    path: "/",
    maxAge: COOKIE_MAX_AGE_SECONDS,
  });
}

export async function readAssessmentSessionCookie(
  assessmentId: string,
): Promise<string | null> {
  const cookieStore = await cookies();
  return cookieStore.get(cookieName(assessmentId))?.value ?? null;
}
