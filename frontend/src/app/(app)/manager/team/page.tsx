"use client";

import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useState } from "react";
import { TaskDetailModal } from "@/components/task-detail";
import {
  Alert, Badge, Button, Card, Empty, Loadable, Modal, PageHeader, ProgressBar, Table,
} from "@/components/ui";
import { api } from "@/lib/api";
import { date } from "@/lib/format";
import { useCycle } from "@/lib/session";
import type { Employee, TaskSet, TeamSummaryRow } from "@/lib/types";

function EmployeeTasks({ cycleId, employee, onClose }: { cycleId: string; employee: Employee; onClose: () => void }) {
  const [detailId, setDetailId] = useState<string | null>(null);
  const { data, isLoading, error } = useQuery({
    queryKey: ["task-set", cycleId, employee.id],
    queryFn: () => api.get<TaskSet>(`/task-sets/${cycleId}/${employee.id}`),
  });
  return (
    <Modal open onClose={onClose} title={`${employee.fullName} — tasks`} size="xl">
      <Loadable isLoading={isLoading} error={error}>
        {data?.employeeCycle?.auditStatus === "RETURNED" && (
          <Alert tone="warning" className="mb-3" title="HR returned this evaluation for correction">{data.employeeCycle.hrComment}</Alert>
        )}
        {data && data.tasks.length ? (
          <Table>
            <thead><tr><th>Task</th><th>KPI</th><th>Due</th><th className="text-right">Weightage</th><th>Status</th><th>Verified progress</th></tr></thead>
            <tbody>
              {data.tasks.map((t) => (
                <tr key={t.id}>
                  <td><button type="button" className="text-left font-medium text-brand-600 hover:underline" onClick={() => setDetailId(t.id)}>{t.title}</button></td>
                  <td>{t.kpi?.name ?? t.exceptionCategory ?? "—"}</td>
                  <td className="whitespace-nowrap">{date(t.dueDate)}</td>
                  <td className="text-right tabular-nums">{t.weightage}%</td>
                  <td><Badge status={t.status} /></td>
                  <td><ProgressBar value={t.latestVerifiedPercent} baseline={t.baselinePercent} /></td>
                </tr>
              ))}
            </tbody>
          </Table>
        ) : (
          <Empty title="No tasks assigned in this cycle." />
        )}
      </Loadable>
      <TaskDetailModal taskId={detailId} onClose={() => setDetailId(null)} />
    </Modal>
  );
}

export default function TeamPage() {
  const { cycle } = useCycle();
  const [open, setOpen] = useState<Employee | null>(null);
  const { data = [], isLoading, error } = useQuery({
    queryKey: ["team-summary", cycle?.id],
    queryFn: () => api.get<TeamSummaryRow[]>("/verifications/team-summary", { cycleId: cycle!.id }),
    enabled: !!cycle,
  });
  if (!cycle) return <Empty title="No evaluation cycle is available yet." />;

  return (
    <>
      <PageHeader
        title="Team Progress"
        description="Progress of the employees you review in the selected cycle. Verified progress is weighted from manager-verified updates — it is an indication, not a final KPI score."
        actions={<Link href="/manager/verification"><Button variant="secondary">Open verification queue</Button></Link>}
      />
      <Loadable isLoading={isLoading} error={error}>
        {data.length === 0 ? (
          <Empty title="No employees in your review scope." />
        ) : (
          <Card padded={false}>
            <Table>
              <thead>
                <tr>
                  <th>Employee</th><th>Designation</th><th className="text-right">Tasks</th><th className="text-right">Completed</th>
                  <th className="text-right">Overdue</th><th className="text-right">Awaiting verification</th>
                  <th className="text-right">Missed weeks</th><th>Verified progress</th><th />
                </tr>
              </thead>
              <tbody>
                {data.map((r) => (
                  <tr key={r.employee.id}>
                    <td className="font-medium text-slate-900">{r.employee.fullName}</td>
                    <td>{r.employee.designation?.title}</td>
                    <td className="text-right tabular-nums">{r.taskCount}</td>
                    <td className="text-right tabular-nums">{r.completed}</td>
                    <td className={`text-right tabular-nums ${r.overdue ? "font-semibold text-red-700" : ""}`}>{r.overdue}</td>
                    <td className={`text-right tabular-nums ${r.pendingVerification ? "font-semibold text-amber-700" : ""}`}>{r.pendingVerification}</td>
                    <td className={`text-right tabular-nums ${r.missedWeeks ? "font-semibold text-red-700" : ""}`}>{r.missedWeeks}</td>
                    <td><ProgressBar value={r.taskCount ? r.verifiedProgress : null} /></td>
                    <td className="text-right"><Button size="sm" variant="secondary" onClick={() => setOpen(r.employee)}>View tasks</Button></td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </Card>
        )}
      </Loadable>
      {open && <EmployeeTasks cycleId={cycle.id} employee={open} onClose={() => setOpen(null)} />}
    </>
  );
}
