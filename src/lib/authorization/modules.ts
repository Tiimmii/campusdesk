import "server-only";

import { fail, ok, type ActionResult } from "@/lib/errors/action-result";
import type { TenantActorContext } from "@/lib/tenant/context";

const MODULE_DISABLED_MESSAGE = "This workspace feature is unavailable.";

export function canUseModule(context: TenantActorContext, moduleSlug: string) {
  return context.activeModuleSlugs.includes(moduleSlug);
}

export function requireModuleEnabled(
  context: TenantActorContext,
  moduleSlug?: string,
): ActionResult<TenantActorContext> {
  if (!moduleSlug || moduleSlug === "platform") {
    return ok(context);
  }

  if (!canUseModule(context, moduleSlug)) {
    return fail("MODULE_DISABLED", MODULE_DISABLED_MESSAGE);
  }

  return ok(context);
}
