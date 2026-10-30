import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";

const root = process.cwd();

function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

function read(relativePath) {
  return readFileSync(path.join(root, relativePath), "utf8");
}

function walk(dir) {
  if (!existsSync(dir)) {
    return [];
  }

  return readdirSync(dir).flatMap((entry) => {
    const fullPath = path.join(dir, entry);
    const stat = statSync(fullPath);

    return stat.isDirectory() ? walk(fullPath) : [fullPath];
  });
}

const requiredPaths = [
  "src/proxy.ts",
  "src/app/(auth)/sign-in/page.tsx",
  "src/app/(auth)/recovery/page.tsx",
  "src/app/(auth)/update-password/page.tsx",
  "src/app/(auth)/sign-out/route.ts",
  "src/app/auth/callback/page.tsx",
  "src/features/auth/actions.ts",
  "src/features/auth/schemas.ts",
  "src/lib/auth/current-user.ts",
  "src/lib/auth/current-profile.ts",
  "src/lib/auth/guards.ts",
  "src/lib/auth/redirects.ts",
  "src/lib/audit/auth-events.ts",
  "src/lib/errors/action-result.ts",
];

for (const requiredPath of requiredPaths) {
  assert(existsSync(path.join(root, requiredPath)), `Missing ${requiredPath}`);
}

const packageJson = JSON.parse(read("package.json"));
assert(packageJson.dependencies.zod, "S1.3 auth validation should use zod");

const signInPage = read("src/app/(auth)/sign-in/page.tsx");
assert(signInPage.includes("Email"), "Sign-in page should label email input");
assert(
  signInPage.includes("Password"),
  "Sign-in page should label password input",
);
assert(
  !/sign\s*up|create account|register/i.test(signInPage),
  "Sign-in page must not offer public signup",
);
const authErrorBanner = read(
  "src/features/auth/components/auth-error-banner.tsx",
);
assert(
  signInPage.includes("AuthErrorBanner") &&
    authErrorBanner.includes("Invalid email or password"),
  "Sign-in page should use generic auth failure text",
);

const recoveryPage = read("src/app/(auth)/recovery/page.tsx");
assert(
  recoveryPage.includes("Check your email"),
  "Recovery page should use generic recovery success text",
);
assert(
  !/account exists|not found|unknown user/i.test(recoveryPage),
  "Recovery page must not reveal account existence",
);

const actions = read("src/features/auth/actions.ts");
const appUrl = read("src/lib/auth/app-url.ts");
assert(
  actions.includes("signInWithPassword"),
  "Sign-in action must call Supabase Auth",
);
assert(
  actions.includes("resetPasswordForEmail"),
  "Recovery action must call resetPasswordForEmail",
);
assert(
  actions.includes("updateUser"),
  "Password update action must call updateUser",
);
assert(actions.includes("signOut"), "Sign-out action must call signOut");
assert(
  appUrl.includes("NEXT_PUBLIC_APP_URL") || appUrl.includes("APP_URL"),
  "Recovery redirect should use a configured app URL",
);
assert(
  !actions.includes("headers()") && !appUrl.includes("headers()"),
  "Recovery redirect must not be derived from request headers",
);
assert(
  !actions.includes('get("origin")'),
  "Recovery redirect must not trust Origin headers",
);
assert(
  !actions.includes('get("host")'),
  "Recovery redirect must not trust Host headers",
);
assert(
  actions.includes("signInSchema.safeParse"),
  "Sign-in action should use Zod validation",
);
assert(
  actions.includes("recoverySchema.safeParse"),
  "Recovery action should use Zod validation",
);
assert(
  actions.includes("passwordUpdateSchema.safeParse"),
  "Password update action should use Zod validation",
);
assert(
  !/password[^;\n]*console\.(log|warn|error)/i.test(actions),
  "Actions must not log passwords",
);

const callbackRoute = read("src/app/auth/callback/page.tsx");
assert(
  callbackRoute.includes("exchangeCodeForSession") &&
    callbackRoute.includes("setSession"),
  // Supabase Auth's /auth/v1/verify issues invite/recovery results as a URL
  // hash fragment (access_token/refresh_token or error/error_code), never
  // a `code` query param - a server-side Route Handler can never read that,
  // so this must be a client component reading window.location.hash. The
  // `code`/exchangeCodeForSession branch is kept only for a hypothetical
  // future OAuth provider using the browser client's own PKCE flow.
  "Auth callback must handle both hash-fragment tokens (invite/recovery links) and a code exchange",
);
assert(
  callbackRoute.includes("getSafeRedirectPath"),
  "Auth callback must sanitize redirect targets",
);

const redirects = read("src/lib/auth/redirects.ts");
assert(
  redirects.includes("getSafeRedirectPath"),
  "Missing safe redirect helper",
);
assert(
  redirects.includes('startsWith("/")'),
  "Redirect helper should only allow relative paths",
);
assert(
  redirects.includes('startsWith("//")'),
  "Redirect helper should reject protocol-relative URLs",
);

const currentProfile = read("src/lib/auth/current-profile.ts");
assert(
  currentProfile.includes("user_profiles"),
  "Profile helper must read user_profiles",
);
assert(
  currentProfile.includes("auth_user_id"),
  "Profile helper must match auth_user_id",
);
assert(
  currentProfile.includes("memberships"),
  "Actor resolver should load memberships",
);
assert(
  currentProfile.includes("role_templates"),
  "Actor resolver should load role templates",
);
assert(
  currentProfile.includes("role_template_permissions"),
  "Actor resolver should load permissions",
);
assert(
  !currentProfile.includes(".insert("),
  "Profile helper must not create profiles automatically",
);

const guards = read("src/lib/auth/guards.ts");
assert(
  guards.includes("redirect("),
  "Guards should redirect unauthenticated users safely",
);
assert(guards.includes("/sign-in"), "Guards should redirect to sign-in");
assert(
  !guards.includes("requirePermission"),
  "S1.3 must not implement requirePermission",
);

const authAudit = read("src/lib/audit/auth-events.ts");
assert(
  authAudit.includes('import "server-only";'),
  "Auth audit writer must be server-only",
);
assert(
  authAudit.includes("recordAuditEvent"),
  "Auth audit writer must delegate to the shared audit helper",
);
assert(
  !authAudit.includes("targetTenantId"),
  "Auth-only audit events should not infer tenant",
);
assert(
  !/password\s*:|refresh_token|access_token|service_role/i.test(authAudit),
  "Auth audit writer must not log secrets or tokens",
);

const proxy = read("src/proxy.ts");
assert(
  proxy.includes("createServerClient"),
  "Proxy should use Supabase SSR createServerClient",
);
assert(proxy.includes("getAll()"), "Proxy should read cookies");
assert(proxy.includes("setAll"), "Proxy should write refreshed cookies");

const forbiddenPaths = [
  "src/app/(auth)/sign-up/page.tsx",
  "src/app/(auth)/signup/page.tsx",
  "src/app/sign-up/page.tsx",
  "src/app/signup/page.tsx",
];

for (const forbiddenPath of forbiddenPaths) {
  assert(
    !existsSync(path.join(root, forbiddenPath)),
    `Out-of-scope path exists: ${forbiddenPath}`,
  );
}

const srcFiles = walk(path.join(root, "src")).filter((file) =>
  /\.(ts|tsx)$/.test(file),
);
for (const file of srcFiles) {
  const source = readFileSync(file, "utf8");
  const relative = path.relative(root, file);
  const importsServiceRole =
    source.includes("@/lib/supabase/service-role") ||
    source.includes("./service-role") ||
    source.includes("../service-role");

  if (
    importsServiceRole &&
    !relative.startsWith("src/lib/audit/") &&
    relative !== "src/features/access-requests/service.ts"
  ) {
    assert(
      !source.trimStart().startsWith('"use client"'),
      `Client file imports service role: ${relative}`,
    );
    assert(
      !source.trimStart().startsWith("'use client'"),
      `Client file imports service role: ${relative}`,
    );
  }
}

console.log("Auth foundation verified.");
