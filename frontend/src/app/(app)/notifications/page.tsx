"use client";

import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import clsx from "clsx";
import Link from "next/link";
import { useState } from "react";
import { Button, Card, Checkbox, Empty, Loadable, PageHeader } from "@/components/ui";
import { api } from "@/lib/api";
import { dateTime } from "@/lib/format";
import type { Notification } from "@/lib/types";

export default function NotificationsPage() {
  const client = useQueryClient();
  const [page, setPage] = useState(1);
  const [unreadOnly, setUnreadOnly] = useState(false);
  const { data, isLoading, error } = useQuery({
    queryKey: ["notifications", "list", page, unreadOnly],
    queryFn: () => api.page<Notification>("/notifications", { page, pageSize: 30, unread: unreadOnly ? "true" : undefined }),
    placeholderData: keepPreviousData,
  });
  const refresh = () => client.invalidateQueries({ queryKey: ["notifications"] });
  const read = useMutation({ mutationFn: (id: string) => api.post(`/notifications/${id}/read`), onSuccess: refresh });
  const readAll = useMutation({ mutationFn: () => api.post("/notifications/read-all"), onSuccess: refresh });

  return (
    <>
      <PageHeader
        title="Notifications"
        description="Task assignments and changes, weekly update reminders, verification outcomes, audit returns and cycle events."
        actions={
          <>
            <Checkbox label="Unread only" checked={unreadOnly} onChange={(e) => { setUnreadOnly(e.target.checked); setPage(1); }} />
            <Button variant="secondary" loading={readAll.isPending} onClick={() => readAll.mutate()}>Mark all as read</Button>
          </>
        }
      />
      <Loadable isLoading={isLoading} error={error}>
        {data && data.data.length === 0 ? (
          <Empty title={unreadOnly ? "No unread notifications." : "No notifications yet."} />
        ) : data ? (
          <Card padded={false}>
            <ul>
              {data.data.map((n) => (
                <li key={n.id} className={clsx("flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 px-4 py-3", !n.isRead && "bg-brand-50/60")}>
                  <div className="min-w-0">
                    <p className={clsx("text-sm text-slate-900", !n.isRead && "font-semibold")}>
                      {!n.isRead && <span className="mr-2 inline-block h-2 w-2 rounded-full bg-brand-500" aria-label="Unread" />}
                      {n.title}
                    </p>
                    <p className="mt-0.5 text-sm text-slate-600">{n.message}</p>
                    <p className="mt-1 text-xs text-slate-500">{dateTime(n.createdAt)}</p>
                  </div>
                  <div className="flex shrink-0 gap-2">
                    {n.link && (
                      <Link href={n.link} onClick={() => !n.isRead && read.mutate(n.id)}>
                        <Button size="sm" variant="secondary">Open</Button>
                      </Link>
                    )}
                    {!n.isRead && <Button size="sm" variant="ghost" onClick={() => read.mutate(n.id)}>Mark read</Button>}
                  </div>
                </li>
              ))}
            </ul>
            <div className="flex items-center justify-between px-4 py-2.5 text-sm text-slate-600">
              <span>{data.meta.total} notification(s)</span>
              <span className="flex gap-2">
                <Button size="sm" variant="secondary" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>Previous</Button>
                <Button size="sm" variant="secondary" disabled={page >= data.meta.totalPages} onClick={() => setPage((p) => p + 1)}>Next</Button>
              </span>
            </div>
          </Card>
        ) : null}
      </Loadable>
    </>
  );
}
