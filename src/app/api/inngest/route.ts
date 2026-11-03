import { serve } from "inngest/next";

import { inngest } from "@/lib/inngest/client";
import { processAssessmentStatusTransitions } from "@/lib/inngest/functions/assessment-status-transitions";
import { processChatRetention } from "@/lib/inngest/functions/chat-retention";
import { processBroadcastSend } from "@/lib/inngest/functions/broadcast-send";
import { internalEmailPipelineSmokeTest } from "@/lib/inngest/functions/internal-smoke-test";
import { processNotificationSend } from "@/lib/inngest/functions/notification-send";
import { processProspectBulkImport } from "@/lib/inngest/functions/prospect-bulk-import";
import { processProspectConfirmationSend } from "@/lib/inngest/functions/prospect-confirmation-send";
import { processStaffBulkImport } from "@/lib/inngest/functions/staff-bulk-import";
import { processStudentBulkImport } from "@/lib/inngest/functions/student-bulk-import";

export const { GET, POST, PUT } = serve({
  client: inngest,
  functions: [
    internalEmailPipelineSmokeTest,
    processStaffBulkImport,
    processStudentBulkImport,
    processProspectBulkImport,
    processAssessmentStatusTransitions,
    processBroadcastSend,
    processNotificationSend,
    processProspectConfirmationSend,
    processChatRetention,
  ],
});
