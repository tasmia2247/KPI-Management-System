"use client";

import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { HorizontalBars } from "@/components/charts";
import { ResultDetailModal } from "@/components/result-detail";
import {
  Alert, Badge, Button, Card, Empty, Field, Loadable, PageHeader, Select, Table, Tabs,
} from "@/components/ui";
import { api } from "@/lib/api";
import { dateTime, label, score } from "@/lib/format";
import { REFERENCE, useCycle, useUser } from "@/lib/session";
import type { Decision, Department, ResultRow } from "@/lib/types";

export default function ResultsPage() {
  const user = useUser();
  const { cycle } = useCycle();
  const [tab, setTab] = useState<"results" | "decisions">("results");
  const [departmentId, setDepartmentId] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  const canFilterDepartment = user.role === "HR_ADMIN" || user.role === "MANAGEMENT";

  const departments = useQuery({
    queryKey: ["departments"],
    queryFn: () => api.get<Department[]>("/departments"),
    enabled: canFilterDepartment,
    ...REFERENCE,
  });
  const results = useQuery({
    queryKey: ["results", cycle?.id, departmentId],
    queryFn: () => api.get<ResultRow[]>("/results", { cycleId: cycle!.id, departmentId }),
    enabled: !!cycle,
  });
  const decisions = useQuery({
    queryKey: ["decisions", cycle?.id],
    queryFn: () => api.get<Decision[]>("/management-decisions", { cycleId: cycle?.id }),
    enabled: !!cycle && tab === "decisions" && user.role !== "MANAGER",
  });

  if (!cycle) return <Empty title="No evaluation cycle is available yet." />;
  const rows = results.data ?? [];
  const scored = rows.filter((r) => r.overallScore !== null);
  const finalisedCycle = cycle.status === "FINALISED" || cycle.status === "CLOSED";

  return (
    <>
      <PageHeader
        title="KPI Results"
        description="Calculated only from manager-verified, HR-finalised data. Open a result for the full task breakdown."
        actions={
          canFilterDepartment && (
            <Field label="Department" className="w-56">
              <Select value={departmentId} onChange={(e) => setDepartmentId(e.target.value)}>
                <option value="">All departments</option>
                {(departments.data ?? []).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
              </Select>
            </Field>
          )
        }
      />
      {user.role !== "MANAGER" && (
        <Tabs
          tabs={[{ id: "results", label: "Results" }, { id: "decisions", label: "Decision log" }]}
          value={tab}
          onChange={setTab}
        />
      )}

      {tab === "results" && (
        <Loadable isLoading={results.isLoading} error={results.error}>
          {!finalisedCycle && user.role !== "HR_ADMIN" && (
            <Alert tone="neutral" className="mb-4" title={`${cycle.name} is ${label(cycle.status).toLowerCase()}.`}>
              Final scores are shown only after HR finalises the cycle.
            </Alert>
          )}
          {!finalisedCycle && user.role === "HR_ADMIN" && rows.length > 0 && (
            <Alert tone="info" className="mb-4">
              This cycle is not finalised yet: these results are visible to HR only.
            </Alert>
          )}
          {rows.length === 0 ? (
            <Empty title="No results to show for this cycle." />
          ) : (
            <div className="space-y-4">
              {scored.length > 0 && (
                <Card title="Overall score by employee">
                  <HorizontalBars
                    rows={[...scored].sort((a, b) => b.overallScore! - a.overallScore!).map((r) => ({ employee: r.employeeName, score: r.overallScore }))}
                    labelKey="employee"
                    series={[{ key: "score", label: "Overall score" }]}
                    scoreScale
                  />
                </Card>
              )}
              <Card padded={false}>
                <Table>
                  <thead>
                    <tr><th>Employee</th><th>Designation</th><th>Department</th><th>Status</th><th className="text-right">Overall / 100</th><th>Calculated</th><th /></tr>
                  </thead>
                  <tbody>
                    {rows.map((r) => (
                      <tr key={r.id}>
                        <td className="font-medium text-slate-900">{r.employeeName}<span className="ml-1 text-xs font-normal text-slate-500">{r.employeeCode}</span></td>
                        <td>{r.designation}</td>
                        <td>{r.departmentName}</td>
                        <td><Badge status={r.status} /></td>
                        <td className="text-right text-base font-semibold tabular-nums">{score(r.overallScore)}</td>
                        <td className="whitespace-nowrap text-xs">{dateTime(r.calculatedAt)}{r.runNumber > 1 && ` · run ${r.runNumber}`}</td>
                        <td className="text-right"><Button size="sm" variant="secondary" onClick={() => setOpenId(r.id)}>Open</Button></td>
                      </tr>
                    ))}
                  </tbody>
                </Table>
              </Card>
            </div>
          )}
        </Loadable>
      )}

      {tab === "decisions" && (
        <Loadable isLoading={decisions.isLoading} error={decisions.error}>
          {(decisions.data ?? []).length === 0 ? (
            <Empty title="No management decisions recorded for this cycle.">
              Management records a decision from within an employee&apos;s result.
            </Empty>
          ) : (
            <Card padded={false}>
              <Table>
                <thead><tr><th>Employee</th><th>Department</th><th className="text-right">Score</th><th>Decision</th><th>Note</th><th>Recorded by</th></tr></thead>
                <tbody>
                  {(decisions.data ?? []).map((d) => (
                    <tr key={d.id}>
                      <td className="font-medium text-slate-900">{d.employeeName}</td>
                      <td>{d.departmentName}</td>
                      <td className="text-right tabular-nums">{score(d.overallScore)}</td>
                      <td>{label(d.decisionType)}</td>
                      <td className="max-w-md whitespace-pre-wrap">{d.note}</td>
                      <td className="whitespace-nowrap text-xs">{d.decidedByName}<br />{dateTime(d.decidedAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            </Card>
          )}
        </Loadable>
      )}
      <ResultDetailModal resultId={openId} onClose={() => setOpenId(null)} />
    </>
  );
}
