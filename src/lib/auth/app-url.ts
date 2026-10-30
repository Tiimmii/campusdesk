import "server-only";

const LOCAL_APP_URL = "http://localhost:3000";

export function getCanonicalAppUrl() {
  for (const configuredUrl of [
    process.env.NEXT_PUBLIC_APP_URL,
    process.env.APP_URL,
  ]) {
    if (!configuredUrl) {
      continue;
    }

    try {
      const url = new URL(configuredUrl);
      if (url.protocol === "http:" || url.protocol === "https:") {
        return url.origin;
      }
    } catch {
      // Try the next configured canonical URL.
    }
  }

  if (process.env.NODE_ENV !== "production") {
    return LOCAL_APP_URL;
  }

  throw new Error("CANONICAL_APP_URL_REQUIRED");
}
