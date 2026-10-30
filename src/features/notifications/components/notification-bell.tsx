"use client";

import Link from "next/link";
import { BellIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useNotifications } from "@/features/notifications/components/use-notifications";
import type { NotificationRow } from "@/features/notifications/queries";

function formatRelativeTime(value: string) {
  const deltaMs = Date.now() - new Date(value).getTime();
  const minutes = Math.round(deltaMs / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.round(hours / 24)}d ago`;
}

function NotificationItem({
  notification,
  onOpen,
}: {
  notification: NotificationRow;
  onOpen: (id: string) => void;
}) {
  const isUnread = notification.readAt === null;
  const content = (
    <div className="flex flex-col gap-0.5">
      <div className="flex items-center gap-2">
        {isUnread ? (
          <span
            aria-hidden="true"
            className="size-1.5 shrink-0 rounded-full bg-primary"
          />
        ) : null}
        <span className="truncate text-sm font-medium">
          {notification.title}
        </span>
      </div>
      <p className="line-clamp-2 text-xs text-muted-foreground">
        {notification.body}
      </p>
      <span className="text-xs text-muted-foreground">
        {formatRelativeTime(notification.createdAt)}
      </span>
    </div>
  );

  return (
    <DropdownMenuItem
      className="flex-col items-start gap-1 whitespace-normal py-2"
      onSelect={() => onOpen(notification.id)}
      asChild={Boolean(notification.actionUrl)}
    >
      {notification.actionUrl ? (
        <Link href={notification.actionUrl}>{content}</Link>
      ) : (
        content
      )}
    </DropdownMenuItem>
  );
}

// Tenant-only affordance (see shell-top-bar.tsx's own contextSlot/optional-
// prop pattern) - every notification this story creates is tenant-scoped,
// so PlatformShell never renders this.
export function NotificationBell({ tenantId }: { tenantId: string }) {
  const { result, markRead, markAllRead } = useNotifications(tenantId);

  async function handleOpen(notificationId: string) {
    const notification = result.rows.find((row) => row.id === notificationId);
    if (notification?.readAt === null) {
      await markRead(notificationId);
    }
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          aria-label={
            result.unreadCount > 0
              ? `Open notifications, ${result.unreadCount} unread`
              : "Open notifications"
          }
          className="relative"
          size="icon"
          variant="ghost"
        >
          <BellIcon className="size-4" />
          {result.unreadCount > 0 ? (
            <Badge
              className="absolute -right-1 -top-1 h-4 min-w-4 justify-center rounded-full px-1 text-[10px]"
              variant="destructive"
            >
              {result.unreadCount > 9 ? "9+" : result.unreadCount}
            </Badge>
          ) : null}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-80">
        <div className="flex items-center justify-between px-2 py-1.5">
          <DropdownMenuLabel className="p-0 text-xs font-normal text-muted-foreground">
            Notifications
          </DropdownMenuLabel>
          {result.unreadCount > 0 ? (
            <button
              className="text-xs font-medium text-primary hover:underline"
              onClick={() => void markAllRead()}
              type="button"
            >
              Mark all read
            </button>
          ) : null}
        </div>
        <DropdownMenuSeparator />
        {result.rows.length === 0 ? (
          <p className="px-2 py-4 text-center text-sm text-muted-foreground">
            You&apos;re all caught up.
          </p>
        ) : (
          <div className="max-h-96 overflow-y-auto">
            {result.rows.map((notification) => (
              <NotificationItem
                key={notification.id}
                notification={notification}
                onOpen={handleOpen}
              />
            ))}
          </div>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
