"use client";

import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { ReportView } from "@/components/report-view";
import { Empty, Field, Loadable, PageHeader, Select } from "@/components/ui";
import { api } from "@/lib/api";
import { REFERENCE, useCycle, useUser } from "@/lib/session";
import type { Department, Employee, ReportTable } from "@/lib/types";

const REPORTS: Record<string, { title: string; about: string; needsCycle: boolean }> = {
  "performance-matrix": { title: "Employee performance matrix", about: "Tasks, KRA/KPI, weightage, achievement, weighted score and overall score.", needsCycle: true },
  "employee-scores": { title: "Employee KPI scores", about: "Overall score per employee, with a chart.", needsCycle: true },
  "department-comparison": { title: "Department comparison", about: "Department scores side by side.", needsCycle: true },
  trends: { title: "Trend across cycles", about: "Score trend for the organisation, a department or an employee.", needsCycle: false },
  "weekly-submissions": { title: "Weekly submissions", about: "Submitted, late and missed weekly updates.", needsCycle: true },
  "overdue-tasks": { title: "Overdue tasks", about: "Tasks past their due date.", needsCycle: true },
  audit: { title: "HR audit report", about: "Flagged, returned, compliant and finalised evaluations with reasons.", needsCycle: true },
  "cycle-completion": { title: "Cycle completion", about: "Assignment, progress and evaluation status by department.", needsCycle: true },
};

export default function ReportsPage() {
  const user = useUser();
  const { cycle } = useCycle();
  const [name, setName] = useState("");
  const [departmentId, setDepartmentId] = useState("");
  const [employeeId, setEmployeeId] = useState("");
  const [scope, setScope] = useState<"organisation" | "department" | "employee">(
    user.role === "EMPLOYEE" ? "employee" : user.role === "MANAGER" ? "department" : "organisation",
  );
  const wide = user.role === "HR_ADMIN" || user.role === "MANAGEMENT";

  const available = useQuery({ queryKey: ["reports", "available"], queryFn: () => api.get<string[]>("/reports"), ...REFERENCE });
  const departments = useQuery({ queryKey: ["departments"], queryFn: () => api.get<Department[]>("/departments"), enabled: wide, ...REFERENCE });
  const employees = useQuery({ queryKey: ["employees"], queryFn: () => api.get<Employee[]>("/employees"), enabled: user.role !== "EMPLOYEE", ...REFERENCE });

  const selected = name || available.data?.[0] || "";
  const meta = REPORTS[selected];
  const isTrend = selected === "trends";
  const query: Record<string, string | undefined> = isTrend
    ? {
        scope,
        departmentId: scope === "department" ? departmentId || undefined : undefined,
        employeeId: scope === "employee" ? employeeId || undefined : undefined,
      }
    : {
        cycleId: cycle?.id,
        departmentId: wide && departmentId ? departmentId : undefined,
        employeeId: selected === "performance-matrix" && employeeId ? employeeId : undefined,
      };
  const ready =
    !!selected &&
    (!meta?.needsCycle || !!cycle) &&
    !(isTrend && scope === "employee" && user.role !== "EMPLOYEE" && !employeeId) &&
    !(isTrend && scope === "department" && wide && !departmentId);

  const report = useQuery({
    queryKey: ["report", selected, query],
    queryFn: () => api.get<ReportTable>(`/reports/${selected}`, query),
    enabled: ready,
  });

  return (
    <>
      <PageHeader
        title="Reports"
        description="Every report shows its cycle, when it was generated and by whom. Exports to PDF and Excel contain exactly what your role is permitted to see."
      />
      <Loadable isLoading={available.isLoading} error={available.error}>
        <div className="mb-4 flex flex-wrap items-end gap-3">
          <Field label="Report" className="w-72" hint={meta?.about}>
            <Select value={selected} onChange={(e) => setName(e.target.value)}>
              {(available.data ?? []).map((r) => <option key={r} value={r}>{REPORTS[r]?.title ?? r}</option>)}
            </Select>
          </Field>
          {isTrend && user.role !== "EMPLOYEE" && (
            <Field label="Trend for" className="w-44">
              <Select value={scope} onChange={(e) => setScope(e.target.value as typeof scope)}>
                {wide && <option value="organisation">Organisation</option>}
                <option value="department">Department</option>
                <option value="employee">Employee</option>
              </Select>
            </Field>
          )}
          {wide && (!isTrend || scope === "department") && selected !== "department-comparison" && selected !== "cycle-completion" && (
            <Field label="Department" className="w-56">
              <Select value={departmentId} onChange={(e) => setDepartmentId(e.target.value)}>
                <option value="">{isTrend ? "Select a department…" : "All departments"}</option>
                {(departments.data ?? []).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
              </Select>
            </Field>
          )}
          {user.role !== "EMPLOYEE" && ((isTrend && scope === "employee") || selected === "performance-matrix") && (
            <Field label="Employee" className="w-56">
              <Select value={employeeId} onChange={(e) => setEmployeeId(e.target.value)}>
                <option value="">{isTrend ? "Select an employee…" : "All employees"}</option>
                {(employees.data ?? []).map((e) => <option key={e.id} value={e.id}>{e.fullName}</option>)}
              </Select>
            </Field>
          )}
        </div>
        {!ready ? (
          <Empty title={meta?.needsCycle && !cycle ? "Select an evaluation cycle to run this report." : "Choose the filters above to run this report."} />
        ) : (
          <Loadable isLoading={report.isLoading} error={report.error}>
            {report.data && <ReportView report={report.data} query={query} />}
          </Loadable>
        )}
      </Loadable>
    </>
  );
}
