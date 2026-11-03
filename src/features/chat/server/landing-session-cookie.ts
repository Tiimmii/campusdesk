import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";

export const LANDING_COOKIE = "cd_chat";
export const LANDING_COOKIE_MAX_AGE = 60 * 60 * 24 * 30;

function sign(id: string, secret: string) {
  return createHmac("sha256", secret).update(id).digest("hex");
}

// The cookie is "<id>.<signature>". Only a valid signature is trusted, so a
// visitor cannot pick another visitor's id (AD-4).
export function readLandingSession(
  cookieHeader: string | null,
  secret: string,
): string | null {
  if (!cookieHeader) return null;
  const raw = cookieHeader
    .split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${LANDING_COOKIE}=`))
    ?.slice(LANDING_COOKIE.length + 1);
  if (!raw) return null;
  const [id, signature] = raw.split(".");
  if (!id || !signature) return null;
  const expected = Buffer.from(sign(id, secret));
  const given = Buffer.from(signature);
  if (expected.length !== given.length) return null;
  return timingSafeEqual(expected, given) ? id : null;
}

export function newLandingSession(secret: string) {
  const id = randomUUID();
  return { id, value: `${id}.${sign(id, secret)}` };
}

export function landingSetCookie(value: string, secure: boolean) {
  return [
    `${LANDING_COOKIE}=${value}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${LANDING_COOKIE_MAX_AGE}`,
    ...(secure ? ["Secure"] : []),
  ].join("; ");
}
