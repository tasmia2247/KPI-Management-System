"use client";

import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { HorizontalBars, TrendLine } from "@/components/charts";
import {
  Alert, Badge, Card, Empty, Loadable, PageHeader, ProgressBar, Stat, Table,
} from "@/components/ui";
import { api } from "@/lib/api";
import { date, label, ROLE_LABEL, score, WEEKDAYS } from "@/lib/format";
import { useCycle, useUser } from "@/lib/session";
import type { Cycle, Role, TaskStatus } from "@/lib/types";

type Counts = Record<string, number>;

interface Personal {
  tasks: { id: string; title: string; status: TaskStatus; dueDate: string; weightage: number; latestVerifiedPercent: number | null }[];
  upcoming: { id: string; title: string; dueDate: string }[];
  overdue: { id: string; title: string; dueDate: string }[];
  sentBack: number;
  submittedThisWeek: number;
  dueThisWeek: number;
  verifiedProgress: number;
}

interface Dashboard {
  role: Role;
  cycle: Cycle | null;
  personal?: Personal | null;
  manager?: {
    teamSize: number; setsActive: number; setsNotActivated: { id: string; fullName: string }[];
    pendingVerification: number; missedUpdates: number; returnedByHr: number; taskStatus: Counts;
    overdue: { id: string; title: string; dueDate: string; employee: string }[];
  } | null;
  hr?: {
    employees: number; setsActive: number; setsDraft: number; setsNotStarted: number;
    auditStatus: Counts; evaluationStatus: Counts; pendingEvaluation: number; taskStatus: Counts;
    missedUpdates: number; awaitingVerification: number; pendingKpiRequests: number; pendingTaskRevisions: number;
  } | null;
  management?: {
    cycle: Cycle | null; organisationScore?: number | null; evaluated?: number; notScored?: number;
    departments?: { department: string; score: number | null; evaluated: number }[];
    distribution?: { range: string; employees: number }[];
    employees?: { resultId: string; employee: string; department: string; score: number | null }[];
    trend?: { cycle: string; type: string; score: number | null; evaluated: number }[];
  };
  admin?: {
    users: number; activeUsers: number; lockedUsers: number; pendingPasswordChange: number;
    byRole: Counts; securityLast7Days: Counts;
  };
}

function StatusCounts({ counts }: { counts: Counts }) {
  const entries = Object.entries(counts);
  if (!entries.length) return <p className="text-sm text-slate-500">Nothing yet.</p>;
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-2">
      {entries.map(([status, n]) => (
        <li key={status} className="flex items-center gap-1.5 text-sm">
          <Badge status={status} />
          <span className="font-semibold tabular-nums text-slate-900">{n}</span>
        </li>
      ))}
    </ul>
  );
}

function PersonalPanel({ data, cycle }: { data: Personal; cycle: Cycle }) {
  if (!data.tasks.length) {
    return <Empty title="No tasks assigned to you in this cycle yet.">Your manager assigns tasks after HR opens the cycle.</Empty>;
  }
  const outstanding = Math.max(0, data.dueThisWeek - data.submittedThisWeek);
  return (
    <div className="space-y-4">
      {data.sentBack > 0 && (
        <Alert tone="warning" title={`${data.sentBack} update(s) were sent back by your manager.`}>
          <Link href="/my/tasks" className="font-medium underline">Review the feedback and resubmit.</Link>
        </Alert>
      )}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="My tasks" value={data.tasks.length} />
        <Stat
          label="This week's updates"
          value={`${data.submittedThisWeek} / ${data.dueThisWeek}`}
          hint={outstanding ? `${outstanding} still to submit — due ${WEEKDAYS[cycle.weeklySubmissionDay]}` : "All submitted"}
          tone={outstanding ? "warning" : "success"}
        />
        <Stat label="Overdue tasks" value={data.overdue.length} tone={data.overdue.length ? "danger" : "neutral"} />
        <Stat label="Verified progress" value={`${data.verifiedProgress}%`} hint="Weighted, from manager-verified updates. Not a final score." tone="info" />
      </div>
      <Card title="My tasks" padded={false} actions={<Link href="/my/tasks" className="text-sm font-medium text-brand-600 hover:underline">Submit weekly progress →</Link>}>
        <Table>
          <thead><tr><th>Task</th><th>Status</th><th>Due</th><th className="text-right">Weightage</th><th>Verified progress</th></tr></thead>
          <tbody>
            {data.tasks.map((t) => (
              <tr key={t.id}>
                <td className="font-medium text-slate-900">{t.title}</td>
                <td><Badge status={t.status} /></td>
                <td className="whitespace-nowrap">{date(t.dueDate)}</td>
                <td className="text-right tabular-nums">{t.weightage}%</td>
                <td><ProgressBar value={t.latestVerifiedPercent} /></td>
              </tr>
            ))}
          </tbody>
        </Table>
      </Card>
    </div>
  );
}

function ManagerPanel({ data }: { data: NonNullable<Dashboard["manager"]> }) {
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Team members" value={data.teamSize} hint={`${data.setsActive} with an active task set`} />
        <Stat label="Awaiting my verification" value={data.pendingVerification} tone={data.pendingVerification ? "warning" : "neutral"} />
        <Stat label="Missed weekly updates" value={data.missedUpdates} tone={data.missedUpdates ? "danger" : "neutral"} />
        <Stat label="Returned by HR" value={data.returnedByHr} tone={data.returnedByHr ? "warning" : "neutral"} />
      </div>
      {data.pendingVerification > 0 && (
        <Alert tone="info">
          {data.pendingVerification} progress update(s) are waiting for you.{" "}
          <Link href="/manager/verification" className="font-medium underline">Open the verification queue</Link>
        </Alert>
      )}
      {data.setsNotActivated.length > 0 && (
        <Alert tone="warning" title="Task sets not yet activated">
          {data.setsNotActivated.map((e) => e.fullName).join(", ")}.{" "}
          <Link href="/manager/assign" className="font-medium underline">Assign tasks</Link>
        </Alert>
      )}
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Team task status"><StatusCounts counts={data.taskStatus} /></Card>
        <Card title="Overdue tasks" padded={false}>
          {data.overdue.length ? (
            <Table>
              <thead><tr><th>Employee</th><th>Task</th><th>Due</th></tr></thead>
              <tbody>
                {data.overdue.map((t) => (
                  <tr key={t.id}><td>{t.employee}</td><td>{t.title}</td><td className="whitespace-nowrap">{date(t.dueDate)}</td></tr>
                ))}
              </tbody>
            </Table>
          ) : <p className="p-4 text-sm text-slate-500">No overdue tasks.</p>}
        </Card>
      </div>
    </div>
  );
}

function HrPanel({ data }: { data: NonNullable<Dashboard["hr"]> }) {
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Employees in scope" value={data.employees} hint={`${data.setsActive} active task sets · ${data.setsDraft} draft · ${data.setsNotStarted} not started`} />
        <Stat label="Pending evaluation" value={data.pendingEvaluation} hint="Active task sets awaiting HR finalisation" tone={data.pendingEvaluation ? "info" : "neutral"} />
        <Stat label="Awaiting manager verification" value={data.awaitingVerification} tone={data.awaitingVerification ? "warning" : "neutral"} />
        <Stat label="Missed weekly updates" value={data.missedUpdates} tone={data.missedUpdates ? "danger" : "neutral"} />
      </div>
      {(data.pendingKpiRequests > 0 || data.pendingTaskRevisions > 0) && (
        <Alert tone="warning" title="Approvals waiting for HR">
          {data.pendingKpiRequests} KRA/KPI request(s) and {data.pendingTaskRevisions} task revision(s).{" "}
          <Link href="/hr/requests" className="font-medium underline">Review approvals</Link>
        </Alert>
      )}
      <div className="grid gap-4 lg:grid-cols-3">
        <Card title="Audit queue" actions={<Link href="/hr/audit" className="text-sm font-medium text-brand-600 hover:underline">Open →</Link>}>
          <StatusCounts counts={data.auditStatus} />
        </Card>
        <Card title="Evaluation outcome"><StatusCounts counts={data.evaluationStatus} /></Card>
        <Card title="Task status"><StatusCounts counts={data.taskStatus} /></Card>
      </div>
    </div>
  );
}

function ManagementPanel({ data }: { data: NonNullable<Dashboard["management"]> }) {
  if (!data.cycle) {
    return <Empty title="No finalised cycle yet.">Performance results appear here after HR finalises an evaluation cycle.</Empty>;
  }
  return (
    <div className="space-y-4">
      <Alert tone="info">
        Showing finalised results for <strong>{data.cycle.name}</strong>. Department and organisation scores are
        the simple average of finalised employee scores; Incomplete and Not Evaluated records are excluded.
      </Alert>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Organisation score / 100" value={score(data.organisationScore)} tone="info" />
        <Stat label="Employees scored" value={data.evaluated ?? 0} />
        <Stat label="Not scored" value={data.notScored ?? 0} hint="Incomplete or Not Evaluated" />
        <Stat label="Departments" value={data.departments?.length ?? 0} />
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Score by department">
          <HorizontalBars rows={data.departments ?? []} labelKey="department" series={[{ key: "score", label: "Department score" }]} scoreScale />
        </Card>
        <Card title="Trend across finalised cycles">
          {(data.trend?.length ?? 0) > 1 ? (
            <TrendLine rows={data.trend ?? []} labelKey="cycle" series={[{ key: "score", label: "Organisation score" }]} />
          ) : (
            <p className="text-sm text-slate-500">
              A trend line appears once two or more cycles are finalised.
              {data.trend?.[0] && ` ${data.trend[0].cycle}: ${score(data.trend[0].score)}.`}
            </p>
          )}
        </Card>
        <Card title="Score by employee" className="lg:col-span-2" actions={<Link href="/results" className="text-sm font-medium text-brand-600 hover:underline">Results and decisions →</Link>}>
          <HorizontalBars rows={data.employees ?? []} labelKey="employee" series={[{ key: "score", label: "Overall score" }]} scoreScale />
        </Card>
        <Card title="Score distribution" padded={false} className="lg:col-span-2">
          <Table>
            <thead><tr><th>Score range</th><th className="text-right">Employees</th></tr></thead>
            <tbody>
              {(data.distribution ?? []).map((b) => (
                <tr key={b.range}><td>{b.range}</td><td className="text-right tabular-nums">{b.employees}</td></tr>
              ))}
            </tbody>
          </Table>
        </Card>
      </div>
    </div>
  );
}

function AdminPanel({ data }: { data: NonNullable<Dashboard["admin"]> }) {
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="User accounts" value={data.users} hint={`${data.activeUsers} active`} />
        <Stat label="Locked accounts" value={data.lockedUsers} tone={data.lockedUsers ? "danger" : "neutral"} />
        <Stat label="Must change password" value={data.pendingPasswordChange} />
        <Stat label="Failed sign-ins (7 days)" value={data.securityLast7Days.LOGIN_FAILED ?? 0} tone={(data.securityLast7Days.LOGIN_FAILED ?? 0) > 20 ? "warning" : "neutral"} />
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Accounts by role" padded={false}>
          <Table>
            <tbody>
              {Object.entries(data.byRole).map(([role, n]) => (
                <tr key={role}><td>{ROLE_LABEL[role as Role]}</td><td className="text-right tabular-nums">{n}</td></tr>
              ))}
            </tbody>
          </Table>
        </Card>
        <Card title="Security events, last 7 days" padded={false}>
          <Table>
            <tbody>
              {Object.entries(data.securityLast7Days).map(([action, n]) => (
                <tr key={action}><td>{label(action)}</td><td className="text-right tabular-nums">{n}</td></tr>
              ))}
              {!Object.keys(data.securityLast7Days).length && <tr><td className="text-slate-500">No events.</td></tr>}
            </tbody>
          </Table>
        </Card>
      </div>
      <Alert tone="neutral">
        As Super Admin you manage accounts and technical settings. KPI policy, achievements and scores are
        governed by HR and are not available to this role.
      </Alert>
    </div>
  );
}

export default function DashboardPage() {
  const user = useUser();
  const { cycle, isLoading: cyclesLoading } = useCycle();
  const { data, isLoading, error } = useQuery({
    queryKey: ["dashboard", cycle?.id ?? null],
    queryFn: () => api.get<Dashboard>("/dashboard", { cycleId: cycle?.id }),
    enabled: !cyclesLoading,
  });

  return (
    <>
      <PageHeader
        title={`Welcome, ${user.displayName}`}
        description={
          cycle
            ? `${ROLE_LABEL[user.role]} · ${cycle.name} is ${label(cycle.status).toLowerCase()} (${date(cycle.startDate)} – ${date(cycle.endDate)}).`
            : `${ROLE_LABEL[user.role]} · No evaluation cycle has been opened yet.`
        }
      />
      <Loadable isLoading={isLoading || cyclesLoading} error={error}>
        {data && (
          <div className="space-y-6">
            {data.admin && <AdminPanel data={data.admin} />}
            {data.management && <ManagementPanel data={data.management} />}
            {data.hr && <HrPanel data={data.hr} />}
            {data.manager && <ManagerPanel data={data.manager} />}
            {data.personal && cycle && (
              <section>
                {(data.hr || data.manager) && <h2 className="mb-3 text-base font-semibold text-slate-900">My own tasks</h2>}
                <PersonalPanel data={data.personal} cycle={cycle} />
              </section>
            )}
            {!cycle && user.role !== "MANAGEMENT" && (
              <Empty title="No evaluation cycle is open.">
                {user.role === "HR_ADMIN" || user.role === "SUPER_ADMIN" ? "Create and open a cycle under Evaluation Cycles." : "HR will open the next evaluation cycle."}
              </Empty>
            )}
          </div>
        )}
      </Loadable>
    </>
  );
}
