"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useRef, useState } from "react";
import { EvidenceList, TaskDetailModal } from "@/components/task-detail";
import {
  Alert, Badge, Button, Card, Empty, ErrorAlert, Field, Input, Loadable, Modal,
  PageHeader, ProgressBar, Select, Table, Textarea,
} from "@/components/ui";
import { api } from "@/lib/api";
import { date, WEEKDAYS } from "@/lib/format";
import { REFERENCE, useCycle } from "@/lib/session";
import type {
  Evidence, Library, MyTask, MyTasks, ProgressUpdate,
} from "@/lib/types";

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

/**
 * Lets the employee self-add an "other" task under the HR-reserved share of
 * the 100% pool. The reserved share is split evenly across every such task,
 * so the employee does not enter a weightage themself.
 */
function AddOtherTaskForm({
  cycleId,
  defaultStart,
  defaultDue,
  kpiSuggestions,
  onClose,
}: {
  cycleId: string;
  defaultStart: string;
  defaultDue: string;
  kpiSuggestions: string[];
  onClose: () => void;
}) {
  const client = useQueryClient();
  const library = useQuery({ queryKey: ["library"], queryFn: () => api.get<Library>("/library"), ...REFERENCE });
  const [kpiId, setKpiId] = useState<string>(kpiSuggestions[0] ?? "");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [startDate, setStartDate] = useState(defaultStart);
  const [dueDate, setDueDate] = useState(defaultDue);

  const activeKpis = useMemo(
    () => (library.data?.kpis ?? []).filter((k) => k.isActive),
    [library.data],
  );
  // Suggested KPIs (same as the HOD-assigned ones) float to the top of the list.
  const options = useMemo(() => {
    const suggested = new Set(kpiSuggestions);
    const sorted = [...activeKpis].sort((a, b) => {
      const sa = suggested.has(a.id) ? 0 : 1;
      const sb = suggested.has(b.id) ? 0 : 1;
      return sa - sb || a.name.localeCompare(b.name);
    });
    return sorted;
  }, [activeKpis, kpiSuggestions]);

  const create = useMutation({
    mutationFn: () =>
      api.post(`/my/cycles/${cycleId}/other-tasks`, {
        kpiId,
        title: title.trim(),
        description: description.trim() || undefined,
        startDate,
        dueDate,
      }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ["my-tasks"] });
      void client.invalidateQueries({ queryKey: ["dashboard"] });
      onClose();
    },
  });

  const valid = kpiId && title.trim().length >= 3 && startDate && dueDate && startDate <= dueDate;

  return (
    <Modal
      open
      onClose={onClose}
      title="Add an other task"
      size="md"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button disabled={!valid} loading={create.isPending} onClick={() => create.mutate()}>Add task</Button>
        </>
      }
    >
      <div className="space-y-4">
        <p className="text-sm text-slate-600">
          HR has reserved a share of your 100% pool for tasks you add yourself. Pick the KPI this task falls
          under — its weightage is split evenly across every other task you add to this cycle.
        </p>
        <ErrorAlert error={create.error} />
        <Field label="KPI" required>
          <Select value={kpiId} onChange={(e) => setKpiId(e.target.value)}>
            <option value="" disabled>Select a KPI…</option>
            {options.map((k) => (
              <option key={k.id} value={k.id}>{k.code} — {k.name}</option>
            ))}
          </Select>
        </Field>
        <Field label="Title" required>
          <Input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            maxLength={200}
            placeholder="Short name for this task"
          />
        </Field>
        <Field label="Description">
          <Textarea
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            maxLength={4000}
            placeholder="What this task covers (optional)"
          />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Start date" required>
            <Input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
          </Field>
          <Field label="Due date" required>
            <Input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
          </Field>
        </div>
      </div>
    </Modal>
  );
}

function TasksTable({
  tasks,
  week,
  onEditWeek,
  onOpenDetail,
  onRemove,
  showRemove,
  removingId,
}: {
  tasks: MyTask[];
  week: MyTasks["currentWeek"];
  onEditWeek: (task: MyTask, weekStart: string, existing: ProgressUpdate | null) => void;
  onOpenDetail: (taskId: string) => void;
  onRemove?: (task: MyTask) => void;
  showRemove?: boolean;
  removingId?: string | null;
}) {
  return (
    <Card padded={false}>
      <Table>
        <thead>
          <tr>
            <th>Task</th>
            <th>KRA / KPI</th>
            <th>Start – due</th>
            <th className="text-right">Weightage</th>
            <th>Status</th>
            <th>Verified progress</th>
            <th>This week</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {tasks.map((task) => (
            <tr key={task.id}>
              <td className="min-w-48">
                <button type="button" onClick={() => onOpenDetail(task.id)} className="text-left font-medium text-brand-600 hover:underline">
                  {task.title}
                </button>
                {task.latestFeedback && <p className="mt-1 text-xs text-slate-600">Feedback: {task.latestFeedback}</p>}
              </td>
              <td className="min-w-40 text-xs text-slate-600">
                {task.kra?.name ?? "—"}<br />{task.kpi?.name ?? task.exceptionCategory ?? "—"}
              </td>
              <td className="whitespace-nowrap text-xs">{date(task.startDate)}<br />{date(task.dueDate)}</td>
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
                      <Button key={u.id} size="sm" variant="danger" onClick={() => onEditWeek(task, u.weekStart, u)}>
                        Revise {date(u.weekStart)}
                      </Button>
                    ))}
                  {task.canSubmitThisWeek && (
                    <Button size="sm" onClick={() => onEditWeek(task, week.weekStart, task.thisWeek)}>
                      {task.thisWeek?.status === "SENT_BACK" ? "Revise and resubmit"
                        : task.thisWeek?.status === "SUBMITTED" ? "Edit submission"
                        : "Update progress"}
                    </Button>
                  )}
                  {showRemove && onRemove && task.latestVerifiedPercent === null && !task.thisWeek && (
                    <Button
                      size="sm"
                      variant="secondary"
                      loading={removingId === task.id}
                      onClick={() => onRemove(task)}
                    >
                      Remove
                    </Button>
                  )}
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </Table>
    </Card>
  );
}

export default function MyTasksPage() {
  const { cycle } = useCycle();
  const client = useQueryClient();
  const [editing, setEditing] = useState<{ task: MyTask; weekStart: string; existing: ProgressUpdate | null } | null>(null);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const { data, isLoading, error } = useQuery({
    queryKey: ["my-tasks", cycle?.id],
    queryFn: () => api.get<MyTasks>("/my/tasks", { cycleId: cycle!.id }),
    enabled: !!cycle,
  });
  // The policy lives on the cycle; `assignedTotal` isn't on /my/tasks, so we
  // read `otherTasksShare` from the task-set endpoint when deciding if the
  // Add-other-task CTA should show.
  const taskSet = useQuery({
    queryKey: ["task-set", cycle?.id, data?.employeeCycle?.employeeId],
    queryFn: () =>
      api.get<{ policy: { otherTasksShare: number } }>(
        `/task-sets/${cycle!.id}/${data!.employeeCycle!.employeeId}`,
      ),
    enabled: !!cycle && !!data?.employeeCycle,
  });

  const remove = useMutation({
    mutationFn: (taskId: string) => api.post(`/my/other-tasks/${taskId}/remove`),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ["my-tasks"] });
      void client.invalidateQueries({ queryKey: ["dashboard"] });
    },
  });

  if (!cycle) return <Empty title="No evaluation cycle is available yet." />;
  const week = data?.currentWeek;
  const assignedTasks = data?.tasks.filter((t) => t.origin === "ASSIGNED") ?? [];
  const otherTasks = data?.tasks.filter((t) => t.origin === "OTHER") ?? [];
  const otherShare = taskSet.data?.policy.otherTasksShare ?? 0;
  const canAddOther =
    otherShare > 0 &&
    data?.employeeCycle?.taskSetStatus === "ACTIVE" &&
    data.employeeCycle.auditStatus !== "FINALISED" &&
    cycle.status === "OPEN";
  const kpiSuggestions = Array.from(
    new Set(assignedTasks.map((t) => t.kpiId).filter((id): id is string => !!id)),
  );

  return (
    <>
      <PageHeader
        title="My Tasks"
        description="Your assigned tasks for the selected cycle. Submit one cumulative progress update per task each week."
      />
      <Loadable isLoading={isLoading} error={error}>
        {data && week && (
          <div className="space-y-6">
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

            <ErrorAlert error={remove.error} />

            {/* Section 1 — tasks assigned by the manager. */}
            <section className="space-y-2">
              <div className="flex items-baseline justify-between">
                <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-700">
                  Assigned by your manager
                </h2>
                {otherShare > 0 && (
                  <span className="text-xs text-slate-500">
                    Managers assign up to {100 - otherShare}% of the 100% pool.
                  </span>
                )}
              </div>
              {assignedTasks.length === 0 ? (
                <Empty title="No tasks have been assigned to you in this cycle.">
                  Your manager assigns tasks once HR opens the cycle.
                </Empty>
              ) : (
                <TasksTable
                  tasks={assignedTasks}
                  week={week}
                  onEditWeek={(task, weekStart, existing) => setEditing({ task, weekStart, existing })}
                  onOpenDetail={setDetailId}
                />
              )}
            </section>

            {/* Section 2 — tasks the employee adds themself. */}
            {(otherShare > 0 || otherTasks.length > 0) && (
              <section className="space-y-2">
                <div className="flex items-baseline justify-between">
                  <div>
                    <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-700">
                      My other tasks
                    </h2>
                    {otherShare > 0 && (
                      <p className="text-xs text-slate-500">
                        HR reserves {otherShare}% of the 100% pool for tasks you add. The share splits evenly
                        across each task you add.
                      </p>
                    )}
                  </div>
                  {canAddOther && (
                    <Button size="sm" onClick={() => setAddOpen(true)}>
                      Add other task
                    </Button>
                  )}
                </div>
                {otherTasks.length === 0 ? (
                  <Empty title="You have not added any other tasks for this cycle yet.">
                    {canAddOther
                      ? "Use the button above to add work you plan to deliver on top of what was assigned."
                      : "Once your manager activates your assigned tasks, you can add your own here."}
                  </Empty>
                ) : (
                  <TasksTable
                    tasks={otherTasks}
                    week={week}
                    onEditWeek={(task, weekStart, existing) => setEditing({ task, weekStart, existing })}
                    onOpenDetail={setDetailId}
                    onRemove={(task) => remove.mutate(task.id)}
                    showRemove={canAddOther}
                    removingId={remove.isPending ? remove.variables ?? null : null}
                  />
                )}
              </section>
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
      {addOpen && cycle && (
        <AddOtherTaskForm
          cycleId={cycle.id}
          defaultStart={cycle.startDate}
          defaultDue={cycle.endDate}
          kpiSuggestions={kpiSuggestions}
          onClose={() => setAddOpen(false)}
        />
      )}
      <TaskDetailModal taskId={detailId} onClose={() => setDetailId(null)} />
    </>
  );
}
