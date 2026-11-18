"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { EvidenceList, TaskDetailModal } from "@/components/task-detail";
import {
  Alert, Badge, Button, Card, Empty, ErrorAlert, Field, Input, Loadable, Modal,
  PageHeader, Select, Table, Textarea,
} from "@/components/ui";
import { api } from "@/lib/api";
import { date, dateTime, percent } from "@/lib/format";
import { useCycle } from "@/lib/session";
import type { QueueItem } from "@/lib/types";

type Decision = "APPROVED" | "REVISED" | "SENT_BACK";

function ReviewModal({ item, onClose }: { item: QueueItem; onClose: () => void }) {
  const client = useQueryClient();
  const reported = item.reportedPercent ?? 0;
  const lastVerified = item.task.latestVerifiedPercent ?? 0;
  const [decision, setDecision] = useState<Decision>("APPROVED");
  const [verified, setVerified] = useState(String(reported));
  const [reason, setReason] = useState("");
  const [remarks, setRemarks] = useState("");

  // Opening an update marks it as under review, which locks it for the employee.
  const start = useMutation({ mutationFn: () => api.post(`/verifications/${item.id}/start`) });
  useEffect(() => {
    if (item.status === "SUBMITTED") start.mutate();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item.id]);

  const decide = useMutation({
    mutationFn: () =>
      api.post(`/verifications/${item.id}/decision`, {
        decision,
        remarks: remarks || undefined,
        ...(decision === "REVISED" ? { verifiedPercent: Number(verified), reason } : {}),
      }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ["verification-queue"] });
      void client.invalidateQueries({ queryKey: ["team-summary"] });
      void client.invalidateQueries({ queryKey: ["dashboard"] });
      void client.invalidateQueries({ queryKey: ["task", item.taskId] });
      onClose();
    },
  });

  const v = Number(verified);
  const ready =
    decision === "APPROVED" ||
    (decision === "REVISED" && verified !== "" && v >= 0 && v <= 100 && v !== reported && reason.trim().length > 0) ||
    (decision === "SENT_BACK" && remarks.trim().length > 0);

  return (
    <Modal
      open onClose={onClose} size="lg"
      title={`Verify progress — ${item.employee.fullName}`}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button variant={decision === "SENT_BACK" ? "danger" : "primary"} disabled={!ready} loading={decide.isPending} onClick={() => decide.mutate()}>
            {decision === "APPROVED" ? `Approve ${reported}%` : decision === "REVISED" ? "Record revised percentage" : "Send back to employee"}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <ErrorAlert error={decide.error ?? start.error} />
        <dl className="grid grid-cols-2 gap-x-6 gap-y-2 text-sm sm:grid-cols-4">
          <div className="col-span-2"><dt className="text-xs text-slate-500">Task</dt><dd className="font-medium">{item.task.title}</dd></div>
          <div><dt className="text-xs text-slate-500">Week of</dt><dd>{date(item.weekStart)}{item.isLate && <span className="ml-1 text-xs text-amber-700">(late)</span>}</dd></div>
          <div><dt className="text-xs text-slate-500">Submitted</dt><dd>{dateTime(item.submittedAt)}</dd></div>
          <div><dt className="text-xs text-slate-500">Reported (cumulative)</dt><dd className="text-lg font-semibold tabular-nums">{percent(reported)}</dd></div>
          <div><dt className="text-xs text-slate-500">Last verified</dt><dd className="text-lg font-semibold tabular-nums">{percent(lastVerified)}</dd></div>
          <div><dt className="text-xs text-slate-500">Weightage</dt><dd className="tabular-nums">{item.task.weightage}%</dd></div>
          <div><dt className="text-xs text-slate-500">Version</dt><dd>v{item.version}</dd></div>
        </dl>
        {reported < lastVerified && (
          <Alert tone="warning" title={`Reported progress is lower than the last verified ${lastVerified}%.`}>
            Employee&apos;s explanation: {item.decreaseExplanation ?? "none given"}. Approving accepts the decrease.
          </Alert>
        )}
        <div>
          <p className="text-xs font-medium text-slate-500">Employee remarks</p>
          <p className="mt-1 whitespace-pre-wrap text-sm">{item.remarks || "—"}</p>
        </div>
        <div>
          <p className="mb-1 text-xs font-medium text-slate-500">
            Evidence {item.task.evidenceRequired && <span className="text-red-700">(required for this task)</span>}
          </p>
          <EvidenceList items={item.evidence} />
        </div>

        <fieldset className="rounded-md border border-slate-200 p-3">
          <legend className="px-1 text-sm font-semibold text-slate-900">Decision</legend>
          <div className="flex flex-wrap gap-4">
            {([["APPROVED", "Approve as reported"], ["REVISED", "Revise the verified percentage"], ["SENT_BACK", "Send back for correction"]] as const).map(([value, text]) => (
              <label key={value} className="inline-flex items-center gap-2 text-sm">
                <input type="radio" name="decision" checked={decision === value} onChange={() => setDecision(value)} className="accent-brand-600" />
                {text}
              </label>
            ))}
          </div>
          {decision === "REVISED" && (
            <div className="mt-3 grid gap-3 sm:grid-cols-[10rem_1fr]">
              <Field label="Verified %" required>
                <Input type="number" min={0} max={100} step="any" value={verified} onChange={(e) => setVerified(e.target.value)} />
              </Field>
              <Field label="Reason for the difference" required hint="Recorded with the verification and shown to the employee and HR.">
                <Textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={2000} />
              </Field>
            </div>
          )}
          <Field
            label={decision === "SENT_BACK" ? "What needs to be corrected?" : "Feedback to the employee"}
            required={decision === "SENT_BACK"}
            className="mt-3"
          >
            <Textarea rows={2} value={remarks} onChange={(e) => setRemarks(e.target.value)} maxLength={2000} />
          </Field>
        </fieldset>
      </div>
    </Modal>
  );
}

export default function VerificationPage() {
  const { cycle } = useCycle();
  const [scope, setScope] = useState<"pending" | "all">("pending");
  const [employeeId, setEmployeeId] = useState("");
  const [reviewing, setReviewing] = useState<QueueItem | null>(null);
  const [detailId, setDetailId] = useState<string | null>(null);

  const { data = [], isLoading, error } = useQuery({
    queryKey: ["verification-queue", cycle?.id, scope],
    queryFn: () => api.get<QueueItem[]>("/verifications/queue", { cycleId: cycle?.id, scope }),
    enabled: !!cycle,
  });
  const employees = [...new Map(data.map((d) => [d.employee.id, d.employee])).values()];
  const shown = data.filter((d) => !employeeId || d.employee.id === employeeId);

  if (!cycle) return <Empty title="No evaluation cycle is available yet." />;

  return (
    <>
      <PageHeader
        title="Verify Progress"
        description="Review each weekly update and approve it, revise the verified percentage with a reason, or send it back. Only verified values go on to HR audit and the KPI score. Your own updates are never listed here — they go to your reviewer."
        actions={
          <>
            <Field label="Show" className="w-48">
              <Select value={scope} onChange={(e) => setScope(e.target.value as "pending" | "all")}>
                <option value="pending">Awaiting verification</option>
                <option value="all">All updates</option>
              </Select>
            </Field>
            <Field label="Employee" className="w-52">
              <Select value={employeeId} onChange={(e) => setEmployeeId(e.target.value)}>
                <option value="">All employees</option>
                {employees.map((e) => <option key={e.id} value={e.id}>{e.fullName}</option>)}
              </Select>
            </Field>
          </>
        }
      />
      <Loadable isLoading={isLoading} error={error}>
        {shown.length === 0 ? (
          <Empty title={scope === "pending" ? "Nothing is waiting for your verification." : "No updates match these filters."} />
        ) : (
          <Card padded={false}>
            <Table>
              <thead>
                <tr><th>Employee</th><th>Task</th><th>Week of</th><th>Status</th><th className="text-right">Reported</th><th className="text-right">Verified</th><th>Evidence</th><th /></tr>
              </thead>
              <tbody>
                {shown.map((u) => (
                  <tr key={u.id}>
                    <td className="font-medium text-slate-900">{u.employee.fullName}</td>
                    <td>
                      <button type="button" className="text-left text-brand-600 hover:underline" onClick={() => setDetailId(u.taskId)}>{u.task.title}</button>
                    </td>
                    <td className="whitespace-nowrap">{date(u.weekStart)}</td>
                    <td><Badge status={u.status} />{u.isLate && u.status !== "MISSED" && <span className="ml-1 text-xs text-amber-700">late</span>}</td>
                    <td className="text-right tabular-nums">{percent(u.reportedPercent)}</td>
                    <td className="text-right tabular-nums">{percent(u.verifiedPercent)}</td>
                    <td>{u.evidence.length ? `${u.evidence.length} item(s)` : <span className="text-slate-500">None</span>}</td>
                    <td className="text-right">
                      {(u.status === "SUBMITTED" || u.status === "PENDING_REVIEW") && (
                        <Button size="sm" onClick={() => setReviewing(u)}>Review</Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </Card>
        )}
      </Loadable>
      {reviewing && <ReviewModal key={reviewing.id} item={reviewing} onClose={() => setReviewing(null)} />}
      <TaskDetailModal taskId={detailId} onClose={() => setDetailId(null)} />
    </>
  );
}
