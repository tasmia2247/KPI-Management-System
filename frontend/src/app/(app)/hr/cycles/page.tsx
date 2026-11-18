"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import {
  Alert, Badge, Button, Card, Empty, ErrorAlert, Field, Input, Loadable, Modal,
  PageHeader, Select, Table, Textarea,
} from "@/components/ui";
import { api } from "@/lib/api";
import { date, todayIso, WEEKDAYS } from "@/lib/format";
import { REFERENCE, useCycle } from "@/lib/session";
import type { Cycle, CycleStatus, Employee, ScoringPolicy } from "@/lib/types";

const DATE_FIELDS = [
  ["startDate", "Start date"], ["endDate", "End date"], ["assignmentDeadline", "Task assignment deadline"],
  ["verificationDeadline", "Manager verification deadline"], ["auditDeadline", "HR audit deadline"],
  ["finalisationDate", "Finalisation date"],
] as const;

function useInvalidate() {
  const client = useQueryClient();
  return () => {
    for (const key of ["cycles", "dashboard", "extensions"]) void client.invalidateQueries({ queryKey: [key] });
  };
}

function CycleModal({ item, onClose }: { item: Cycle | null; onClose: () => void }) {
  const invalidate = useInvalidate();
  const [f, setF] = useState({
    name: item?.name ?? "",
    type: item?.type ?? "THREE_MONTH",
    startDate: item?.startDate ?? "",
    endDate: item?.endDate ?? "",
    assignmentDeadline: item?.assignmentDeadline ?? "",
    weeklySubmissionDay: item?.weeklySubmissionDay ?? 4,
    verificationDeadline: item?.verificationDeadline ?? "",
    auditDeadline: item?.auditDeadline ?? "",
    finalisationDate: item?.finalisationDate ?? "",
  });
  const [reason, setReason] = useState("");
  const opened = !!item && item.status !== "DRAFT";
  const save = useMutation({
    mutationFn: () =>
      item
        ? api.patch(`/cycles/${item.id}`, { ...f, ...(opened ? { type: undefined, startDate: undefined, reason } : {}) })
        : api.post("/cycles", f),
    onSuccess: () => { invalidate(); onClose(); },
  });
  const ready = f.name.length >= 3 && DATE_FIELDS.every(([k]) => f[k]) && (!opened || reason.trim().length >= 5);

  return (
    <Modal
      open onClose={onClose} size="lg" title={item ? `Edit cycle — ${item.name}` : "New evaluation cycle"}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button disabled={!ready} loading={save.isPending} onClick={() => save.mutate()}>{item ? "Save changes" : "Create as draft"}</Button></>}
    >
      <div className="space-y-3">
        {opened && (
          <Alert tone="warning">
            This cycle has been opened. Changing its dates or deadlines needs a reason and is recorded in the audit
            trail. The type and start date can no longer change.
          </Alert>
        )}
        <ErrorAlert error={save.error} />
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Cycle name" required className="sm:col-span-2"><Input value={f.name} maxLength={120} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="Q1 2027 (Jan–Mar)" /></Field>
          <Field label="Type" required>
            <Select value={f.type} disabled={opened} onChange={(e) => setF({ ...f, type: e.target.value as Cycle["type"] })}>
              <option value="THREE_MONTH">3 months</option>
              <option value="SIX_MONTH">6 months</option>
            </Select>
          </Field>
          {DATE_FIELDS.map(([key, text]) => (
            <Field key={key} label={text} required>
              <Input type="date" value={f[key]} disabled={opened && key === "startDate"} onChange={(e) => setF({ ...f, [key]: e.target.value })} />
            </Field>
          ))}
          <Field label="Weekly submission day" required hint="Employees submit by the end of this day each week (weeks run Monday–Sunday).">
            <Select value={f.weeklySubmissionDay} onChange={(e) => setF({ ...f, weeklySubmissionDay: Number(e.target.value) })}>
              {WEEKDAYS.map((d, i) => <option key={d} value={i}>{d}</option>)}
            </Select>
          </Field>
        </div>
        {opened && <Field label="Reason for the change" required><Textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={1000} /></Field>}
      </div>
    </Modal>
  );
}

function CopyModal({ source, onClose }: { source: Cycle; onClose: () => void }) {
  const invalidate = useInvalidate();
  const [name, setName] = useState("");
  const [startDate, setStart] = useState("");
  const [endDate, setEnd] = useState("");
  const copy = useMutation({
    mutationFn: () => api.post(`/cycles/${source.id}/copy`, { name, startDate, endDate }),
    onSuccess: () => { invalidate(); onClose(); },
  });
  return (
    <Modal
      open onClose={onClose} title={`New cycle from ${source.name}`}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button disabled={name.length < 3 || !startDate || !endDate} loading={copy.isPending} onClick={() => copy.mutate()}>Create draft cycle</Button></>}
    >
      <div className="space-y-3">
        <p className="text-sm text-slate-600">
          Copies the type, weekly submission day and deadline offsets into a new, separate cycle record. The new
          cycle uses the current scoring policy. Tasks and results are not copied.
        </p>
        <ErrorAlert error={copy.error} />
        <Field label="New cycle name" required><Input value={name} onChange={(e) => setName(e.target.value)} maxLength={120} /></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Start date" required><Input type="date" value={startDate} onChange={(e) => setStart(e.target.value)} /></Field>
          <Field label="End date" required><Input type="date" value={endDate} onChange={(e) => setEnd(e.target.value)} /></Field>
        </div>
      </div>
    </Modal>
  );
}

interface Action {
  label: string;
  path: string;
  body?: Record<string, unknown>;
  needsReason?: boolean;
  confirm: string;
  variant?: "primary" | "secondary" | "danger";
}

function actionsFor(c: Cycle): Action[] {
  const t = (status: CycleStatus) => ({ path: `/cycles/${c.id}/transition`, body: { status } });
  switch (c.status) {
    case "DRAFT":
      return [{ label: "Open cycle", ...t("OPEN"), confirm: "Opening the cycle notifies managers and employees, and lets managers assign tasks." }];
    case "OPEN":
      return [{ label: "Start evaluation", ...t("UNDER_EVALUATION"), confirm: "Weekly submissions close. Managers finish verification and HR audits each employee. Compliance checks run automatically." }];
    case "UNDER_EVALUATION":
      return [
        { label: "Finalise cycle", ...t("FINALISED"), confirm: "Every employee evaluation must already be finalised, or marked Incomplete / Not Evaluated. Finalised results become visible to Management and Managers." },
        { label: "Reopen for work", ...t("OPEN"), needsReason: true, variant: "secondary", confirm: "Moves the cycle back to Open so weekly work can continue." },
      ];
    case "FINALISED":
      return [
        ...(c.resultsPublished ? [] : [{ label: "Publish results", path: `/cycles/${c.id}/publish-results`, confirm: "Employees will be able to see their own finalised result and are notified." } as Action]),
        { label: "Close cycle", ...t("CLOSED"), variant: "secondary", confirm: "Closing is permanent: a closed cycle can never be reopened or changed." },
        { label: "Back to evaluation", ...t("UNDER_EVALUATION"), needsReason: true, variant: "secondary", confirm: "Needed before HR can reopen an individual evaluation for correction." },
      ];
    default:
      return [];
  }
}

function ActionModal({ action, onClose }: { action: Action; onClose: () => void }) {
  const invalidate = useInvalidate();
  const [reason, setReason] = useState("");
  const run = useMutation({
    mutationFn: () => api.post(action.path, { ...action.body, ...(action.needsReason ? { reason } : {}) }),
    onSuccess: () => { invalidate(); onClose(); },
  });
  return (
    <Modal
      open onClose={onClose} title={action.label}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button disabled={action.needsReason && reason.trim().length < 5} loading={run.isPending} onClick={() => run.mutate()}>{action.label}</Button></>}
    >
      <div className="space-y-3">
        <p className="text-sm text-slate-700">{action.confirm}</p>
        <ErrorAlert error={run.error} />
        {action.needsReason && <Field label="Reason" required><Textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={1000} /></Field>}
      </div>
    </Modal>
  );
}

interface Extension {
  id: string;
  type: "ASSIGNMENT" | "SUBMISSION";
  employeeId: string | null;
  weekStart: string | null;
  validUntil: string;
  reason: string;
}

function ExtensionsModal({ cycle, onClose }: { cycle: Cycle; onClose: () => void }) {
  const client = useQueryClient();
  const [f, setF] = useState({ type: "SUBMISSION", employeeId: "", weekStart: "", validUntil: todayIso(), reason: "" });
  const list = useQuery({ queryKey: ["extensions", cycle.id], queryFn: () => api.get<Extension[]>(`/cycles/${cycle.id}/extensions`) });
  const employees = useQuery({ queryKey: ["employees"], queryFn: () => api.get<Employee[]>("/employees"), ...REFERENCE });
  const add = useMutation({
    mutationFn: () =>
      api.post(`/cycles/${cycle.id}/extensions`, {
        type: f.type, validUntil: f.validUntil, reason: f.reason,
        employeeId: f.employeeId || null,
        weekStart: f.type === "SUBMISSION" && f.weekStart ? f.weekStart : null,
      }),
    onSuccess: () => { setF({ ...f, reason: "" }); void client.invalidateQueries({ queryKey: ["extensions", cycle.id] }); },
  });
  const name = (id: string | null) => (id ? employees.data?.find((e) => e.id === id)?.fullName ?? "" : "All employees");
  const canExtend = cycle.status === "OPEN" || cycle.status === "UNDER_EVALUATION";

  return (
    <Modal open onClose={onClose} size="lg" title={`Extensions — ${cycle.name}`} footer={<Button variant="secondary" onClick={onClose}>Close</Button>}>
      <div className="space-y-4">
        <p className="text-sm text-slate-600">
          Outside the normal windows, task assignment and weekly submissions are blocked unless HR grants an
          extension with a reason. Each extension is recorded in the audit trail.
        </p>
        <Loadable isLoading={list.isLoading} error={list.error}>
          {(list.data ?? []).length === 0 ? <Empty title="No extensions granted for this cycle." /> : (
            <Table>
              <thead><tr><th>Type</th><th>Applies to</th><th>Reporting week</th><th>Valid until</th><th>Reason</th></tr></thead>
              <tbody>
                {(list.data ?? []).map((x) => (
                  <tr key={x.id}>
                    <td>{x.type === "ASSIGNMENT" ? "Task assignment" : "Weekly submission"}</td>
                    <td>{name(x.employeeId)}</td>
                    <td>{x.type === "SUBMISSION" ? (x.weekStart ? date(x.weekStart) : "Any closed week") : "—"}</td>
                    <td><span className={x.validUntil < todayIso() ? "text-slate-400" : ""}>{date(x.validUntil)}</span></td>
                    <td>{x.reason}</td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </Loadable>
        {canExtend && (
          <div className="space-y-3 rounded-md border border-slate-200 bg-slate-50 p-3">
            <h3 className="text-sm font-semibold text-slate-900">Grant an extension</h3>
            <ErrorAlert error={add.error} />
            <div className="grid gap-3 sm:grid-cols-4">
              <Field label="Window">
                <Select value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })}>
                  <option value="SUBMISSION">Weekly submission</option>
                  <option value="ASSIGNMENT">Task assignment</option>
                </Select>
              </Field>
              <Field label="Employee">
                <Select value={f.employeeId} onChange={(e) => setF({ ...f, employeeId: e.target.value })}>
                  <option value="">All employees</option>
                  {(employees.data ?? []).filter((e) => e.isActive).map((e) => <option key={e.id} value={e.id}>{e.fullName}</option>)}
                </Select>
              </Field>
              {f.type === "SUBMISSION" && (
                <Field label="Week (Monday)" hint="Empty = any closed week">
                  <Input type="date" value={f.weekStart} onChange={(e) => setF({ ...f, weekStart: e.target.value })} />
                </Field>
              )}
              <Field label="Valid until" required><Input type="date" min={todayIso()} value={f.validUntil} onChange={(e) => setF({ ...f, validUntil: e.target.value })} /></Field>
            </div>
            <Field label="Reason" required><Textarea rows={2} value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} maxLength={1000} /></Field>
            <Button disabled={f.reason.trim().length < 5 || !f.validUntil} loading={add.isPending} onClick={() => add.mutate()}>Grant extension</Button>
          </div>
        )}
      </div>
    </Modal>
  );
}

export default function CyclesPage() {
  const { cycles, isLoading } = useCycle();
  const [modal, setModal] = useState<
    | { kind: "edit"; item: Cycle | null } | { kind: "copy"; item: Cycle }
    | { kind: "extensions"; item: Cycle } | { kind: "action"; action: Action } | null
  >(null);
  const policies = useQuery({ queryKey: ["policies"], queryFn: () => api.get<ScoringPolicy[]>("/scoring-policies"), ...REFERENCE });
  const current = policies.data?.find((p) => p.isCurrent);
  const version = (c: Cycle) => policies.data?.find((p) => p.id === c.policyId)?.version;

  return (
    <>
      <PageHeader
        title="Evaluation Cycles"
        description="Each cycle is a separate 3-month or 6-month record with its own dates, deadlines, scoring policy version and results. Draft → Open → Under evaluation → Finalised → Closed."
        actions={<Button onClick={() => setModal({ kind: "edit", item: null })}>New cycle</Button>}
      />
      <Loadable isLoading={isLoading} error={policies.error}>
        {cycles.length === 0 ? (
          <Empty title="No evaluation cycle yet.">Create the first cycle, then open it so managers can assign tasks.</Empty>
        ) : (
          <div className="space-y-4">
            {cycles.map((c) => (
              <Card
                key={c.id}
                title={c.name}
                actions={
                  <>
                    <Badge status={c.status} />
                    {c.resultsPublished && <Badge status="SUCCESS">Results published</Badge>}
                  </>
                }
              >
                <dl className="grid grid-cols-2 gap-x-6 gap-y-2 text-sm md:grid-cols-4">
                  <div><dt className="text-xs text-slate-500">Type</dt><dd>{c.type === "THREE_MONTH" ? "3 months" : "6 months"}</dd></div>
                  <div><dt className="text-xs text-slate-500">Period</dt><dd>{date(c.startDate)} – {date(c.endDate)}</dd></div>
                  <div><dt className="text-xs text-slate-500">Weekly submission day</dt><dd>{WEEKDAYS[c.weeklySubmissionDay]}</dd></div>
                  <div><dt className="text-xs text-slate-500">Scoring policy</dt><dd>Version {version(c) ?? "—"}{current && version(c) !== current.version && <span className="ml-1 text-xs text-amber-700">(current is v{current.version})</span>}</dd></div>
                  <div><dt className="text-xs text-slate-500">Task assignment deadline</dt><dd>{date(c.assignmentDeadline)}</dd></div>
                  <div><dt className="text-xs text-slate-500">Verification deadline</dt><dd>{date(c.verificationDeadline)}</dd></div>
                  <div><dt className="text-xs text-slate-500">HR audit deadline</dt><dd>{date(c.auditDeadline)}</dd></div>
                  <div><dt className="text-xs text-slate-500">Finalisation date</dt><dd>{date(c.finalisationDate)}</dd></div>
                </dl>
                <div className="mt-4 flex flex-wrap gap-2 border-t border-slate-100 pt-3">
                  {actionsFor(c).map((a) => (
                    <Button key={a.label} size="sm" variant={a.variant ?? "primary"} onClick={() => setModal({ kind: "action", action: a })}>{a.label}</Button>
                  ))}
                  {!["FINALISED", "CLOSED"].includes(c.status) && <Button size="sm" variant="secondary" onClick={() => setModal({ kind: "edit", item: c })}>Edit dates</Button>}
                  {["OPEN", "UNDER_EVALUATION"].includes(c.status) && <Button size="sm" variant="secondary" onClick={() => setModal({ kind: "extensions", item: c })}>Extensions</Button>}
                  {!["FINALISED", "CLOSED"].includes(c.status) && current && version(c) !== current.version && (
                    <Button
                      size="sm" variant="secondary"
                      onClick={() => setModal({ kind: "action", action: { label: `Apply scoring policy v${current.version}`, path: `/cycles/${c.id}/apply-current-policy`, needsReason: true, confirm: "Switches this cycle to the current scoring policy version. Scores not yet finalised will be calculated under it." } })}
                    >
                      Apply policy v{current.version}
                    </Button>
                  )}
                  <Button size="sm" variant="ghost" onClick={() => setModal({ kind: "copy", item: c })}>Copy to new cycle</Button>
                </div>
              </Card>
            ))}
          </div>
        )}
      </Loadable>
      {modal?.kind === "edit" && <CycleModal key={modal.item?.id ?? "new"} item={modal.item} onClose={() => setModal(null)} />}
      {modal?.kind === "copy" && <CopyModal source={modal.item} onClose={() => setModal(null)} />}
      {modal?.kind === "extensions" && <ExtensionsModal cycle={modal.item} onClose={() => setModal(null)} />}
      {modal?.kind === "action" && <ActionModal key={modal.action.label} action={modal.action} onClose={() => setModal(null)} />}
    </>
  );
}
