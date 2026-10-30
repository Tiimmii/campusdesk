import { readFileSync } from "node:fs";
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

// Bug fix (live user report, 2026-09-05): every service-role-sent branded
// email (broadcast, prospect application confirmation, and the new
// pending-approval notifications) has silently rendered with NO logo and
// the generic default accent color regardless of what the tenant actually
// configured - a School Administrator noticed a fresh "role proposal needs
// your review" email had no school logo and the wrong accent color.
//
// Root cause: get_tenant_branding_for_send (000138) already unwraps one
// level in SQL (`t.metadata->'branding'` as branding_metadata - the flat
// {logoPath, accentColor, ...} object), but
// getTenantBrandingForServiceRoleSend then called parseBrandingMetadata
// directly on that already-flat object. parseBrandingMetadata expects the
// RAW tenants.metadata column (which nests everything one level under a
// "branding" key) and unwraps that itself - handed the already-unwrapped
// object, it looked for a second, nonexistent nested "branding" key and
// every field silently came back null instead of throwing.

const queriesSource = read("src/features/branding/queries.ts");

const serviceRoleSendBody = queriesSource.slice(
  queriesSource.indexOf(
    "export async function getTenantBrandingForServiceRoleSend",
  ),
);

assert(
  /parseBrandingMetadata\(\s*\{\s*branding:\s*data\.branding_metadata\s*\}\s*\)/.test(
    serviceRoleSendBody,
  ),
  "getTenantBrandingForServiceRoleSend re-wraps the RPC's already-unwrapped branding_metadata under a `branding` key before handing it to parseBrandingMetadata - calling parseBrandingMetadata(data.branding_metadata) directly (the pre-fix shape) silently nulled out every field",
);

assert(
  !/parseBrandingMetadata\(data\.branding_metadata\)/.test(serviceRoleSendBody),
  "the old, broken direct call (no re-wrap) must not have been reintroduced",
);

// getCurrentTenantBranding (the OTHER caller, used for authenticated page
// rendering, not background email) was never broken - it passes the RAW
// tenants.metadata column straight through, which genuinely does nest
// everything one level under "branding". This guards against "fixing" it
// again and breaking the still-correct caller.
const currentBrandingBody = queriesSource.slice(
  queriesSource.indexOf("export async function getCurrentTenantBranding"),
  queriesSource.indexOf(
    "export async function getTenantBrandingForServiceRoleSend",
  ),
);

assert(
  /parseBrandingMetadata\(data\?\.metadata\s*\?\?\s*null\)/.test(
    currentBrandingBody,
  ),
  "getCurrentTenantBranding still passes the raw metadata column straight through - this caller was never broken and must not be changed",
);

console.log("Service-role branding send fix verified.");
