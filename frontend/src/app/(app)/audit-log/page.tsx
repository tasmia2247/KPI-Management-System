"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { AuditTrailTable } from "@/components/audit-trail";
import { Button, Card, Empty, Field, Input, Loadable, PageHeader, Select } from "@/components/ui";
import { api } from "@/lib/api";
import { useUser } from "@/lib/session";
import type { AuditLogEntry } from "@/lib/types";

const ENTITIES = [
  "User", "Employee", "Department", "Designation", "Kra", "Kpi", "KpiChangeRequest", "ScoringPolicy",
  "EvaluationCycle", "EmployeeCycle", "Task", "ProgressUpdate", "Evidence", "KpiResult", "Report",
  "SystemSetting", "Job",
];

export default function AuditLogPage() {
  const user = useUser();
  const full = user.role === "HR_ADMIN" || user.role === "SUPER_ADMIN";
  const [page, setPage] = useState(1);
  const [entityType, setEntityType] = useState("");
  const [action, setAction] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");

  const { data, isLoading, error, isFetching } = useQuery({
    queryKey: ["audit-logs", page, entityType, action, from, to],
    queryFn: () => api.page<AuditLogEntry>("/audit-logs", { page, pageSize: 50, entityType, action: action.trim().toUpperCase().replace(/\s+/g, "_"), from, to }),
    placeholderData: keepPreviousData,
  });
  const reset = <T,>(setter: (v: T) => void) => (v: T) => { setter(v); setPage(1); };

  return (
    <>
      <PageHeader
        title="Audit Trail"
        description={
          full
            ? "Every create, change, submission, verification, audit, finalisation, reopening, calculation and export, with who did it and the old and new values. The trail is append-only — nobody can edit or delete it."
            : "Your own action history in the system."
        }
      />
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <Field label="Record type" className="w-48">
          <Select value={entityType} onChange={(e) => reset(setEntityType)(e.target.value)}>
            <option value="">All</option>
            {ENTITIES.map((x) => <option key={x}>{x}</option>)}
          </Select>
        </Field>
        <Field label="Action" className="w-56" hint="Exact action, e.g. Evaluation finalised">
          <Input value={action} onChange={(e) => reset(setAction)(e.target.value)} placeholder="Any action" />
        </Field>
        <Field label="From"><Input type="date" value={from} onChange={(e) => reset(setFrom)(e.target.value)} /></Field>
        <Field label="To"><Input type="date" value={to} onChange={(e) => reset(setTo)(e.target.value)} /></Field>
      </div>
      <Loadable isLoading={isLoading} error={error}>
        {data && data.data.length === 0 ? (
          <Empty title="No audit entries match these filters." />
        ) : data ? (
          <Card padded={false}>
            <AuditTrailTable entries={data.data} />
            <div className="flex items-center justify-between border-t border-slate-200 px-4 py-2.5 text-sm text-slate-600">
              <span>{data.meta.total.toLocaleString()} entries · page {data.meta.page} of {Math.max(1, data.meta.totalPages)}</span>
              <span className="flex gap-2">
                <Button size="sm" variant="secondary" disabled={page <= 1 || isFetching} onClick={() => setPage((p) => p - 1)}>Previous</Button>
                <Button size="sm" variant="secondary" disabled={page >= data.meta.totalPages || isFetching} onClick={() => setPage((p) => p + 1)}>Next</Button>
              </span>
            </div>
          </Card>
        ) : null}
      </Loadable>
    </>
  );
}
