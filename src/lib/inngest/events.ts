import "server-only";

// Shared envelope every Inngest event payload in this codebase follows,
// per architecture.md's "Inngest Event Naming" convention: eventId,
// occurredAt, tenantId (when tenant-scoped), actorUserId (when
// user-triggered), and a versioned data object. Event names are
// lowercase.dot-separated (e.g. "membership.invited", "payment.recorded").
//
// This file intentionally does not maintain one central union of every
// event name/payload in the app - each domain's Inngest functions (added
// under src/lib/inngest/functions/{domain}.ts by the story that needs them)
// define and export their own event name constant and payload type built on
// top of this envelope, so adding a new domain event never requires editing
// a shared file every story has to touch.
export type InngestEventEnvelope<TData extends Record<string, unknown>> = {
  eventId: string;
  occurredAt: string;
  tenantId?: string;
  actorUserId?: string;
  data: TData & { version: number };
};

export function buildEventEnvelope<TData extends Record<string, unknown>>(
  data: TData,
  meta: {
    tenantId?: string;
    actorUserId?: string;
    version: number;
  },
): InngestEventEnvelope<TData> {
  return {
    eventId: crypto.randomUUID(),
    occurredAt: new Date().toISOString(),
    tenantId: meta.tenantId,
    actorUserId: meta.actorUserId,
    data: { ...data, version: meta.version },
  };
}
