"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { EvidenceList, TaskDetailModal } from "@/components/task-detail";
import {
  Alert, Badge, Button, Card, Empty, ErrorAlert, Field, Input, Loadable, Modal,
  PageHeader, ProgressBar, Table, Textarea,
} from "@/components/ui";
import { api } from "@/lib/api";
import { date, WEEKDAYS } from "@/lib/format";
import { useCycle } from "@/lib/session";
import type { Evidence, MyTask, MyTasks, ProgressUpdate } from "@/lib/types";

type SavedUpdate = ProgressUpdate & { evidence: Evidence[] };

/**
 * Weekly progress form. Kept to a few actions: enter the cumulative
 * percentage, optionally add remarks/evidence, submit (SRS §7.1).
 */
function ProgressForm({
  task,
  weekStart,
  existing,
  onClose,
}: {
  task: MyTask;
  weekStart: string;
  existing: ProgressUpdate | null;
  onClose: () => void;
}) {
  const client = useQueryClient();
  const lastVerified = task.latestVerifiedPercent ?? 0;
  const [percent, setPercent] = useState<string>(
    String(existing?.reportedPercent ?? task.latestVerifiedPercent ?? ""),
  );
  const [remarks, setRemarks] = useState(existing?.remarks ?? "");
  const [explanation, setExplanation] = useState(existing?.decreaseExplanation ?? "");
  const [draft, setDraft] = useState<SavedUpdate | null>(null);
  const [linkUrl, setLinkUrl] = useState("");
  const [linkName, setLinkName] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);

  const value = percent === "" ? NaN : Number(percent);
  const valid = Number.isFinite(value) && value >= 0 && value <= 100;
  const isDecrease = valid && value < lastVerified;

  const save = () =>
    api.put<SavedUpdate>(`/progress/tasks/${task.id}/weeks/${weekStart}`, {
      reportedPercent: value,
      remarks,
      decreaseExplanation: isDecrease ? explanation : null,
    });
  const refresh = () => {
    void client.invalidateQueries({ queryKey: ["my-tasks"] });
    void client.invalidateQueries({ queryKey: ["task", task.id] });
    void client.invalidateQueries({ queryKey: ["dashboard"] });
  };

  const saveDraft = useMutation({ mutationFn: save, onSuccess: (d) => { setDraft(d); refresh(); } });
  const submit = useMutation({
    mutationFn: async () => {
      const saved = await save();
      setDraft(saved);
      return api.post<SavedUpdate>(`/progress/${saved.id}/submit`);
    },
    onSuccess: () => { refresh(); onClose(); },
    onError: refresh,
  });
  // Evidence attaches to a saved draft, so save first when needed.
  const ensureDraft = async () => draft ?? (await saveDraft.mutateAsync());
  const addFile = useMutation({
    mutationFn: async (file: File) => {
      const d = await ensureDraft();
      const e = await api.upload<Evidence>(`/progress/${d.id}/evidence/file`, file);
      setDraft({ ...d, evidence: [...d.evidence, e] });
    },
  });
  const addLink = useMutation({
    mutationFn: async () => {
      const d = await ensureDraft();
      const e = await api.post<Evidence>(`/progress/${d.id}/evidence/link`, { url: linkUrl, name: linkName || undefined });
      setDraft({ ...d, evidence: [...d.evidence, e] });
      setLinkUrl("");
      setLinkName("");
    },
  });
  const removeEvidence = useMutation({
    mutationFn: async (id: string) => {
      await api.delete(`/evidence/${id}`);
      setDraft((d) => (d ? { ...d, evidence: d.evidence.filter((e) => e.id !== id) } : d));
    },
  });

  const busy = saveDraft.isPending || submit.isPending;
  const error = submit.error ?? saveDraft.error ?? addFile.error ?? addLink.error ?? removeEvidence.error;

  return (
    <Modal
      open
      onClose={onClose}
      title={`Weekly progress — ${task.title}`}
      size="lg"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button variant="secondary" disabled={!valid} loading={saveDraft.isPending} onClick={() => saveDraft.mutate()}>Save draft</Button>
          <Button disabled={!valid || busy} loading={submit.isPending} onClick={() => submit.mutate()}>Submit to manager</Button>
        </>
      }
    >
      <div className="space-y-4">
        <p className="text-sm text-slate-600">
          Reporting week of <strong>{date(weekStart)}</strong>. Last verified progress:{" "}
          <strong>{lastVerified}%</strong>.
        </p>
        {existing?.status === "SENT_BACK" && (
          <Alert tone="warning" title="Your manager sent this update back">
            {existing.managerFeedback ?? "Please correct and resubmit."}
          </Alert>
        )}
        <ErrorAlert error={error} />
        <div className="grid gap-4 sm:grid-cols-[11rem_1fr]">
          <Field label="Cumulative progress %" required hint="Total completed so far (0–100), not this week's increment.">
            <Input
              type="number" min={0} max={100} step="any" inputMode="decimal" autoFocus
              value={percent} onChange={(e) => setPercent(e.target.value)}
              aria-invalid={percent !== "" && !valid}
            />
          </Field>
          <Field label="Remarks">
            <Textarea value={remarks} onChange={(e) => setRemarks(e.target.value)} maxLength={4000} placeholder="What was done this week?" />
          </Field>
        </div>
        {percent !== "" && !valid && <Alert tone="danger">Enter a percentage between 0 and 100.</Alert>}
        {isDecrease && (
          <div className="space-y-2">
            <Alert tone="warning">
              {value}% is lower than your last verified progress ({lastVerified}%). Progress is cumulative, so a
              decrease needs an explanation and your manager&apos;s approval.
            </Alert>
            <Field label="Why has progress decreased?" required>
              <Textarea value={explanation} onChange={(e) => setExplanation(e.target.value)} maxLength={2000} />
            </Field>
          </div>
        )}
        <section className="rounded-md border border-slate-200 p-3">
          <h3 className="text-sm font-semibold text-slate-900">
            Evidence {task.evidenceRequired ? <span className="font-normal text-red-700">(required for this task)</span> : <span className="font-normal text-slate-500">(optional)</span>}
          </h3>
          <div className="mt-2">
            <EvidenceList items={draft?.evidence ?? []} onRemove={(id) => removeEvidence.mutate(id)} />
          </div>
          <div className="mt-3 flex flex-wrap items-end gap-2">
            <input
              ref={fileInput} type="file" className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) addFile.mutate(file);
                e.target.value = "";
              }}
            />
            <Button variant="secondary" size="sm" disabled={!valid} loading={addFile.isPending} onClick={() => fileInput.current?.click()}>
              Attach file
            </Button>
            <Input className="w-56!" placeholder="https://link-to-evidence" value={linkUrl} onChange={(e) => setLinkUrl(e.target.value)} aria-label="Evidence link" />
            <Input className="w-40!" placeholder="Label (optional)" value={linkName} onChange={(e) => setLinkName(e.target.value)} aria-label="Link label" />
            <Button variant="secondary" size="sm" disabled={!valid || !linkUrl} loading={addLink.isPending} onClick={() => addLink.mutate()}>
              Add link
            </Button>
          </div>
          <p className="mt-2 text-xs text-slate-500">Files: PDF, images, Office documents, CSV or text, within the size limit set by ICT.</p>
        </section>
      </div>
    </Modal>
  );
}

export default function MyTasksPage() {
  const { cycle } = useCycle();
  const [editing, setEditing] = useState<{ task: MyTask; weekStart: string; existing: ProgressUpdate | null } | null>(null);
  const [detailId, setDetailId] = useState<string | null>(null);
  const { data, isLoading, error } = useQuery({
    queryKey: ["my-tasks", cycle?.id],
    queryFn: () => api.get<MyTasks>("/my/tasks", { cycleId: cycle!.id }),
    enabled: !!cycle,
  });

  if (!cycle) return <Empty title="No evaluation cycle is available yet." />;
  const week = data?.currentWeek;

  return (
    <>
      <PageHeader
        title="My Tasks"
        description="Your assigned tasks for the selected cycle. Submit one cumulative progress update per task each week."
      />
      <Loadable isLoading={isLoading} error={error}>
        {data && week && (
          <div className="space-y-4">
            {data.employeeCycle?.auditStatus === "FINALISED" ? (
              <Alert tone="neutral" title="This evaluation has been finalised by HR and is locked." />
            ) : week.open ? (
              <Alert tone={week.late ? "warning" : "info"} title={`Reporting week ${date(week.weekStart)} – ${date(week.weekEnd)}`}>
                {week.late
                  ? `The deadline (${date(week.deadline)}) has passed — updates submitted now are recorded as late.`
                  : `Submit your updates by ${WEEKDAYS[data.cycle.weeklySubmissionDay]}, ${date(week.deadline)}.`}
              </Alert>
            ) : (
              <Alert tone="neutral" title={`Reporting week ${date(week.weekStart)} – ${date(week.weekEnd)} is closed`}>
                {week.reason}
              </Alert>
            )}

            {data.tasks.length === 0 ? (
              <Empty title="No tasks have been assigned to you in this cycle.">
                Your manager assigns tasks once HR opens the cycle.
              </Empty>
            ) : (
              <Card padded={false}>
                <Table>
                  <thead>
                    <tr>
                      <th>Task</th><th>KRA / KPI</th><th>Start – due</th><th className="text-right">Marks</th>
                      <th className="text-right">Weightage</th><th>Status</th><th>Verified progress</th><th>This week</th><th />
                    </tr>
                  </thead>
                  <tbody>
                    {data.tasks.map((task) => (
                      <tr key={task.id}>
                        <td className="min-w-48">
                          <button type="button" onClick={() => setDetailId(task.id)} className="text-left font-medium text-brand-600 hover:underline">
                            {task.title}
                          </button>
                          {task.latestFeedback && <p className="mt-1 text-xs text-slate-600">Feedback: {task.latestFeedback}</p>}
                        </td>
                        <td className="min-w-40 text-xs text-slate-600">
                          {task.kra?.name ?? "—"}<br />{task.kpi?.name ?? task.exceptionCategory ?? "—"}
                        </td>
                        <td className="whitespace-nowrap text-xs">{date(task.startDate)}<br />{date(task.dueDate)}</td>
                        <td className="text-right tabular-nums">{task.marks}</td>
                        <td className="text-right tabular-nums">{task.weightage}%</td>
                        <td><Badge status={task.status} /></td>
                        <td><ProgressBar value={task.latestVerifiedPercent} baseline={task.baselinePercent} /></td>
                        <td>
                          {task.thisWeek ? (
                            <>
                              <Badge status={task.thisWeek.status} />
                              {task.thisWeek.reportedPercent !== null && (
                                <span className="ml-1 text-xs tabular-nums text-slate-600">{task.thisWeek.reportedPercent}%</span>
                              )}
                            </>
                          ) : (
                            <span className="text-xs text-slate-500">Not submitted</span>
                          )}
                        </td>
                        <td className="whitespace-nowrap text-right">
                          <div className="flex flex-col items-end gap-1">
                            {task.needsAttention
                              .filter((u) => u.weekStart !== week.weekStart)
                              .map((u) => (
                                <Button key={u.id} size="sm" variant="danger" onClick={() => setEditing({ task, weekStart: u.weekStart, existing: u })}>
                                  Revise {date(u.weekStart)}
                                </Button>
                              ))}
                            {task.canSubmitThisWeek && (
                              <Button size="sm" onClick={() => setEditing({ task, weekStart: week.weekStart, existing: task.thisWeek })}>
                                {task.thisWeek?.status === "SENT_BACK" ? "Revise and resubmit"
                                  : task.thisWeek?.status === "SUBMITTED" ? "Edit submission"
                                  : "Update progress"}
                              </Button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </Table>
              </Card>
            )}
          </div>
        )}
      </Loadable>
      {editing && (
        <ProgressForm
          key={`${editing.task.id}:${editing.weekStart}`}
          task={editing.task}
          weekStart={editing.weekStart}
          existing={editing.existing}
          onClose={() => setEditing(null)}
        />
      )}
      <TaskDetailModal taskId={detailId} onClose={() => setDetailId(null)} />
    </>
  );
}
