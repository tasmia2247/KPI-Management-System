"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { AuditTrailTable } from "@/components/audit-trail";
import { UpdateHistory } from "@/components/task-detail";
import {
  Alert, Badge, Button, Card, Empty, ErrorAlert, Field, Loadable, Modal, PageHeader,
  Select, Table, Textarea,
} from "@/components/ui";
import { api } from "@/lib/api";
import { date, dateTime, label, percent, score } from "@/lib/format";
import { REFERENCE, useCycle } from "@/lib/session";
import type { AuditDetail, AuditQueueRow, AuditStatus, Department } from "@/lib/types";

type Mode = "finalise" | "return" | "INCOMPLETE" | "NOT_EVALUATED" | "reopen";

const MODE: Record<Mode, { title: string; button: string; help: string; reasonLabel: string; min: number }> = {
  finalise: { title: "Finalise evaluation", button: "Finalise and calculate KPI", help: "Locks the audited inputs, snapshots each task at the cycle cut-off and calculates the weighted KPI score.", reasonLabel: "Audit comment (optional)", min: 0 },
  return: { title: "Return to manager", button: "Return to manager", help: "Sends this record to the manager's correction queue with your comment.", reasonLabel: "What must be corrected?", min: 5 },
  INCOMPLETE: { title: "Mark as Incomplete", button: "Mark Incomplete", help: "Use when there is not enough valid verified data to score fairly. No score is produced — never a misleading zero.", reasonLabel: "Reason", min: 10 },
  NOT_EVALUATED: { title: "Mark as Not Evaluated", button: "Mark Not Evaluated", help: "Use when the employee should not be evaluated this cycle (for example long leave). No score is produced.", reasonLabel: "Reason", min: 10 },
  reopen: { title: "Reopen finalised evaluation", button: "Reopen", help: "Unlocks the inputs for correction. The current result is kept as a superseded run and a new score is calculated when you finalise again.", reasonLabel: "Reason for reopening", min: 10 },
};

function Detail({ id, onClose }: { id: string; onClose: () => void }) {
  const client = useQueryClient();
  const [mode, setMode] = useState<Mode | null>(null);
  const [text, setText] = useState("");
  const [zeroReasons, setZeroReasons] = useState<Record<string, string>>({});
  const { data, isLoading, error } = useQuery({
    queryKey: ["hr-audit", id],
    queryFn: () => api.get<AuditDetail>(`/hr-audit/${id}`),
  });

  const act = useMutation({
    mutationFn: () => {
      switch (mode) {
        case "finalise":
          return api.post(`/hr-audit/${id}/finalise`, {
            comment: text || undefined,
            zeroRules: Object.entries(zeroReasons).filter(([, r]) => r.trim()).map(([taskId, reason]) => ({ taskId, reason })),
          });
        case "return": return api.post(`/hr-audit/${id}/return`, { comment: text });
        case "reopen": return api.post(`/hr-audit/${id}/reopen`, { reason: text });
        default: return api.post(`/hr-audit/${id}/mark`, { status: mode, reason: text });
      }
    },
    onSuccess: () => {
      setMode(null);
      setText("");
      setZeroReasons({});
      for (const key of ["hr-audit", "hr-audit-queue", "results", "dashboard"]) void client.invalidateQueries({ queryKey: [key] });
    },
  });

  const ec = data?.employeeCycle;
  const finalised = ec?.auditStatus === "FINALISED";
  const evaluating = data?.cycle.status === "UNDER_EVALUATION";
  const errors = data?.issues.filter((i) => i.severity === "ERROR") ?? [];
  const warnings = data?.issues.filter((i) => i.severity === "WARNING") ?? [];
  const zeroAllowed = data?.policy.missingDataPolicy === "ZERO_WITH_REASON";
  const unscoredTasks = errors.filter((i) => i.code === "NO_VERIFIED_PROGRESS" && i.taskId);
  const otherErrors = errors.filter((i) => !(i.code === "NO_VERIFIED_PROGRESS" && zeroAllowed));
  const currentResult = data?.results.find((r) => r.isCurrent);

  return (
    <Modal open onClose={onClose} size="xl" title={data ? `${data.employee.fullName} — ${data.cycle.name}` : "Evaluation"}>
      <Loadable isLoading={isLoading} error={error}>
        {data && ec && (
          <div className="space-y-5">
            <div className="flex flex-wrap items-center gap-2">
              <Badge status={ec.auditStatus}>Audit: {label(ec.auditStatus)}</Badge>
              <Badge status={ec.evaluationStatus}>Evaluation: {label(ec.evaluationStatus)}</Badge>
              <Badge status={ec.taskSetStatus}>Task set: {label(ec.taskSetStatus)}</Badge>
              {currentResult && currentResult.overallScore !== null && (
                <span className="ml-2 text-lg font-semibold tabular-nums">{score(currentResult.overallScore)} <span className="text-xs font-normal text-slate-500">/ 100 · run {currentResult.runNumber}</span></span>
              )}
            </div>
            {ec.hrComment && <p className="text-sm text-slate-600">HR comment: {ec.hrComment}</p>}

            <section>
              <h3 className="mb-2 text-sm font-semibold text-slate-900">Compliance check {finalised && <span className="font-normal text-slate-500">(as recorded at finalisation)</span>}</h3>
              {data.issues.length === 0 ? (
                <Alert tone="success">No compliance issues: weightage totals 100%, tasks link to approved KPIs, and progress is verified.</Alert>
              ) : (
                <div className="space-y-2">
                  {errors.length > 0 && (
                    <Alert tone="danger" title={`${errors.length} blocking issue(s)`}>
                      <ul className="mt-1 list-disc pl-4">{errors.map((i, n) => <li key={n}>{i.message}</li>)}</ul>
                    </Alert>
                  )}
                  {warnings.length > 0 && (
                    <Alert tone="warning" title={`${warnings.length} warning(s) for HR judgement`}>
                      <ul className="mt-1 list-disc pl-4">{warnings.map((i, n) => <li key={n}>{i.message}</li>)}</ul>
                    </Alert>
                  )}
                </div>
              )}
            </section>

            <section>
              <h3 className="mb-2 text-sm font-semibold text-slate-900">Tasks and verified progress</h3>
              {data.tasks.length === 0 ? <Empty title="No tasks." /> : (
                <div className="space-y-2">
                  {data.tasks.map((t) => (
                    <details key={t.id} className="rounded-md border border-slate-200">
                      <summary className="flex cursor-pointer flex-wrap items-center justify-between gap-3 px-3 py-2 text-sm">
                        <span className="font-medium text-slate-900">{t.title}</span>
                        <span className="flex flex-wrap items-center gap-3 text-xs text-slate-600">
                          <Badge status={t.status} />
                          <span>{t.kpi ? `${t.kpi.name} v${t.kpiVersion}` : (t.exceptionCategory ?? "No KPI")}</span>
                          <span className="tabular-nums">Weightage {t.weightage}%</span>
                          <span className="tabular-nums">Marks {t.marks}</span>
                          <span className="tabular-nums">Verified at cut-off {percent(t.cutoffAchievement)}</span>
                          <span>{date(t.startDate)} – {date(t.dueDate)}</span>
                        </span>
                      </summary>
                      <div className="border-t border-slate-200 p-3"><UpdateHistory updates={t.updates} /></div>
                    </details>
                  ))}
                </div>
              )}
            </section>

            <section className="no-print flex flex-wrap gap-2 rounded-md border border-slate-200 bg-slate-50 p-3">
              {finalised ? (
                <>
                  <Button variant="secondary" disabled={!evaluating} onClick={() => setMode("reopen")}>Reopen for correction…</Button>
                  {!evaluating && <p className="self-center text-xs text-slate-600">To reopen, first move the cycle back to Under evaluation (Evaluation Cycles).</p>}
                </>
              ) : (
                <>
                  <Button disabled={!evaluating || otherErrors.length > 0} onClick={() => setMode("finalise")}>Finalise…</Button>
                  <Button variant="secondary" onClick={() => setMode("return")}>Return to manager…</Button>
                  <Button variant="secondary" disabled={!evaluating} onClick={() => setMode("INCOMPLETE")}>Mark Incomplete…</Button>
                  <Button variant="secondary" disabled={!evaluating} onClick={() => setMode("NOT_EVALUATED")}>Mark Not Evaluated…</Button>
                  {!evaluating && <p className="self-center text-xs text-slate-600">Finalisation opens when the cycle is Under evaluation.</p>}
                  {evaluating && otherErrors.length > 0 && <p className="self-center text-xs text-slate-600">Resolve the blocking issues, or mark the evaluation Incomplete / Not Evaluated.</p>}
                </>
              )}
            </section>

            {data.results.length > 0 && (
              <section>
                <h3 className="mb-2 text-sm font-semibold text-slate-900">Calculation runs</h3>
                <Table>
                  <thead><tr><th>Run</th><th>Status</th><th className="text-right">Score</th><th>Calculated</th><th>Current</th><th>Note</th></tr></thead>
                  <tbody>
                    {data.results.map((r) => (
                      <tr key={r.id}>
                        <td>#{r.runNumber}</td><td><Badge status={r.status} /></td>
                        <td className="text-right tabular-nums">{score(r.overallScore)}</td>
                        <td>{dateTime(r.calculatedAt)}</td><td>{r.isCurrent ? "Yes" : "Superseded"}</td><td>{r.reason ?? "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </Table>
              </section>
            )}

            <details className="rounded-md border border-slate-200">
              <summary className="cursor-pointer px-3 py-2 text-sm font-semibold text-slate-900">
                Full audit trail ({data.trail.length} entries)
              </summary>
              <div className="border-t border-slate-200"><AuditTrailTable entries={data.trail} /></div>
            </details>
          </div>
        )}
      </Loadable>

      {mode && (
        <Modal
          open onClose={() => setMode(null)} title={MODE[mode].title}
          footer={
            <>
              <Button variant="secondary" onClick={() => setMode(null)}>Cancel</Button>
              <Button
                variant={mode === "finalise" ? "primary" : mode === "reopen" ? "danger" : "primary"}
                disabled={text.trim().length < MODE[mode].min || (mode === "finalise" && unscoredTasks.some((i) => (zeroReasons[i.taskId!] ?? "").trim().length < 10))}
                loading={act.isPending}
                onClick={() => act.mutate()}
              >
                {MODE[mode].button}
              </Button>
            </>
          }
        >
          <div className="space-y-3">
            <p className="text-sm text-slate-700">{MODE[mode].help}</p>
            <ErrorAlert error={act.error} />
            {mode === "finalise" && unscoredTasks.length > 0 && (
              <Alert tone="warning" title="Zero-achievement rule">
                These tasks have no verified progress. Policy allows scoring them as zero only with a recorded reason for each:
                {unscoredTasks.map((i) => (
                  <Field key={i.taskId} label={data?.tasks.find((t) => t.id === i.taskId)?.title ?? "Task"} required className="mt-2">
                    <Textarea rows={2} value={zeroReasons[i.taskId!] ?? ""} onChange={(e) => setZeroReasons((z) => ({ ...z, [i.taskId!]: e.target.value }))} placeholder="Reason (at least 10 characters)" />
                  </Field>
                ))}
              </Alert>
            )}
            <Field label={MODE[mode].reasonLabel} required={MODE[mode].min > 0}>
              <Textarea value={text} onChange={(e) => setText(e.target.value)} maxLength={2000} />
            </Field>
          </div>
        </Modal>
      )}
    </Modal>
  );
}

export default function AuditPage() {
  const { cycle } = useCycle();
  const client = useQueryClient();
  const [departmentId, setDepartmentId] = useState("");
  const [status, setStatus] = useState<AuditStatus | "">("");
  const [openId, setOpenId] = useState<string | null>(null);

  const departments = useQuery({ queryKey: ["departments"], queryFn: () => api.get<Department[]>("/departments"), ...REFERENCE });
  const queue = useQuery({
    queryKey: ["hr-audit-queue", cycle?.id, departmentId, status],
    queryFn: () => api.get<AuditQueueRow[]>("/hr-audit/queue", { cycleId: cycle!.id, departmentId, auditStatus: status }),
    enabled: !!cycle,
  });
  const refresh = useMutation({
    mutationFn: () => api.post<{ checked: number; flagged: number }>(`/hr-audit/refresh?cycleId=${cycle!.id}`),
    onSuccess: () => client.invalidateQueries({ queryKey: ["hr-audit-queue"] }),
  });

  if (!cycle) return <Empty title="No evaluation cycle is available yet." />;
  const rows = queue.data ?? [];

  return (
    <>
      <PageHeader
        title="Audit & Finalise"
        description="Review manager-verified progress and compliance for each employee, return non-compliant records to the manager, then finalise. Only finalised data is used to calculate the KPI score."
        actions={
          <>
            <Field label="Department" className="w-52">
              <Select value={departmentId} onChange={(e) => setDepartmentId(e.target.value)}>
                <option value="">All departments</option>
                {(departments.data ?? []).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
              </Select>
            </Field>
            <Field label="Audit status" className="w-44">
              <Select value={status} onChange={(e) => setStatus(e.target.value as AuditStatus | "")}>
                <option value="">All</option>
                {["PENDING", "FLAGGED", "RETURNED", "REOPENED", "FINALISED"].map((s) => <option key={s} value={s}>{label(s)}</option>)}
              </Select>
            </Field>
            <Button variant="secondary" loading={refresh.isPending} onClick={() => refresh.mutate()}>Re-run compliance checks</Button>
          </>
        }
      />
      {cycle.status === "OPEN" && (
        <Alert tone="info" className="mb-4">
          {cycle.name} is still open. You can review records and return items to managers now; finalisation opens once you start the evaluation under Evaluation Cycles.
        </Alert>
      )}
      {refresh.data && <Alert tone="success" className="mb-4">Checked {refresh.data.checked} evaluation(s); {refresh.data.flagged} have blocking issues.</Alert>}
      <ErrorAlert error={refresh.error} className="mb-4" />
      <Loadable isLoading={queue.isLoading} error={queue.error}>
        {rows.length === 0 ? (
          <Empty title="No employee evaluations match these filters.">Evaluations appear here once managers have started assigning tasks.</Empty>
        ) : (
          <Card padded={false}>
            <Table>
              <thead>
                <tr><th>Employee</th><th>Department</th><th>Task set</th><th>Audit status</th><th>Evaluation</th><th className="text-right">Blocking</th><th className="text-right">Warnings</th><th className="text-right">Score</th><th /></tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td className="font-medium text-slate-900">{r.employee?.fullName}<span className="ml-1 text-xs font-normal text-slate-500">{r.employee?.employeeCode}</span></td>
                    <td>{r.employee?.department?.name}</td>
                    <td><Badge status={r.taskSetStatus} /></td>
                    <td><Badge status={r.auditStatus} /></td>
                    <td><Badge status={r.evaluationStatus} /></td>
                    <td className={`text-right tabular-nums ${r.errorCount ? "font-semibold text-red-700" : ""}`}>{r.errorCount}</td>
                    <td className={`text-right tabular-nums ${r.warningCount ? "text-amber-700" : ""}`}>{r.warningCount}</td>
                    <td className="text-right font-semibold tabular-nums">{score(r.result?.overallScore)}</td>
                    <td className="text-right"><Button size="sm" onClick={() => setOpenId(r.id)}>Open</Button></td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </Card>
        )}
      </Loadable>
      {openId && <Detail key={openId} id={openId} onClose={() => setOpenId(null)} />}
    </>
  );
}
