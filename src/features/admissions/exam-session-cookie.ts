import "server-only";

import { cookies } from "next/headers";

// Mirrors examinations/assessment-session-cookie.ts's exact mechanism (the
// session_key itself is the secret - a high-entropy random UUID - so a
// plain httpOnly/secure/SameSite=Lax cookie is sufficient, no client-side
// encryption needed) but under a distinctly prefixed cookie name
// (admissions_exam_session_, not exam_session_) so a prospect's exam
// session and a student's assessment session never collide in the same
// browser, even against the same tenant. One cookie per admissions exam,
// keyed by admissionsExamId - same reasoning as the student pipeline: a
// prospect could plausibly have more than one in-progress exam (a package
// assigns one access code per exam) without collision.
function cookieName(admissionsExamId: string) {
  return `admissions_exam_session_${admissionsExamId}`;
}

const COOKIE_MAX_AGE_SECONDS = 60 * 60 * 6; // 6 hours - generously above any realistic exam duration.

export async function setAdmissionsExamSessionCookie(
  admissionsExamId: string,
  sessionKey: string,
) {
  const cookieStore = await cookies();
  cookieStore.set(cookieName(admissionsExamId), sessionKey, {
    httpOnly: true,
    secure: true,
    sameSite: "lax",
    path: "/",
    maxAge: COOKIE_MAX_AGE_SECONDS,
  });
}

export async function readAdmissionsExamSessionCookie(
  admissionsExamId: string,
): Promise<string | null> {
  const cookieStore = await cookies();
  return cookieStore.get(cookieName(admissionsExamId))?.value ?? null;
}
