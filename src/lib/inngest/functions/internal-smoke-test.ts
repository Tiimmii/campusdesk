import "server-only";

import { inngest } from "@/lib/inngest/client";
import {
  buildEventEnvelope,
  type InngestEventEnvelope,
} from "@/lib/inngest/events";
import { sendEmail } from "@/lib/email/resend";
import {
  SmokeTestEmail,
  type SmokeTestBrandingMode,
} from "@/lib/email/templates/smoke-test";

const SMOKE_TEST_EVENT_NAME = "internal.email-pipeline-smoke-test";

type SmokeTestEventData = {
  recipientEmail: string;
  // Story 10.1: defaults to "default" so any pre-existing caller/test that
  // doesn't pass this keeps getting the same behavior as before this story.
  brandingMode?: SmokeTestBrandingMode;
};

// Internal-only, and the one real (if trivial) example of the shared event
// envelope convention actually round-tripping: triggerInternalSmokeTest()
// builds the payload via buildEventEnvelope(), and the function below reads
// it back through the same InngestEventEnvelope<SmokeTestEventData> type,
// so a shape mismatch between the two is a compile-time error, not a
// silent runtime `undefined`. No Server Action in this story calls
// triggerInternalSmokeTest() - it exists purely so this story's own manual
// verification (and any future automated check) has a real send-side
// caller to exercise, not just the receiving function in isolation. Future
// stories add their own domain functions under this same
// src/lib/inngest/functions/ directory; this file is not a template to
// build product features on top of.
export async function triggerInternalSmokeTest(
  recipientEmail: string,
  brandingMode?: SmokeTestBrandingMode,
) {
  return inngest.send({
    name: SMOKE_TEST_EVENT_NAME,
    data: buildEventEnvelope<SmokeTestEventData>(
      { recipientEmail, brandingMode },
      { version: 1 },
    ),
  });
}

export const internalEmailPipelineSmokeTest = inngest.createFunction(
  {
    id: "internal-email-pipeline-smoke-test",
    triggers: [{ event: SMOKE_TEST_EVENT_NAME }],
  },
  async ({ event, step }) => {
    const envelope = event.data as InngestEventEnvelope<SmokeTestEventData>;

    await step.run("send-smoke-test-email", async () => {
      return sendEmail({
        to: envelope.data.recipientEmail,
        subject: "CampusDesk email pipeline smoke test",
        react: SmokeTestEmail({
          triggeredAt: envelope.occurredAt,
          brandingMode: envelope.data.brandingMode,
        }),
      });
    });
  },
);
