import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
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

const requiredPaths = [
  "src/lib/inngest/client.ts",
  "src/lib/inngest/events.ts",
  "src/lib/inngest/functions/internal-smoke-test.ts",
  "src/app/api/inngest/route.ts",
  "src/lib/email/resend.ts",
  "src/lib/email/nodemailer.ts",
  "src/lib/email/templates/base.tsx",
];

for (const requiredPath of requiredPaths) {
  assert(existsSync(path.join(root, requiredPath)), `Missing ${requiredPath}`);
}

// package.json must declare the five new dependencies this story adds -
// pre-approved by architecture.md's own long-standing Inngest/Resend
// prescription, not an unplanned dependency.
const packageJson = JSON.parse(read("package.json"));
for (const dependency of [
  "inngest",
  "resend",
  "nodemailer",
  "@react-email/components",
  "@react-email/render",
]) {
  assert(
    Boolean(packageJson.dependencies?.[dependency]),
    `package.json must declare a dependency on ${dependency}`,
  );
}
assert(
  Boolean(packageJson.devDependencies?.["@types/nodemailer"]),
  "package.json must declare @types/nodemailer as a dev dependency",
);

const resendModule = read("src/lib/email/resend.ts");
const nodemailerModule = read("src/lib/email/nodemailer.ts");
const inngestClient = read("src/lib/inngest/client.ts");
const inngestRoute = read("src/app/api/inngest/route.ts");
const smokeTestFunction = read(
  "src/lib/inngest/functions/internal-smoke-test.ts",
);

// sendEmail() must genuinely branch on environment rather than always using
// one provider - the whole point of this story. AC2 explicitly requires an
// EMAIL_PROVIDER=resend override in addition to NODE_ENV=production, and
// ambiguous environments (test, unset, staging without the override) must
// default to the dev/Nodemailer path, not silently attempt Resend.
assert(
  resendModule.includes('EMAIL_PROVIDER === "resend"') &&
    resendModule.includes('NODE_ENV === "production"'),
  "sendEmail() must honor both an EMAIL_PROVIDER=resend override and NODE_ENV=production, per AC2",
);
assert(
  resendModule.includes("sendDevEmail") &&
    resendModule.includes("resend.emails.send"),
  "sendEmail() must call both the dev (Nodemailer) and non-dev (Resend) paths depending on environment",
);
assert(
  resendModule.includes("NonRetriableError"),
  "Permanent configuration errors (missing env vars) must use NonRetriableError so Inngest doesn't waste retries on an error retrying can never fix",
);

// Nodemailer's dev target must be Ethereal Email, not Supabase's local
// Mailpit (verified unreachable from the host) or any real SMTP provider
// with real credentials.
assert(
  nodemailerModule.includes("createTestAccount"),
  "Nodemailer dev transport must use Ethereal Email's createTestAccount(), not a real SMTP provider",
);
assert(
  nodemailerModule.includes("cachedTransporterPromise = null"),
  "getDevTransporter() must reset its cache on failure, or one transient Ethereal outage permanently breaks dev email for the rest of the process",
);
assert(
  !nodemailerModule.includes("smtp.gmail.com") &&
    !nodemailerModule.includes("smtp.zoho.com") &&
    !nodemailerModule.includes("GMAIL_USER") &&
    !nodemailerModule.includes("GMAIL_APP_PASSWORD"),
  "Must not copy the reference project's real Gmail/Zoho credential pattern for local dev email",
);

// Inngest client must exist and be reused by the route handler and the one
// permitted internal smoke-test function - not reinvented per file.
assert(
  inngestClient.includes("new Inngest("),
  "src/lib/inngest/client.ts must construct the shared Inngest client",
);
assert(
  inngestRoute.includes("@/lib/inngest/client") &&
    inngestRoute.includes("serve("),
  "The Inngest Route Handler must reuse the shared client and call serve()",
);
assert(
  smokeTestFunction.includes("@/lib/inngest/client"),
  "The smoke-test function must reuse the shared Inngest client",
);

// The smoke-test function must be clearly marked as internal-only, and no
// product Server Action should trigger it.
assert(
  smokeTestFunction.includes("internal.email-pipeline-smoke-test") &&
    /internal[- ]only/i.test(smokeTestFunction),
  "The smoke-test function must be clearly documented as internal-only",
);

// buildEventEnvelope() must be genuinely exercised, not dead code - the
// smoke-test's own sender (triggerInternalSmokeTest) must build its payload
// through the shared helper, and the receiving function must read it back
// through the same InngestEventEnvelope type, so a shape mismatch between
// sender and receiver is a compile-time error.
assert(
  smokeTestFunction.includes("buildEventEnvelope") &&
    smokeTestFunction.includes("InngestEventEnvelope"),
  "The smoke-test function's sender/receiver pair must use buildEventEnvelope()/InngestEventEnvelope, not a hand-rolled payload shape",
);

// INNGEST_DEV must never be able to silently run in production, since it
// disables Inngest's own signature verification.
assert(
  inngestClient.includes('NODE_ENV === "production"') &&
    inngestClient.includes("INNGEST_DEV"),
  "src/lib/inngest/client.ts must refuse to start if INNGEST_DEV is set in production",
);

const srcFiles = [];
function walk(dir) {
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    const stat = statSync(full);
    if (stat.isDirectory()) {
      walk(full);
    } else if (/\.(ts|tsx)$/.test(entry)) {
      srcFiles.push(full);
    }
  }
}
walk(path.join(root, "src/features"));
walk(path.join(root, "src/lib/inngest"));
walk(path.join(root, "src/lib/email"));
walk(path.join(root, "src/app/api/inngest"));

for (const file of srcFiles) {
  const source = readFileSync(file, "utf8");
  assert(
    !source.includes("inviteUserByEmail") ||
      file.includes("access-requests") ||
      file.includes("features/auth") ||
      file.includes("features/records") ||
      file.includes("features/platform-team"),
    `Out-of-scope: ${path.relative(root, file)} should not add a new staff-invitation flow in this infra-only story`,
  );
}

// Out-of-scope guardrails: this story is infrastructure only.
const combinedNewSource = [
  resendModule,
  nodemailerModule,
  inngestClient,
  inngestRoute,
  smokeTestFunction,
].join("\n");
for (const forbiddenToken of [
  "createStaffInvitation",
  "bulkImport",
  "password-reset-token",
  "resetPasswordForEmail",
  "customToken",
]) {
  assert(
    !combinedNewSource.includes(forbiddenToken),
    `S7-support (email infra) should not introduce out-of-scope workflow: ${forbiddenToken}`,
  );
}

console.log("Email delivery infrastructure (S7-support) verified.");
