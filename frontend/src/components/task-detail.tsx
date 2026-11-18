"use client";

import { useMutation, useQuery } from "@tanstack/react-query";
import { Download, ExternalLink, Paperclip } from "lucide-react";
import { api } from "@/lib/api";
import { date, dateTime, fileSize, percent } from "@/lib/format";
import type { Evidence, ProgressUpdate, Task, TaskDetail } from "@/lib/types";
import { Alert, Badge, Empty, ErrorAlert, Loadable, Modal, ProgressBar, Table } from "./ui";

/** Evidence items: links open in a new tab, files download via the API. */
export function EvidenceList({
  items,
  onRemove,
}: {
  items: Evidence[];
  onRemove?: (id: string) => void;
}) {
  const download = useMutation({
    mutationFn: (e: Evidence) => api.download(`/evidence/${e.id}/download`, undefined, e.name),
  });
  if (!items.length) return <span className="text-xs text-slate-500">No evidence attached</span>;
  return (
    <ul className="space-y-1">
      {items.map((e) => (
        <li key={e.id} className="flex items-center gap-2 text-sm">
          {e.type === "LINK" ? (
            <a href={e.url ?? "#"} target="_blank" rel="noopener noreferrer" className="inline-flex min-w-0 items-center gap-1 text-brand-600 hover:underline">
              <ExternalLink className="h-3.5 w-3.5 shrink-0" aria-hidden />
              <span className="truncate">{e.name}</span>
            </a>
          ) : (
            <button type="button" onClick={() => download.mutate(e)} className="inline-flex min-w-0 items-center gap-1 text-brand-600 hover:underline">
              {download.isPending && download.variables?.id === e.id ? <Download className="h-3.5 w-3.5 shrink-0 animate-pulse" aria-hidden /> : <Paperclip className="h-3.5 w-3.5 shrink-0" aria-hidden />}
              <span className="truncate">{e.name}</span>
              <span className="shrink-0 text-xs text-slate-500">{fileSize(e.sizeBytes)}</span>
            </button>
          )}
          {onRemove && (
            <button type="button" onClick={() => onRemove(e.id)} className="text-xs text-red-700 hover:underline">
              Remove
            </button>
          )}
        </li>
      ))}
      {download.error ? <li><ErrorAlert error={download.error} /></li> : null}
    </ul>
  );
}

export function TaskSummary({ task }: { task: Task }) {
  return (
    <dl className="grid grid-cols-2 gap-x-6 gap-y-2 text-sm sm:grid-cols-4">
      <div><dt className="text-xs text-slate-500">KRA</dt><dd>{task.kra?.name ?? "—"}</dd></div>
      <div><dt className="text-xs text-slate-500">KPI</dt><dd>{task.kpi ? `${task.kpi.name} (v${task.kpiVersion})` : (task.exceptionCategory ?? "—")}</dd></div>
      <div><dt className="text-xs text-slate-500">Start – due</dt><dd>{date(task.startDate)} – {date(task.dueDate)}</dd></div>
      <div><dt className="text-xs text-slate-500">Status</dt><dd><Badge status={task.status} /></dd></div>
      <div><dt className="text-xs text-slate-500">Weightage</dt><dd className="tabular-nums">{task.weightage}%</dd></div>
      <div><dt className="text-xs text-slate-500">Marks</dt><dd className="tabular-nums">{task.marks}</dd></div>
      <div><dt className="text-xs text-slate-500">Verified progress</dt><dd><ProgressBar value={task.latestVerifiedPercent} baseline={task.baselinePercent} /></dd></div>
      <div><dt className="text-xs text-slate-500">Evidence</dt><dd>{task.evidenceRequired ? "Required" : "Optional"}</dd></div>
      {task.expectedOutcome && (
        <div className="col-span-2 sm:col-span-4"><dt className="text-xs text-slate-500">Expected outcome</dt><dd>{task.expectedOutcome}</dd></div>
      )}
      {task.description && (
        <div className="col-span-2 sm:col-span-4"><dt className="text-xs text-slate-500">Description</dt><dd className="whitespace-pre-wrap">{task.description}</dd></div>
      )}
    </dl>
  );
}

/** Weekly history: every submitted version, its evidence and the decision. */
export function UpdateHistory({ updates }: { updates: ProgressUpdate[] }) {
  if (!updates.length) return <Empty title="No weekly updates yet." />;
  return (
    <Table>
      <thead>
        <tr><th>Week of</th><th>Version</th><th>Status</th><th className="text-right">Reported</th><th className="text-right">Verified</th><th>Remarks and feedback</th><th>Evidence</th></tr>
      </thead>
      <tbody>
        {updates.map((u) => (
          <tr key={u.id} className={u.isCurrent ? "" : "text-slate-500"}>
            <td className="whitespace-nowrap">{date(u.weekStart)}</td>
            <td>v{u.version}{!u.isCurrent && " (superseded)"}</td>
            <td>
              <Badge status={u.status} />
              {u.isLate && u.status !== "MISSED" && <span className="ml-1 text-xs text-amber-700">late</span>}
            </td>
            <td className="text-right tabular-nums">{percent(u.reportedPercent)}</td>
            <td className="text-right tabular-nums">{percent(u.verifiedPercent)}</td>
            <td className="min-w-52 max-w-md">
              {u.remarks && <p className="whitespace-pre-wrap">{u.remarks}</p>}
              {u.decreaseExplanation && <p className="mt-1 text-xs"><strong>Decrease explained:</strong> {u.decreaseExplanation}</p>}
              {(u.verifications ?? []).map((v) => (
                <p key={v.id} className="mt-1 rounded bg-slate-50 px-2 py-1 text-xs text-slate-700">
                  <strong>{v.decision === "SENT_BACK" ? "Sent back" : v.decision === "REVISED" ? "Revised" : "Approved"}</strong>{" "}
                  on {dateTime(v.verifiedAt)}
                  {v.reason && <> — reason: {v.reason}</>}
                  {v.remarks && <> — {v.remarks}</>}
                </p>
              ))}
            </td>
            <td className="min-w-36"><EvidenceList items={u.evidence ?? []} /></td>
          </tr>
        ))}
      </tbody>
    </Table>
  );
}

/** Full task record: definition, change history and weekly progress. */
export function TaskDetailModal({ taskId, onClose }: { taskId: string | null; onClose: () => void }) {
  const { data, isLoading, error } = useQuery({
    queryKey: ["task", taskId],
    queryFn: () => api.get<TaskDetail>(`/tasks/${taskId}`),
    enabled: !!taskId,
  });
  return (
    <Modal open={!!taskId} onClose={onClose} title={data?.task.title ?? "Task"} size="xl">
      <Loadable isLoading={isLoading} error={error}>
        {data && (
          <div className="space-y-5">
            <p className="text-sm text-slate-600">
              {data.task.employee.fullName} · {data.task.cycle.name}
            </p>
            <TaskSummary task={data.task} />
            {data.task.carriedFromTaskId && (
              <Alert tone="info">
                Carried forward from the previous cycle at {data.task.baselinePercent}% complete. Only progress
                beyond that baseline is scored in this cycle.
              </Alert>
            )}
            <section>
              <h3 className="mb-2 text-sm font-semibold text-slate-900">Weekly progress history</h3>
              <UpdateHistory updates={data.updates} />
            </section>
            {data.versions.length > 1 && (
              <section>
                <h3 className="mb-2 text-sm font-semibold text-slate-900">Task change history</h3>
                <Table>
                  <thead><tr><th>Version</th><th>Effective</th><th>Reason</th><th>Recorded</th></tr></thead>
                  <tbody>
                    {data.versions.map((v) => (
                      <tr key={v.id}><td>v{v.version}</td><td>{date(v.effectiveDate)}</td><td>{v.reason ?? "—"}</td><td>{dateTime(v.createdAt)}</td></tr>
                    ))}
                  </tbody>
                </Table>
              </section>
            )}
          </div>
        )}
      </Loadable>
    </Modal>
  );
}
