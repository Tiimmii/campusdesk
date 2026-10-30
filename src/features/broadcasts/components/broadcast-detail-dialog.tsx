"use client";

import { useEffect, useState } from "react";

import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { createBrowserSupabaseClient } from "@/lib/supabase/client";
import {
  fetchBroadcastDetail,
  type BroadcastDetail,
} from "@/features/broadcasts/broadcast-detail-query";
import {
  formatDateTime,
  STATUS_LABELS,
} from "@/features/broadcasts/components/broadcast-history-view";

const STATUS_BADGE_VARIANT: Record<
  string,
  "default" | "secondary" | "outline" | "muted" | "destructive" | "success"
> = {
  sent: "success",
  failed: "destructive",
  blocked: "destructive",
  queued: "secondary",
  sending: "secondary",
  pending_approval: "muted",
};

const RECIPIENT_STATUS_LABELS: Record<string, string> = {
  sent: "Sent",
  failed: "Failed",
  pending: "Pending",
};

export function BroadcastDetailDialog({
  broadcastId,
  onOpenChange,
}: {
  broadcastId: string | null;
  onOpenChange: (open: boolean) => void;
}) {
  const [detail, setDetail] = useState<BroadcastDetail | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    if (!broadcastId) {
      setDetail(null);
      setLoadError(null);
      return;
    }

    let cancelled = false;
    setIsLoading(true);
    setLoadError(null);

    const supabase = createBrowserSupabaseClient();
    fetchBroadcastDetail(supabase, broadcastId)
      .then((result) => {
        if (!cancelled) setDetail(result);
      })
      .catch(() => {
        if (!cancelled) {
          setLoadError("Couldn't load this broadcast. Try again.");
        }
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [broadcastId]);

  return (
    <Dialog onOpenChange={onOpenChange} open={broadcastId !== null}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-xl">
        {isLoading ? (
          <p className="py-8 text-center text-sm text-muted-foreground">
            Loading…
          </p>
        ) : loadError ? (
          <p className="py-8 text-center text-sm text-destructive">
            {loadError}
          </p>
        ) : detail ? (
          <>
            <DialogHeader>
              <div className="flex flex-wrap items-center gap-2">
                <DialogTitle>{detail.subject}</DialogTitle>
                <Badge
                  variant={STATUS_BADGE_VARIANT[detail.status] ?? "outline"}
                >
                  {STATUS_LABELS[detail.status] ?? detail.status}
                </Badge>
              </div>
              <DialogDescription>
                Sent by {detail.sentByDisplayName ?? "—"} on{" "}
                {formatDateTime(detail.createdAt)}
              </DialogDescription>
            </DialogHeader>

            <div className="space-y-4 text-sm">
              <dl className="grid grid-cols-2 gap-x-4 gap-y-2 rounded-lg border bg-muted/50 p-4">
                <dt className="text-muted-foreground">Audience</dt>
                <dd className="text-right">{detail.audienceLabel}</dd>
                <dt className="text-muted-foreground">Recipients</dt>
                <dd className="text-right tabular-nums">
                  {detail.recipientCount.toLocaleString()}
                </dd>
                <dt className="text-muted-foreground">Credits spent</dt>
                <dd className="text-right tabular-nums">
                  {detail.creditsSpent.toLocaleString()}
                </dd>
                {detail.recipientCount > 0 ? (
                  <>
                    <dt className="text-muted-foreground">Delivery</dt>
                    <dd className="text-right tabular-nums">
                      {detail.recipientStatusCounts.sent.toLocaleString()} sent
                      {detail.recipientStatusCounts.failed > 0
                        ? `, ${detail.recipientStatusCounts.failed.toLocaleString()} failed`
                        : ""}
                      {detail.recipientStatusCounts.pending > 0
                        ? `, ${detail.recipientStatusCounts.pending.toLocaleString()} pending`
                        : ""}
                    </dd>
                  </>
                ) : null}
              </dl>

              <div className="space-y-1">
                <p className="font-medium">Message</p>
                <p className="whitespace-pre-wrap rounded-lg border p-3 text-muted-foreground">
                  {detail.body}
                </p>
              </div>

              {detail.recipients.length > 0 ? (
                <div className="space-y-1">
                  <p className="font-medium">
                    Recipients ({detail.recipientCount.toLocaleString()})
                  </p>
                  <ul className="max-h-64 space-y-1 overflow-y-auto rounded-lg border p-2">
                    {detail.recipients.map((recipient, index) => (
                      <li
                        className="flex items-center justify-between gap-3 rounded-md px-2 py-1.5"
                        key={`${recipient.email}-${index}`}
                      >
                        <div className="min-w-0">
                          <p className="truncate font-medium">
                            {recipient.displayName ?? recipient.email}
                          </p>
                          {recipient.displayName ? (
                            <p className="truncate text-xs text-muted-foreground">
                              {recipient.email}
                            </p>
                          ) : null}
                          {recipient.sendStatus === "failed" &&
                          recipient.sendError ? (
                            <p className="truncate text-xs text-destructive">
                              {recipient.sendError}
                            </p>
                          ) : null}
                        </div>
                        <Badge
                          className="shrink-0"
                          variant={
                            recipient.sendStatus === "sent"
                              ? "success"
                              : recipient.sendStatus === "failed"
                                ? "destructive"
                                : "muted"
                          }
                        >
                          {RECIPIENT_STATUS_LABELS[recipient.sendStatus] ??
                            recipient.sendStatus}
                        </Badge>
                      </li>
                    ))}
                  </ul>
                  {detail.recipientsTruncated ? (
                    <p className="text-xs text-muted-foreground">
                      Showing the first{" "}
                      {detail.recipients.length.toLocaleString()} of{" "}
                      {detail.recipientCount.toLocaleString()} recipients.
                    </p>
                  ) : null}
                </div>
              ) : null}

              {detail.attachments.length > 0 ? (
                <div className="space-y-1">
                  <p className="font-medium">
                    Attachments ({detail.attachments.length})
                  </p>
                  <ul className="space-y-1">
                    {detail.attachments.map((attachment, index) => (
                      <li
                        className="rounded-md border bg-muted/50 px-3 py-2 text-muted-foreground"
                        key={`${attachment.fileName}-${index}`}
                      >
                        {attachment.fileName}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </div>
          </>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
