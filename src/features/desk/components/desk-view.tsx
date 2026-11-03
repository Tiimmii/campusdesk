import Link from "next/link";
import { ArrowRight } from "lucide-react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type {
  DeskFigure,
  DeskItem,
  DeskResult,
} from "@/features/desk/desk-queries";
import type { NotificationRow } from "@/features/notifications/queries";
import { DeskDate, DeskReveal } from "@/features/desk/components/desk-reveal";

function waitingFor(since: string | null) {
  if (!since) return null;
  const days = Math.floor(
    (Date.now() - new Date(since).getTime()) / (24 * 60 * 60 * 1000),
  );
  if (days <= 0) return "Since today";
  if (days === 1) return "Waiting 1 day";
  return `Waiting ${days} days`;
}

function QueueRow({ item, index }: { item: DeskItem; index: number }) {
  const waiting = waitingFor(item.since);
  return (
    <li className="desk-row grid grid-cols-[2.5rem_minmax(0,1fr)] gap-x-4 border-t border-border py-5 sm:grid-cols-[3rem_minmax(0,1fr)_auto] sm:items-center">
      <span
        aria-hidden="true"
        className="font-figure text-2xl leading-none text-muted-foreground"
      >
        {String(index + 1).padStart(2, "0")}
      </span>
      <div className="min-w-0 space-y-1">
        <p className="text-sm text-muted-foreground">
          {item.area}
          {waiting ? <span className="ml-3">{waiting}</span> : null}
        </p>
        <p className="font-display text-xl font-extrabold leading-tight [overflow-wrap:anywhere]">
          {item.title}
        </p>
        <p className="text-sm leading-6 text-muted-foreground">{item.detail}</p>
      </div>
      <div className="col-start-2 mt-3 flex items-center gap-4 sm:col-start-3 sm:mt-0">
        {item.count !== null ? (
          <span className="font-display text-4xl font-extrabold leading-none tabular-nums">
            {item.count}
          </span>
        ) : null}
        <Button asChild size="sm">
          <Link href={item.href}>
            {item.actionLabel}
            <ArrowRight aria-hidden="true" className="size-4" />
          </Link>
        </Button>
      </div>
    </li>
  );
}

function NoteRow({ item }: { item: DeskItem }) {
  return (
    <li className="desk-row border-t border-border py-4">
      <Link
        className="group block rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
        href={item.href}
      >
        <p className="text-sm text-muted-foreground">{item.area}</p>
        <p className="font-semibold group-hover:underline">{item.title}</p>
        <p className="text-sm text-muted-foreground">{item.detail}</p>
      </Link>
    </li>
  );
}

function Figures({ figures }: { figures: DeskFigure[] }) {
  if (figures.length === 0) return null;
  return (
    <dl className="desk-in flex flex-wrap gap-px overflow-hidden rounded-sm border bg-border [&>*]:min-w-[9rem] [&>*]:flex-1">
      {figures.map((figure) => {
        const body = (
          <>
            <dt className="text-sm text-muted-foreground">{figure.label}</dt>
            <dd className="font-display text-3xl font-extrabold tabular-nums">
              {figure.value}
            </dd>
          </>
        );
        return figure.href ? (
          <Link
            className="flex flex-col-reverse gap-1 bg-background px-4 py-3 outline-none transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
            href={figure.href}
            key={figure.label}
          >
            {body}
          </Link>
        ) : (
          <div
            className="flex flex-col-reverse gap-1 bg-background px-4 py-3"
            key={figure.label}
          >
            {body}
          </div>
        );
      })}
    </dl>
  );
}

function Updates({ notifications }: { notifications: NotificationRow[] }) {
  return (
    <section aria-labelledby="desk-updates" className="desk-in space-y-3">
      <h2 className="font-display text-lg font-extrabold" id="desk-updates">
        Updates
      </h2>
      {notifications.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          Nothing new. Updates about your school land here.
        </p>
      ) : (
        <ul className="space-y-3">
          {notifications.map((notification) => {
            const body = (
              <>
                <p
                  className={cn(
                    "text-sm",
                    notification.readAt ? "font-normal" : "font-semibold",
                  )}
                >
                  {notification.title}
                </p>
                <p className="line-clamp-2 text-sm text-muted-foreground">
                  {notification.body}
                </p>
              </>
            );
            return (
              <li
                className="border-l-2 border-border pl-3"
                key={notification.id}
              >
                {notification.actionUrl ? (
                  <Link
                    className="block rounded-sm outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
                    href={notification.actionUrl}
                  >
                    {body}
                  </Link>
                ) : (
                  body
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

export function DeskView({
  firstName,
  desk,
  notifications,
  supportNote = null,
}: {
  // Students and families have no in-app support route; the note says so
  // honestly instead of offering a ticket or chat that does not exist.
  supportNote?: string | null;
  firstName: string | null;
  desk: DeskResult;
  notifications: NotificationRow[];
}) {
  const acts = desk.items.filter((item) => item.kind === "act");
  const notes = desk.items.filter((item) => item.kind === "note");
  const summary =
    acts.length === 0
      ? "Nothing is waiting on you."
      : acts.length === 1
        ? "One thing needs you."
        : `${acts.length} things need you.`;

  return (
    <DeskReveal>
      <div className="mx-auto w-full max-w-6xl space-y-10 px-4 py-8 sm:px-6 lg:px-8 lg:py-12">
        <header className="space-y-6">
          <div className="desk-in space-y-2">
            <p className="text-sm text-muted-foreground">
              <DeskDate />
            </p>
            <h1 className="font-display text-4xl font-extrabold leading-none sm:text-5xl">
              {firstName
                ? `${firstName}, ${summary.charAt(0).toLowerCase()}${summary.slice(1)}`
                : summary}
            </h1>
          </div>
          <Figures figures={desk.figures} />
        </header>

        <div className="grid gap-10 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
          <div className="space-y-10">
            <section aria-labelledby="desk-queue">
              <h2 className="sr-only" id="desk-queue">
                Needs you
              </h2>
              {acts.length === 0 ? (
                <div className="desk-in border-t border-border py-10">
                  <p className="font-display text-2xl font-extrabold">
                    Your desk is clear.
                  </p>
                  <p className="mt-2 max-w-md text-sm leading-6 text-muted-foreground">
                    Marking, approvals, applications and unpaid fees appear here
                    as soon as they need you.
                  </p>
                </div>
              ) : (
                <ol className="border-b border-border">
                  {acts.map((item, index) => (
                    <QueueRow index={index} item={item} key={item.id} />
                  ))}
                </ol>
              )}
            </section>

            {notes.length > 0 ? (
              <section aria-labelledby="desk-notes" className="space-y-2">
                <h2
                  className="desk-in font-display text-lg font-extrabold"
                  id="desk-notes"
                >
                  Worth knowing
                </h2>
                <ul>
                  {notes.map((item) => (
                    <NoteRow item={item} key={item.id} />
                  ))}
                </ul>
              </section>
            ) : null}

            {desk.unavailable.length > 0 ? (
              <p className="text-sm text-destructive" role="status">
                Some of your desk could not load ({desk.unavailable.join(", ")}
                ). Refresh to try again.
              </p>
            ) : null}
          </div>

          <aside className="space-y-8">
            <Updates notifications={notifications} />
            {supportNote ? (
              <p className="desk-in border-t border-border pt-4 text-sm leading-6 text-muted-foreground">
                {supportNote}
              </p>
            ) : null}
          </aside>
        </div>
      </div>
    </DeskReveal>
  );
}
