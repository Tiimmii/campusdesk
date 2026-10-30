export const AUTHORIZATION_ERROR_CODES = {
  UNAUTHENTICATED: "UNAUTHENTICATED",
  PROFILE_REQUIRED: "PROFILE_REQUIRED",
  TENANT_NOT_FOUND: "TENANT_NOT_FOUND",
  TENANT_ACCESS_DENIED: "TENANT_ACCESS_DENIED",
  TENANT_NOT_ACTIVE: "TENANT_NOT_ACTIVE",
  PERMISSION_DENIED: "PERMISSION_DENIED",
  MODULE_DISABLED: "MODULE_DISABLED",
  SCOPE_DENIED: "SCOPE_DENIED",
  AUDIT_WRITE_FAILED: "AUDIT_WRITE_FAILED",
  AUDIT_MODULE_NOT_FOUND: "AUDIT_MODULE_NOT_FOUND",
} as const;

export type AuthorizationErrorCode =
  (typeof AUTHORIZATION_ERROR_CODES)[keyof typeof AUTHORIZATION_ERROR_CODES];

export type ActionResult<T> =
  | { ok: true; data: T; message?: string }
  | {
      ok: false;
      error: {
        code: string | AuthorizationErrorCode;
        message: string;
        fieldErrors?: Record<string, string[]>;
        requestId?: string;
      };
    };

type FailOptions = {
  fieldErrors?: Record<string, string[]>;
  requestId?: string;
};

export function ok<T>(data: T, message?: string): ActionResult<T> {
  return { ok: true, data, message };
}

export function fail(
  code: string | AuthorizationErrorCode,
  message: string,
  options: FailOptions = {},
): ActionResult<never> {
  return {
    ok: false,
    error: {
      code,
      message,
      fieldErrors: options.fieldErrors,
      requestId: options.requestId,
    },
  };
}

// Attaches the raw RPC/Postgres error behind a mapped, user-facing result -
// server-side console.error always (visible in the dev server's terminal
// output), and appended to the user-facing message only outside production
// (visible in the toast that already renders `state.error.message`
// everywhere in this app). Mapped errors already carry a specific, useful
// message (e.g. "Enter a valid amount"); this only makes the *unmapped*
// fallback case ("could not be saved") actionable in development instead of
// requiring a trip to the Supabase dashboard's Postgres logs to see what
// actually failed.
export function attachDebugDetail<T>(
  result: ActionResult<T>,
  rawMessage: string,
): ActionResult<T> {
  if (result.ok) return result;
  console.error(`[action:${result.error.code}] ${rawMessage}`);
  if (process.env.NODE_ENV === "production") return result;
  return {
    ...result,
    error: {
      ...result.error,
      message: `${result.error.message} (dev: ${rawMessage})`,
    },
  };
}
