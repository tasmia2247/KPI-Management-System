"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import clsx from "clsx";
import { Plus, Trash2, Undo2 } from "lucide-react";
import { useMemo, useState } from "react";
import { TaskDetailModal } from "@/components/task-detail";
import {
  Alert, Badge, Button, Card, Checkbox, Empty, ErrorAlert, Field, Input, Loadable,
  Modal, PageHeader, Select, Textarea,
} from "@/components/ui";
import { api } from "@/lib/api";
import { date, todayIso } from "@/lib/format";
import { REFERENCE, useCycle } from "@/lib/session";
import type {
  Cycle, Designation, Employee, Kpi, Library, Task, TaskSet, TaskSetRow,
} from "@/lib/types";

interface Row {
  key: string;
  id?: string;
  status?: Task["status"];
  kpiId: string;
  exceptionCategory: string;
  title: string;
  description: string;
  startDate: string;
  dueDate: string;
  marks: string;
  weightage: string;
  expectedOutcome: string;
  evidenceRequired: boolean;
  cancel: boolean;
}

let rowSeq = 0;
const newKey = () => `row-${++rowSeq}`;

function fromTask(t: Task, keepId = true): Row {
  return {
    key: newKey(),
    id: keepId ? t.id : undefined,
    status: keepId ? t.status : undefined,
    kpiId: t.kpiId ?? "",
    exceptionCategory: t.exceptionCategory ?? "",
    title: t.title,
    description: t.description,
    startDate: t.startDate,
    dueDate: t.dueDate,
    marks: String(t.marks),
    weightage: String(t.weightage),
    expectedOutcome: t.expectedOutcome,
    evidenceRequired: t.evidenceRequired,
    cancel: false,
  };
}

function blankRow(cycle: Cycle): Row {
  const start = todayIso() > cycle.startDate && todayIso() <= cycle.endDate ? todayIso() : cycle.startDate;
  return {
    key: newKey(), kpiId: "", exceptionCategory: "", title: "", description: "",
    startDate: start, dueDate: cycle.endDate, marks: "100", weightage: "",
    expectedOutcome: "", evidenceRequired: false, cancel: false,
  };
}

function toPayload(r: Row) {
  return {
    id: r.id,
    kpiId: r.kpiId || null,
    exceptionCategory: r.kpiId ? null : r.exceptionCategory || null,
    title: r.title,
    description: r.description,
    startDate: r.startDate,
    dueDate: r.dueDate,
    marks: Number(r.marks),
    weightage: Number(r.weightage),
    expectedOutcome: r.expectedOutcome,
    evidenceRequired: r.evidenceRequired,
    ...(r.cancel ? { cancel: true } : {}),
  };
}

/** Sum in hundredths so 33.33 + 33.33 + 33.34 is exactly 100. */
function totalWeightage(rows: Row[]): number {
  return rows.filter((r) => !r.cancel).reduce((s, r) => s + Math.round((Number(r.weightage) || 0) * 100), 0) / 100;
}

function KpiSelect({
  value, onChange, library, employee, disabled,
}: {
  value: string; onChange: (kpi: Kpi | null) => void; library: Library; employee: Employee; disabled?: boolean;
}) {
  const kraName = (k: Kpi) => library.kras.find((x) => x.id === k.kraId)?.name ?? "";
  // Designation/department tags are suggestions only — every approved KPI
  // stays selectable, because assignment follows individual responsibility.
  const suggested = library.kpis.filter(
    (k) => k.designationIds.includes(employee.designationId) || k.departmentIds.includes(employee.departmentId),
  );
  const others = library.kpis.filter((k) => !suggested.includes(k));
  const option = (k: Kpi) => (
    <option key={k.id} value={k.id} disabled={k.measurementType !== "PERCENTAGE_HIGHER_BETTER"}>
      {kraName(k)} › {k.name}{k.measurementType !== "PERCENTAGE_HIGHER_BETTER" ? " (formula not approved)" : ""}
    </option>
  );
  return (
    <Select
      value={value}
      disabled={disabled}
      aria-label="KRA / KPI"
      onChange={(e) => onChange(library.kpis.find((k) => k.id === e.target.value) ?? null)}
    >
      <option value="">Select an approved KPI…</option>
      {suggested.length > 0 && <optgroup label="Suggested for this employee">{suggested.map(option)}</optgroup>}
      {others.length > 0 && <optgroup label="Other approved KPIs">{others.map(option)}</optgroup>}
    </Select>
  );
}

function Editor({ cycle, employee, team }: { cycle: Cycle; employee: Employee; team: TaskSetRow[] }) {
  const client = useQueryClient();
  const [rows, setRows] = useState<Row[]>([]);
  const [dirty, setDirty] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [reviseOpen, setReviseOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [effectiveDate, setEffectiveDate] = useState(todayIso());
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkIds, setBulkIds] = useState<string[]>([]);
  const [bulkActivate, setBulkActivate] = useState(false);
  const [copyFrom, setCopyFrom] = useState("");
  const [carryOpen, setCarryOpen] = useState(false);
  const [detailId, setDetailId] = useState<string | null>(null);

  const setKey = ["task-set", cycle.id, employee.id];
  const { data: set, isLoading, error } = useQuery({
    queryKey: setKey,
    queryFn: () => api.get<TaskSet>(`/task-sets/${cycle.id}/${employee.id}`),
  });
  const { data: library } = useQuery({ queryKey: ["library"], queryFn: () => api.get<Library>("/library"), ...REFERENCE });

  // Re-seed the editable rows whenever fresh server data arrives.
  const [seededFrom, setSeededFrom] = useState<TaskSet | undefined>();
  if (set && set !== seededFrom) {
    setSeededFrom(set);
    setRows(set.tasks.filter((t) => t.status !== "CANCELLED").map((t) => fromTask(t)));
    setDirty(false);
  }

  const refresh = () => {
    void client.invalidateQueries({ queryKey: setKey });
    void client.invalidateQueries({ queryKey: ["task-sets", cycle.id] });
    void client.invalidateQueries({ queryKey: ["dashboard"] });
  };
  const update = (key: string, patch: Partial<Row>) => {
    setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));
    setDirty(true);
    setNotice(null);
  };

  const active = set?.employeeCycle?.taskSetStatus === "ACTIVE";
  const locked = set?.employeeCycle?.auditStatus === "FINALISED";
  const readOnly = !set?.canManage || locked || !!set?.pendingChange;
  const total = totalWeightage(rows);
  const policy = set?.policy;

  const saveDraft = useMutation({
    mutationFn: () => api.put<TaskSet>(`/task-sets/${cycle.id}/${employee.id}/draft`, { tasks: rows.map(toPayload) }),
    onSuccess: () => { setNotice("Draft saved."); refresh(); },
  });
  const activate = useMutation({
    mutationFn: async () => {
      const saved = await api.put<TaskSet>(`/task-sets/${cycle.id}/${employee.id}/draft`, { tasks: rows.map(toPayload) });
      return api.post<TaskSet>(`/task-sets/${saved.employeeCycle!.id}/activate`);
    },
    onSuccess: () => { setNotice(`Tasks assigned to ${employee.fullName}. They have been notified.`); refresh(); },
    onError: refresh,
  });
  const revise = useMutation({
    mutationFn: () =>
      api.post<{ outcome: "APPLIED" | "PENDING_HR_APPROVAL" }>(`/task-sets/${set!.employeeCycle!.id}/revise`, {
        tasks: rows.map(toPayload), reason, effectiveDate,
      }),
    onSuccess: (res) => {
      setReviseOpen(false);
      setReason("");
      setNotice(
        res.outcome === "APPLIED"
          ? "Revision applied. The employee has been notified."
          : "Revision sent to HR for approval, because it changes weightage or target on tasks that already have progress.",
      );
      refresh();
    },
  });
  const bulk = useMutation({
    mutationFn: () =>
      api.post<{ employeeId: string; outcome: string; message?: string }[]>("/task-sets/bulk", {
        cycleId: cycle.id, employeeIds: bulkIds, activate: bulkActivate,
        tasks: rows.filter((r) => !r.cancel).map((r) => ({ ...toPayload(r), id: undefined })),
      }),
    onSuccess: () => { void client.invalidateQueries({ queryKey: ["task-sets", cycle.id] }); },
  });
  const copy = useMutation({
    mutationFn: () => api.get<TaskSet>(`/task-sets/${cycle.id}/${copyFrom}`),
    onSuccess: (other) => {
      setRows((rs) => [...rs, ...other.tasks.filter((t) => t.status !== "CANCELLED").map((t) => fromTask(t, false))]);
      setDirty(true);
      setCopyFrom("");
    },
  });

  if (isLoading || !library) return <Loadable isLoading error={null}>{null}</Loadable>;
  if (error || !set || !policy) return <ErrorAlert error={error} />;

  const expectedAssigned = set.assignedShareExpected ?? 100;
  const otherShare = set.otherShareExpected ?? 0;
  const totalOk = total === expectedAssigned;
  const mutationError = saveDraft.error ?? activate.error ?? revise.error ?? copy.error;

  return (
    <Card
      title={`${employee.fullName} — ${employee.designation?.title ?? ""}`}
      actions={<Badge status={set.employeeCycle?.taskSetStatus ?? "NOT_STARTED"}>{active ? "Active task set" : set.employeeCycle ? "Draft" : "Not started"}</Badge>}
    >
      <div className="space-y-4">
        {locked && <Alert tone="neutral" title="This evaluation has been finalised by HR and is locked." />}
        {set.pendingChange && (
          <Alert tone="warning" title="A revision is awaiting HR approval">
            Reason given: {set.pendingChange.reason}. The task set cannot change again until HR decides.
          </Alert>
        )}
        {set.employeeCycle?.auditStatus === "RETURNED" && (
          <Alert tone="warning" title="HR returned this evaluation for correction">{set.employeeCycle.hrComment}</Alert>
        )}
        {notice && <Alert tone="success">{notice}</Alert>}
        <ErrorAlert error={mutationError} />

        {rows.length === 0 ? (
          <Empty title="No tasks yet.">Add tasks linked to HR-approved KRA/KPIs that reflect this employee&apos;s actual responsibilities.</Empty>
        ) : (
          <ul className="space-y-3">
            {rows.map((r, i) => {
              const fixed = readOnly || r.cancel;
              return (
                <li key={r.key} className={clsx("rounded-md border p-3", r.cancel ? "border-red-200 bg-red-50/50" : "border-slate-200")}>
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-500">
                      Task {i + 1}
                      {r.status && r.status !== "DRAFT" && <span className="ml-2"><Badge status={r.status} /></span>}
                      {r.cancel && <span className="ml-2 font-medium text-red-700">will be cancelled</span>}
                    </span>
                    <span className="flex items-center gap-2">
                      {r.id && r.status !== "DRAFT" && (
                        <button type="button" className="text-xs text-brand-600 hover:underline" onClick={() => setDetailId(r.id!)}>Progress history</button>
                      )}
                      {!readOnly && (r.cancel ? (
                        <Button size="sm" variant="ghost" onClick={() => update(r.key, { cancel: false })}><Undo2 className="h-3.5 w-3.5" /> Keep</Button>
                      ) : (
                        <Button
                          size="sm" variant="ghost" className="text-red-700!"
                          onClick={() => (r.id && active ? update(r.key, { cancel: true }) : (setRows((rs) => rs.filter((x) => x.key !== r.key)), setDirty(true)))}
                        >
                          <Trash2 className="h-3.5 w-3.5" /> {r.id && active ? "Cancel task" : "Remove"}
                        </Button>
                      ))}
                    </span>
                  </div>
                  <div className="grid gap-3 md:grid-cols-12">
                    <Field label="KRA / KPI" required className="md:col-span-5">
                      <KpiSelect
                        value={r.kpiId} library={library} employee={employee} disabled={fixed}
                        onChange={(kpi) =>
                          update(r.key, {
                            kpiId: kpi?.id ?? "",
                            title: r.title || (kpi?.name ?? ""),
                            expectedOutcome: r.expectedOutcome || (kpi?.target ?? ""),
                            evidenceRequired: r.evidenceRequired || !!kpi?.evidenceRequired,
                          })
                        }
                      />
                    </Field>
                    <Field label="Task title" required className="md:col-span-7">
                      <Input value={r.title} maxLength={200} disabled={fixed} onChange={(e) => update(r.key, { title: e.target.value })} />
                    </Field>
                    {!r.kpiId && policy.exceptionCategories.length > 0 && (
                      <Field label="HR-approved exception category" className="md:col-span-12" hint="Only when no KPI applies.">
                        <Select value={r.exceptionCategory} disabled={fixed} onChange={(e) => update(r.key, { exceptionCategory: e.target.value })}>
                          <option value="">None</option>
                          {policy.exceptionCategories.map((c) => <option key={c}>{c}</option>)}
                        </Select>
                      </Field>
                    )}
                    <Field label="Start date" required className="md:col-span-3">
                      <Input type="date" value={r.startDate} disabled={fixed} onChange={(e) => update(r.key, { startDate: e.target.value })} />
                    </Field>
                    <Field label="Due date" required className="md:col-span-3" hint={r.dueDate > cycle.endDate ? "Continues past the cycle end (cross-cycle task)." : undefined}>
                      <Input type="date" value={r.dueDate} disabled={fixed} onChange={(e) => update(r.key, { dueDate: e.target.value })} />
                    </Field>
                    <Field label="Marks" required className="md:col-span-2" hint={policy.maxMarksPerTask ? `Max ${policy.maxMarksPerTask}` : undefined}>
                      <Input type="number" min={0} step="any" value={r.marks} disabled={fixed} onChange={(e) => update(r.key, { marks: e.target.value })} />
                    </Field>
                    <Field label="Weightage %" required className="md:col-span-2" hint={`${policy.minTaskWeightage}–${policy.maxTaskWeightage}%`}>
                      <Input type="number" min={0} max={100} step="any" value={r.weightage} disabled={fixed} onChange={(e) => update(r.key, { weightage: e.target.value })} />
                    </Field>
                    <div className="flex items-end pb-2 md:col-span-2">
                      <Checkbox label="Evidence required" checked={r.evidenceRequired} disabled={fixed} onChange={(e) => update(r.key, { evidenceRequired: e.target.checked })} />
                    </div>
                    <Field label="Expected outcome" className="md:col-span-6">
                      <Textarea rows={2} value={r.expectedOutcome} maxLength={2000} disabled={fixed} onChange={(e) => update(r.key, { expectedOutcome: e.target.value })} />
                    </Field>
                    <Field label="Description" className="md:col-span-6">
                      <Textarea rows={2} value={r.description} maxLength={4000} disabled={fixed} onChange={(e) => update(r.key, { description: e.target.value })} />
                    </Field>
                  </div>
                </li>
              );
            })}
          </ul>
        )}

        {/* Running weightage total (FR-4.6) */}
        <div
          className={clsx(
            "flex flex-wrap items-center justify-between gap-3 rounded-md border px-4 py-3",
            totalOk ? "border-emerald-200 bg-emerald-50" : "border-amber-200 bg-amber-50",
          )}
          role="status"
        >
          <div>
            <p className="text-sm font-semibold text-slate-900">
              Total weightage: <span className="tabular-nums">{total}%</span> of {expectedAssigned}%
              {otherShare > 0 && (
                <span className="ml-2 text-xs font-normal text-slate-600">
                  (HR reserves {otherShare}% for the employee&apos;s own &quot;other&quot; tasks)
                </span>
              )}
            </p>
            <p className="text-xs text-slate-700">
              {totalOk
                ? `The task set totals exactly ${expectedAssigned}% and can be activated.`
                : total < expectedAssigned
                  ? `${Math.round((expectedAssigned - total) * 100) / 100}% still to allocate. A task set can be activated only at exactly ${expectedAssigned}%.`
                  : `${Math.round((total - expectedAssigned) * 100) / 100}% over. A task set can be activated only at exactly ${expectedAssigned}%.`}
            </p>
          </div>
          {!readOnly && (
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" onClick={() => { setRows((rs) => [...rs, blankRow(cycle)]); setDirty(true); }}>
                <Plus className="h-4 w-4" /> Add task
              </Button>
              {active ? (
                <Button disabled={!dirty || !totalOk} onClick={() => setReviseOpen(true)}>Submit revision…</Button>
              ) : (
                <>
                  <Button variant="secondary" disabled={!rows.length} loading={saveDraft.isPending} onClick={() => saveDraft.mutate()}>Save draft</Button>
                  <Button disabled={!totalOk || !rows.length} loading={activate.isPending} onClick={() => activate.mutate()}>Assign tasks</Button>
                </>
              )}
            </div>
          )}
        </div>

        {!readOnly && (
          <div className="flex flex-wrap items-end gap-2 border-t border-slate-200 pt-3">
            <Field label="Copy task list from" className="w-60">
              <Select value={copyFrom} onChange={(e) => setCopyFrom(e.target.value)}>
                <option value="">Choose a team member…</option>
                {team.filter((t) => t.employee.id !== employee.id && t.taskCount > 0).map((t) => (
                  <option key={t.employee.id} value={t.employee.id}>{t.employee.fullName} ({t.taskCount} tasks)</option>
                ))}
              </Select>
            </Field>
            <Button variant="secondary" disabled={!copyFrom} loading={copy.isPending} onClick={() => copy.mutate()}>Copy in</Button>
            <Button variant="secondary" disabled={!rows.length} onClick={() => { setBulkIds([]); bulk.reset(); setBulkOpen(true); }}>Assign this list to others…</Button>
            {!active && <Button variant="secondary" onClick={() => setCarryOpen(true)}>Carry forward from a previous cycle…</Button>}
          </div>
        )}
      </div>

      <Modal
        open={reviseOpen} onClose={() => setReviseOpen(false)} title="Submit task revision"
        footer={
          <>
            <Button variant="secondary" onClick={() => setReviseOpen(false)}>Cancel</Button>
            <Button disabled={reason.trim().length < 5 || !effectiveDate} loading={revise.isPending} onClick={() => revise.mutate()}>Submit revision</Button>
          </>
        }
      >
        <div className="space-y-3">
          <p className="text-sm text-slate-600">
            Changes to an active task set are versioned and recorded in the audit trail.
            {policy.taskChangeNeedsHrApproval && " If a task already has progress, changes to its weightage, KPI or expected outcome need HR approval."}
          </p>
          <ErrorAlert error={revise.error} />
          <Field label="Reason for the change" required><Textarea value={reason} onChange={(e) => setReason(e.target.value)} maxLength={1000} /></Field>
          <Field label="Effective date" required><Input type="date" value={effectiveDate} onChange={(e) => setEffectiveDate(e.target.value)} /></Field>
        </div>
      </Modal>

      <Modal
        open={bulkOpen} onClose={() => setBulkOpen(false)} title="Assign this task list to other employees" size="lg"
        footer={
          <>
            <Button variant="secondary" onClick={() => setBulkOpen(false)}>Close</Button>
            <Button disabled={!bulkIds.length} loading={bulk.isPending} onClick={() => bulk.mutate()}>Assign to {bulkIds.length || ""} selected</Button>
          </>
        }
      >
        <div className="space-y-3">
          <p className="text-sm text-slate-600">
            Each employee receives their own copy and must total 100% independently. Existing drafts are replaced;
            employees whose task set is already active are skipped. Adjust individual sets afterwards so they reflect each person&apos;s responsibilities.
          </p>
          <ErrorAlert error={bulk.error} />
          <ul className="grid gap-1 sm:grid-cols-2">
            {team.filter((t) => t.employee.id !== employee.id).map((t) => (
              <li key={t.employee.id}>
                <Checkbox
                  label={`${t.employee.fullName} — ${t.taskSetStatus === "ACTIVE" ? "active set" : t.taskSetStatus === "DRAFT" ? "draft" : "not started"}`}
                  checked={bulkIds.includes(t.employee.id)}
                  disabled={t.taskSetStatus === "ACTIVE"}
                  onChange={(e) => setBulkIds((ids) => (e.target.checked ? [...ids, t.employee.id] : ids.filter((x) => x !== t.employee.id)))}
                />
              </li>
            ))}
          </ul>
          <Checkbox label={`Activate immediately (only possible because this list totals ${total}%)`} checked={bulkActivate} disabled={!totalOk} onChange={(e) => setBulkActivate(e.target.checked)} />
          {bulk.data && (
            <ul className="space-y-1 text-sm">
              {bulk.data.map((r) => (
                <li key={r.employeeId} className="flex gap-2">
                  <Badge status={r.outcome === "FAILED" ? "FAILED" : "SUCCESS"}>{r.outcome === "FAILED" ? "Failed" : r.outcome === "ACTIVATED" ? "Assigned" : "Draft saved"}</Badge>
                  <span>{team.find((t) => t.employee.id === r.employeeId)?.employee.fullName}{r.message && ` — ${r.message}`}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </Modal>

      {carryOpen && <CarryForward cycle={cycle} employee={employee} policyReassign={policy.carryForwardPolicy === "REASSIGN_WEIGHTAGE"} onClose={() => setCarryOpen(false)} onDone={refresh} />}
      <TaskDetailModal taskId={detailId} onClose={() => setDetailId(null)} />
    </Card>
  );
}

/** Continue an unfinished task from a finalised cycle (SRS §5.4). */
function CarryForward({
  cycle, employee, policyReassign, onClose, onDone,
}: {
  cycle: Cycle; employee: Employee; policyReassign: boolean; onClose: () => void; onDone: () => void;
}) {
  const { cycles } = useCycle();
  const sources = cycles.filter((c) => ["FINALISED", "CLOSED"].includes(c.status) && c.endDate < cycle.startDate);
  const [sourceId, setSourceId] = useState(sources[0]?.id ?? "");
  const [weights, setWeights] = useState<Record<string, string>>({});
  const { data, isLoading, error } = useQuery({
    queryKey: ["task-set", sourceId, employee.id],
    queryFn: () => api.get<TaskSet>(`/task-sets/${sourceId}/${employee.id}`),
    enabled: !!sourceId,
  });
  const carry = useMutation({
    mutationFn: (task: Task) =>
      api.post(`/tasks/${task.id}/carry-forward`, {
        targetCycleId: cycle.id,
        ...(policyReassign ? { weightage: Number(weights[task.id]) } : {}),
      }),
    onSuccess: onDone,
  });
  const candidates = (data?.tasks ?? []).filter(
    (t) => (t.latestVerifiedPercent ?? 0) < 100 && !["CANCELLED", "CARRIED_FORWARD", "DRAFT"].includes(t.status),
  );

  return (
    <Modal open onClose={onClose} title="Carry forward an unfinished task" size="lg" footer={<Button variant="secondary" onClick={onClose}>Close</Button>}>
      <div className="space-y-3">
        <p className="text-sm text-slate-600">
          The achievement locked in the finalised cycle becomes the baseline here, so only new progress is scored
          in {cycle.name} — the same work is never counted twice.
        </p>
        {sources.length === 0 ? (
          <Empty title="No earlier finalised cycle to carry tasks from." />
        ) : (
          <>
            <Field label="From cycle" className="w-72">
              <Select value={sourceId} onChange={(e) => setSourceId(e.target.value)}>
                {sources.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </Select>
            </Field>
            <ErrorAlert error={carry.error} />
            <Loadable isLoading={isLoading} error={error}>
              {candidates.length === 0 ? (
                <Empty title="No unfinished tasks in that cycle." />
              ) : (
                <ul className="space-y-2">
                  {candidates.map((t) => (
                    <li key={t.id} className="flex flex-wrap items-end justify-between gap-3 rounded-md border border-slate-200 p-3">
                      <div className="min-w-0">
                        <p className="font-medium text-slate-900">{t.title}</p>
                        <p className="text-xs text-slate-600">
                          Verified {t.latestVerifiedPercent ?? 0}% · weightage was {t.weightage}% · due {date(t.dueDate)}
                        </p>
                      </div>
                      <div className="flex items-end gap-2">
                        {policyReassign && (
                          <Field label="New weightage %" className="w-32">
                            <Input type="number" min={0} max={100} step="any" value={weights[t.id] ?? ""} onChange={(e) => setWeights((w) => ({ ...w, [t.id]: e.target.value }))} />
                          </Field>
                        )}
                        <Button
                          disabled={policyReassign && !(Number(weights[t.id]) > 0)}
                          loading={carry.isPending && carry.variables?.id === t.id}
                          onClick={() => carry.mutate(t)}
                        >
                          Carry forward
                        </Button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </Loadable>
          </>
        )}
      </div>
    </Modal>
  );
}

export default function AssignTasksPage() {
  const { cycle } = useCycle();
  const [designationId, setDesignationId] = useState("");
  const [employeeId, setEmployeeId] = useState("");
  const team = useQuery({
    queryKey: ["task-sets", cycle?.id],
    queryFn: () => api.get<TaskSetRow[]>("/task-sets", { cycleId: cycle!.id }),
    enabled: !!cycle,
  });
  const designations = useQuery({ queryKey: ["designations"], queryFn: () => api.get<Designation[]>("/designations"), ...REFERENCE });

  const rows = useMemo(() => team.data ?? [], [team.data]);
  const teamDesignations = (designations.data ?? []).filter((d) => rows.some((r) => r.employee.designationId === d.id));
  const shown = rows.filter((r) => !designationId || r.employee.designationId === designationId);
  const selected = rows.find((r) => r.employee.id === employeeId)?.employee;

  if (!cycle) return <Empty title="No evaluation cycle is available yet." />;

  return (
    <>
      <PageHeader
        title="Assign Tasks"
        description="Select a designation and an employee, then assign tasks linked to HR-approved KRA/KPIs. Designation only narrows the list — choose KPIs that match each person's actual responsibilities."
      />
      {cycle.status !== "OPEN" && (
        <Alert tone="warning" className="mb-4" title={`${cycle.name} is ${cycle.status.replace("_", " ").toLowerCase()}.`}>
          New tasks can be assigned only while a cycle is open. Assignment deadline: {date(cycle.assignmentDeadline)}.
        </Alert>
      )}
      <Loadable isLoading={team.isLoading} error={team.error}>
        <div className="grid gap-4 lg:grid-cols-[18rem_1fr]">
          <Card title="Team" padded={false}>
            <div className="border-b border-slate-200 p-3">
              <Field label="Designation">
                <Select value={designationId} onChange={(e) => setDesignationId(e.target.value)}>
                  <option value="">All designations</option>
                  {teamDesignations.map((d) => <option key={d.id} value={d.id}>{d.title}</option>)}
                </Select>
              </Field>
            </div>
            {shown.length === 0 ? (
              <p className="p-4 text-sm text-slate-500">No employees in your department scope.</p>
            ) : (
              <ul>
                {shown.map((r) => (
                  <li key={r.employee.id}>
                    <button
                      type="button"
                      onClick={() => setEmployeeId(r.employee.id)}
                      aria-current={employeeId === r.employee.id}
                      className={clsx(
                        "block w-full border-b border-slate-100 px-3 py-2.5 text-left hover:bg-slate-50",
                        employeeId === r.employee.id && "bg-brand-50",
                      )}
                    >
                      <span className="block text-sm font-medium text-slate-900">{r.employee.fullName}</span>
                      <span className="block text-xs text-slate-500">{r.employee.designation?.title}</span>
                      <span className="mt-1 flex items-center gap-2 text-xs">
                        <Badge status={r.taskSetStatus}>{r.taskSetStatus === "ACTIVE" ? "Active" : r.taskSetStatus === "DRAFT" ? "Draft" : "Not started"}</Badge>
                        <span className={clsx("tabular-nums", r.taskCount > 0 && r.weightageTotal !== 100 ? "font-medium text-amber-700" : "text-slate-600")}>
                          {r.taskCount} task(s) · {r.weightageTotal}%
                        </span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </Card>
          {selected ? (
            <Editor key={`${cycle.id}:${selected.id}`} cycle={cycle} employee={selected} team={rows} />
          ) : (
            <Empty title="Select an employee to assign or review their tasks." />
          )}
        </div>
      </Loadable>
    </>
  );
}
