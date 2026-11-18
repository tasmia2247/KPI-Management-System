"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { api } from "@/lib/api";
import { date, dateTime, label } from "@/lib/format";
import { REFERENCE, useUser } from "@/lib/session";
import type { ChangeRequest, Library, TaskChangeRequest } from "@/lib/types";
import {
  Badge, Button, Card, Empty, ErrorAlert, Field, Loadable, Modal, Table, Tabs, Textarea,
} from "./ui";

type Target = { kind: "library" | "task"; id: string; summary: string };

/**
 * Library requests (new/changed KRA/KPI) and task revisions that need HR
 * approval. HR decides; managers see the status of what they submitted.
 */
export function RequestsView() {
  const user = useUser();
  const client = useQueryClient();
  const isHr = user.role === "HR_ADMIN";
  const [tab, setTab] = useState<"library" | "task">("library");
  const [target, setTarget] = useState<Target | null>(null);
  const [comment, setComment] = useState("");

  const libraryRequests = useQuery({
    queryKey: ["library-requests"],
    queryFn: () => api.get<ChangeRequest[]>("/library/requests"),
  });
  const taskRequests = useQuery({
    queryKey: ["task-change-requests"],
    queryFn: () => api.get<TaskChangeRequest[]>("/task-change-requests"),
  });
  const library = useQuery({ queryKey: ["library"], queryFn: () => api.get<Library>("/library"), ...REFERENCE });

  const decide = useMutation({
    mutationFn: (decision: "APPROVED" | "REJECTED") =>
      api.post(
        target!.kind === "library"
          ? `/library/requests/${target!.id}/decision`
          : `/task-change-requests/${target!.id}/decision`,
        { decision, comment: comment || undefined },
      ),
    onSuccess: () => {
      setTarget(null);
      setComment("");
      for (const key of ["library-requests", "task-change-requests", "library", "dashboard", "task-sets"]) {
        void client.invalidateQueries({ queryKey: [key] });
      }
    },
  });

  const targetName = (r: ChangeRequest) => {
    if (r.type === "CHANGE_KPI") return library.data?.kpis.find((k) => k.id === r.targetId)?.name;
    if (r.type === "CHANGE_KRA") return library.data?.kras.find((k) => k.id === r.targetId)?.name;
    return undefined;
  };
  const pending = (rows?: { status: string }[]) => (rows ?? []).filter((r) => r.status === "PENDING").length;

  return (
    <>
      <Tabs
        tabs={[
          { id: "library", label: "KRA/KPI library requests", count: pending(libraryRequests.data) },
          { id: "task", label: "Task revisions", count: pending(taskRequests.data) },
        ]}
        value={tab}
        onChange={setTab}
      />

      {tab === "library" && (
        <Loadable isLoading={libraryRequests.isLoading} error={libraryRequests.error}>
          {(libraryRequests.data ?? []).length === 0 ? (
            <Empty title="No library requests.">
              {isHr ? "Managers can propose new or changed KRAs/KPIs from the library screen." : "Use the KRA/KPI Library screen to request a new or changed definition."}
            </Empty>
          ) : (
            <Card padded={false}>
              <Table>
                <thead><tr><th>Submitted</th><th>Request</th><th>Proposed definition</th><th>Justification</th><th>Status</th><th /></tr></thead>
                <tbody>
                  {(libraryRequests.data ?? []).map((r) => (
                    <tr key={r.id}>
                      <td className="whitespace-nowrap">{dateTime(r.createdAt)}</td>
                      <td className="whitespace-nowrap">{label(r.type)}{targetName(r) && <p className="text-xs text-slate-500">of {targetName(r)}</p>}</td>
                      <td className="min-w-56">
                        <p className="font-medium text-slate-900">{String(r.payload.code ?? "")} {String(r.payload.name ?? "")}</p>
                        {r.payload.target ? <p className="text-xs text-slate-600">Target: {String(r.payload.target)}</p> : null}
                        {r.payload.measurementDefinition ? <p className="text-xs text-slate-600">{String(r.payload.measurementDefinition)}</p> : null}
                      </td>
                      <td className="max-w-sm whitespace-pre-wrap">{r.justification}</td>
                      <td><Badge status={r.status} />{r.reviewComment && <p className="mt-1 max-w-xs text-xs text-slate-600">HR: {r.reviewComment}</p>}</td>
                      <td className="text-right">
                        {isHr && r.status === "PENDING" && (
                          <Button size="sm" onClick={() => setTarget({ kind: "library", id: r.id, summary: `${label(r.type)} — ${String(r.payload.name ?? "")}` })}>Decide</Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            </Card>
          )}
        </Loadable>
      )}

      {tab === "task" && (
        <Loadable isLoading={taskRequests.isLoading} error={taskRequests.error}>
          {(taskRequests.data ?? []).length === 0 ? (
            <Empty title="No task revisions needing approval.">
              A revision needs HR approval when it changes weightage, KPI or expected outcome on a task that already has progress.
            </Empty>
          ) : (
            <Card padded={false}>
              <Table>
                <thead><tr><th>Submitted</th><th>Employee</th><th>Cycle</th><th>Proposed task set</th><th>Reason</th><th>Effective</th><th>Status</th><th /></tr></thead>
                <tbody>
                  {(taskRequests.data ?? []).map((r) => (
                    <tr key={r.id}>
                      <td className="whitespace-nowrap">{dateTime(r.createdAt)}</td>
                      <td className="font-medium text-slate-900">{r.employeeCycle.employee.fullName}</td>
                      <td>{r.employeeCycle.cycle.name}</td>
                      <td className="min-w-56">
                        <ul className="text-xs text-slate-700">
                          {r.payload.map((t, i) => (
                            <li key={i} className={t.cancel ? "text-red-700 line-through" : ""}>
                              {String(t.title)} — {String(t.weightage)}%{!t.id && " (new)"}
                            </li>
                          ))}
                        </ul>
                      </td>
                      <td className="max-w-xs whitespace-pre-wrap">{r.reason}</td>
                      <td className="whitespace-nowrap">{date(r.effectiveDate)}</td>
                      <td><Badge status={r.status} />{r.reviewComment && <p className="mt-1 max-w-xs text-xs text-slate-600">HR: {r.reviewComment}</p>}</td>
                      <td className="text-right">
                        {isHr && r.status === "PENDING" && (
                          <Button size="sm" onClick={() => setTarget({ kind: "task", id: r.id, summary: `Task revision — ${r.employeeCycle.employee.fullName}` })}>Decide</Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            </Card>
          )}
        </Loadable>
      )}

      <Modal
        open={!!target}
        onClose={() => setTarget(null)}
        title={target?.summary ?? ""}
        footer={
          <>
            <Button variant="secondary" onClick={() => setTarget(null)}>Cancel</Button>
            <Button variant="danger" disabled={!comment.trim()} loading={decide.isPending && decide.variables === "REJECTED"} onClick={() => decide.mutate("REJECTED")}>Reject</Button>
            <Button loading={decide.isPending && decide.variables === "APPROVED"} onClick={() => decide.mutate("APPROVED")}>Approve and apply</Button>
          </>
        }
      >
        <div className="space-y-3">
          <p className="text-sm text-slate-600">
            {target?.kind === "library"
              ? "Approving publishes the proposal to the approved library as a new version."
              : "Approving applies the revision to the employee's active task set and records new task versions."}
          </p>
          <ErrorAlert error={decide.error} />
          <Field label="Comment" hint="Required when rejecting. Sent to the requesting manager.">
            <Textarea value={comment} onChange={(e) => setComment(e.target.value)} maxLength={2000} />
          </Field>
        </div>
      </Modal>
    </>
  );
}
