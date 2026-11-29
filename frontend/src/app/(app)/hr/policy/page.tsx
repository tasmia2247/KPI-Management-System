"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import {
  Alert, Button, Card, Checkbox, ErrorAlert, Field, Input, Loadable, PageHeader,
  Select, Table, Textarea,
} from "@/components/ui";
import { api } from "@/lib/api";
import { dateTime, label } from "@/lib/format";
import { REFERENCE } from "@/lib/session";
import type { ScoringPolicy } from "@/lib/types";

type Form = Pick<
  ScoringPolicy,
  | "minTaskWeightage" | "maxTaskWeightage" | "maxMarksPerTask" | "requireKpiLink" | "otherTasksShare"
  | "missingDataPolicy" | "departmentAggregation" | "carryForwardPolicy"
  | "taskChangeNeedsHrApproval" | "employeeCanViewResults" | "lateSubmissionGraceDays"
> & { exceptionCategories: string };

const toForm = (p: ScoringPolicy): Form => ({
  minTaskWeightage: p.minTaskWeightage,
  maxTaskWeightage: p.maxTaskWeightage,
  maxMarksPerTask: p.maxMarksPerTask,
  requireKpiLink: p.requireKpiLink,
  otherTasksShare: p.otherTasksShare,
  exceptionCategories: p.exceptionCategories.join("\n"),
  missingDataPolicy: p.missingDataPolicy,
  departmentAggregation: p.departmentAggregation,
  carryForwardPolicy: p.carryForwardPolicy,
  taskChangeNeedsHrApproval: p.taskChangeNeedsHrApproval,
  employeeCanViewResults: p.employeeCanViewResults,
  lateSubmissionGraceDays: p.lateSubmissionGraceDays,
});

export default function PolicyPage() {
  const client = useQueryClient();
  const { data = [], isLoading, error } = useQuery({
    queryKey: ["policies"],
    queryFn: () => api.get<ScoringPolicy[]>("/scoring-policies"),
    ...REFERENCE,
  });
  const current = data.find((p) => p.isCurrent);
  const [form, setForm] = useState<Form | null>(null);
  const [reason, setReason] = useState("");
  const [saved, setSaved] = useState(false);

  const [seededFrom, setSeededFrom] = useState<ScoringPolicy | undefined>();
  if (current && current !== seededFrom) {
    setSeededFrom(current);
    setForm(toForm(current));
  }

  const publish = useMutation({
    mutationFn: () =>
      api.post("/scoring-policies", {
        ...form,
        exceptionCategories: form!.exceptionCategories.split("\n").map((s) => s.trim()).filter(Boolean),
        changeReason: reason,
      }),
    onSuccess: () => {
      setReason("");
      setSaved(true);
      void client.invalidateQueries({ queryKey: ["policies"] });
    },
  });
  const set = <K extends keyof Form>(k: K, v: Form[K]) => {
    setSaved(false);
    setForm((f) => (f ? { ...f, [k]: v } : f));
  };
  const changed = !!current && !!form && JSON.stringify(form) !== JSON.stringify(toForm(current));

  return (
    <>
      <PageHeader
        title="Scoring Policy"
        description="HR-owned rules for weightage, marks, missing data, cross-cycle tasks and result visibility. Each change publishes a new version; cycles keep the version they were opened with, so past scores stay reproducible."
      />
      <Loadable isLoading={isLoading} error={error}>
        {current && form && (
          <div className="space-y-4">
            <Card title={`Current policy — version ${current.version}`}>
              <div className="space-y-5">
                <Alert tone="neutral" title={`Calculation formula ${current.formulaVersion} (fixed for the pilot)`}>
                  Task score = weightage × verified achievement ÷ 100. Overall KPI score = sum of task scores, rounded
                  half-up to {current.roundingDecimals} decimal place. Marks are recorded and reported but do not enter the
                  formula. Only percentage, higher-is-better KPIs can be scored; other KPI types need a separately
                  approved formula before use.
                </Alert>
                {saved && <Alert tone="success">New policy version published. It applies to cycles created from now on; use “Apply policy” on an existing unfinalised cycle to adopt it.</Alert>}
                <ErrorAlert error={publish.error} />

                <section>
                  <h3 className="mb-2 text-sm font-semibold text-slate-900">Task weightage and marks</h3>
                  <div className="grid gap-3 sm:grid-cols-3">
                    <Field label="Minimum weightage per task (%)" required>
                      <Input type="number" min={0.01} max={100} step="any" value={form.minTaskWeightage} onChange={(e) => set("minTaskWeightage", Number(e.target.value))} />
                    </Field>
                    <Field label="Maximum weightage per task (%)" required>
                      <Input type="number" min={0.01} max={100} step="any" value={form.maxTaskWeightage} onChange={(e) => set("maxTaskWeightage", Number(e.target.value))} />
                    </Field>
                    <Field label="Maximum marks per task" hint="Leave empty for no limit.">
                      <Input type="number" min={1} step="any" value={form.maxMarksPerTask ?? ""} onChange={(e) => set("maxMarksPerTask", e.target.value === "" ? null : Number(e.target.value))} />
                    </Field>
                  </div>
                  <p className="mt-2 text-xs text-slate-500">An employee&apos;s task weightages must always total exactly 100% — this rule is fixed.</p>
                  <div className="mt-3 max-w-md">
                    <Field
                      label='Share reserved for employee "other" tasks (%)'
                      hint="Managers assign up to (100 − this)%; the reserved share is split evenly across tasks the employee adds themselves. 0 disables the feature."
                    >
                      <Input
                        type="number" min={0} max={99} step="any"
                        value={form.otherTasksShare}
                        onChange={(e) => set("otherTasksShare", Number(e.target.value))}
                      />
                    </Field>
                  </div>
                </section>

                <section>
                  <h3 className="mb-2 text-sm font-semibold text-slate-900">KRA/KPI linkage</h3>
                  <Checkbox label="Every task must be linked to an HR-approved KPI" checked={form.requireKpiLink} onChange={(e) => set("requireKpiLink", e.target.checked)} />
                  <Field label="Approved exception categories" className="mt-3 max-w-md" hint="One per line. A task without a KPI must use one of these.">
                    <Textarea rows={3} value={form.exceptionCategories} onChange={(e) => set("exceptionCategories", e.target.value)} />
                  </Field>
                </section>

                <section>
                  <h3 className="mb-2 text-sm font-semibold text-slate-900">Weekly updates and missing data</h3>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <Field label="Late submission grace (days)" hint="After the weekly deadline, updates are accepted as late for this many days, then the week is flagged Missed.">
                      <Input type="number" min={0} max={14} value={form.lateSubmissionGraceDays} onChange={(e) => set("lateSubmissionGraceDays", Number(e.target.value))} />
                    </Field>
                    <Field label="Tasks with no verified progress at finalisation">
                      <Select value={form.missingDataPolicy} onChange={(e) => set("missingDataPolicy", e.target.value as Form["missingDataPolicy"])}>
                        <option value="FLAG_ONLY">Flag only — HR marks the employee Incomplete or Not Evaluated</option>
                        <option value="ZERO_WITH_REASON">HR may score a task as zero, with a recorded reason</option>
                      </Select>
                    </Field>
                  </div>
                  <p className="mt-2 text-xs text-slate-500">Missing or unverified progress is never silently scored as zero.</p>
                </section>

                <section>
                  <h3 className="mb-2 text-sm font-semibold text-slate-900">Changes, cross-cycle tasks and aggregation</h3>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <Field label="Carried-forward tasks in the next cycle">
                      <Select value={form.carryForwardPolicy} onChange={(e) => set("carryForwardPolicy", e.target.value as Form["carryForwardPolicy"])}>
                        <option value="REASSIGN_WEIGHTAGE">Manager sets a new weightage</option>
                        <option value="RETAIN_WEIGHTAGE">Keep the same weightage</option>
                      </Select>
                    </Field>
                    <Field label="Department score" hint="Disclosed on every report that shows a department score.">
                      <Select value={form.departmentAggregation} onChange={(e) => set("departmentAggregation", e.target.value as Form["departmentAggregation"])}>
                        <option value="SIMPLE_AVERAGE">Simple average of finalised employee scores</option>
                      </Select>
                    </Field>
                  </div>
                  <div className="mt-3 space-y-2">
                    <Checkbox label="HR approval is required to change weightage, KPI or expected outcome once a task has progress" checked={form.taskChangeNeedsHrApproval} onChange={(e) => set("taskChangeNeedsHrApproval", e.target.checked)} />
                    <br />
                    <Checkbox label="Employees can see their own finalised result after HR publishes it" checked={form.employeeCanViewResults} onChange={(e) => set("employeeCanViewResults", e.target.checked)} />
                  </div>
                </section>

                <section className="rounded-md border border-slate-200 bg-slate-50 p-3">
                  <Field label="Reason for this policy change" required hint="Recorded with the new version and in the audit trail.">
                    <Textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={1000} />
                  </Field>
                  <div className="mt-3 flex gap-2">
                    <Button disabled={!changed || reason.trim().length < 5} loading={publish.isPending} onClick={() => publish.mutate()}>
                      Publish as version {current.version + 1}
                    </Button>
                    <Button variant="secondary" disabled={!changed} onClick={() => setForm(toForm(current))}>Discard changes</Button>
                  </div>
                </section>
              </div>
            </Card>

            <Card title="Version history" padded={false}>
              <Table>
                <thead><tr><th>Version</th><th>Published</th><th>Weightage range</th><th>Max marks</th><th>Missing data</th><th>Carry-forward</th><th>Reason</th></tr></thead>
                <tbody>
                  {data.map((p) => (
                    <tr key={p.id}>
                      <td>v{p.version}{p.isCurrent && " (current)"}</td>
                      <td className="whitespace-nowrap">{dateTime(p.createdAt)}</td>
                      <td>{p.minTaskWeightage}–{p.maxTaskWeightage}%</td>
                      <td>{p.maxMarksPerTask ?? "No limit"}</td>
                      <td>{label(p.missingDataPolicy)}</td>
                      <td>{label(p.carryForwardPolicy)}</td>
                      <td className="max-w-md">{p.changeReason ?? "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            </Card>
          </div>
        )}
      </Loadable>
    </>
  );
}
