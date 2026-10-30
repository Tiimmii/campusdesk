export function getSafeRedirectPath(
  value: FormDataEntryValue | string | null | undefined,
  fallback = "/platform",
) {
  if (typeof value !== "string") {
    return fallback;
  }

  if (!value.startsWith("/") || value.startsWith("//")) {
    return fallback;
  }

  if (value.startsWith("/auth/callback") || value.startsWith("/sign-out")) {
    return fallback;
  }

  return value;
}

export function withRedirectParam(pathname: string, redirectTo?: string) {
  const safeRedirect = getSafeRedirectPath(redirectTo, "");
  if (!safeRedirect) {
    return pathname;
  }

  const params = new URLSearchParams({ next: safeRedirect });
  return `${pathname}?${params.toString()}`;
}
