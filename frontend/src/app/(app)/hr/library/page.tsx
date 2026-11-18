"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import {
  KpiFields, kpiValues, type KpiValues, KraFields, kraValues, type KraValues, useForm,
} from "@/components/library-forms";
import {
  Alert, Badge, Button, Card, Checkbox, Empty, ErrorAlert, Field, Input, Loadable,
  Modal, PageHeader, Select, Table, Textarea,
} from "@/components/ui";
import { api } from "@/lib/api";
import { dateTime, label } from "@/lib/format";
import { REFERENCE, useUser } from "@/lib/session";
import type { Department, Designation, Kpi, Kra, Library } from "@/lib/types";

type Editing =
  | { kind: "kra"; item: Kra | null }
  | { kind: "kpi"; item: Kpi | null; kraId?: string };

interface VersionRow {
  id: string;
  version: number;
  changeNote: string | null;
  createdAt: string;
  snapshot: Record<string, unknown>;
}

/** HR saves directly; a Manager's save becomes a request for HR approval. */
function EditModal({
  editing, library, departments, designations, isHr, onClose,
}: {
  editing: Editing; library: Library; departments: Department[]; designations: Designation[]; isHr: boolean; onClose: () => void;
}) {
  const client = useQueryClient();
  const kra = useForm<KraValues>(kraValues(editing.kind === "kra" ? editing.item : null));
  const kpi = useForm<KpiValues>(kpiValues(editing.kind === "kpi" ? editing.item : null, editing.kind === "kpi" ? editing.kraId : ""));
  const [note, setNote] = useState("");
  const isNew = !editing.item;
  const values = editing.kind === "kra" ? kra.values : kpi.values;
  const noun = editing.kind === "kra" ? "KRA" : "KPI";

  const save = useMutation({
    mutationFn: () => {
      if (!isHr) {
        return api.post("/library/requests", {
          type: `${isNew ? "NEW" : "CHANGE"}_${noun}`,
          targetId: editing.item?.id,
          payload: values,
          justification: note,
        });
      }
      const body = { ...values, ...(note ? { changeNote: note } : {}) };
      const path = `/library/${editing.kind === "kra" ? "kras" : "kpis"}`;
      return isNew ? api.post(path, body) : api.patch(`${path}/${editing.item!.id}`, body);
    },
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ["library"] });
      void client.invalidateQueries({ queryKey: ["library-requests"] });
      onClose();
    },
  });

  const ready =
    values.code.trim().length >= 2 && values.name.trim().length >= 2 &&
    (editing.kind === "kra" || !!kpi.values.kraId) &&
    (isHr || note.trim().length >= 10);

  return (
    <Modal
      open onClose={onClose} size="lg"
      title={isHr ? `${isNew ? "New" : "Edit"} ${noun}` : `Request ${isNew ? "a new" : "a change to this"} ${noun}`}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button disabled={!ready} loading={save.isPending} onClick={() => save.mutate()}>
            {isHr ? (isNew ? `Create ${noun}` : "Save changes") : "Send request to HR"}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {!isHr && (
          <Alert tone="info">
            HR owns the library. Your proposal is sent to HR and enters the approved library only if HR approves it.
          </Alert>
        )}
        {isHr && !isNew && (
          <Alert tone="neutral">
            Changing the definition publishes a new version. Tasks already assigned keep the version they were assigned with.
          </Alert>
        )}
        <ErrorAlert error={save.error} />
        {editing.kind === "kra" ? (
          <KraFields values={kra.values} set={kra.set} departments={departments} />
        ) : (
          <KpiFields values={kpi.values} set={kpi.set} kras={library.kras.filter((k) => k.isActive)} departments={departments} designations={designations} />
        )}
        <Field label={isHr ? "Change note" : "Justification"} required={!isHr} hint={isHr ? "Recorded with the version history." : "Why is this needed? (at least 10 characters)"}>
          <Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} maxLength={isHr ? 500 : 2000} />
        </Field>
      </div>
    </Modal>
  );
}

function VersionsModal({ type, item, onClose }: { type: "KRA" | "KPI"; item: Kra | Kpi; onClose: () => void }) {
  const { data = [], isLoading, error } = useQuery({
    queryKey: ["library-versions", type, item.id],
    queryFn: () => api.get<VersionRow[]>(`/library/versions/${type}/${item.id}`),
  });
  return (
    <Modal open onClose={onClose} title={`Version history — ${item.name}`} size="lg">
      <Loadable isLoading={isLoading} error={error}>
        <Table>
          <thead><tr><th>Version</th><th>Published</th><th>Change note</th><th>Definition at that version</th></tr></thead>
          <tbody>
            {data.map((v) => (
              <tr key={v.id}>
                <td>v{v.version}</td>
                <td className="whitespace-nowrap">{dateTime(v.createdAt)}</td>
                <td>{v.changeNote ?? "—"}</td>
                <td className="text-xs text-slate-600">
                  <strong>{String(v.snapshot.name)}</strong>
                  {v.snapshot.target ? ` · target: ${String(v.snapshot.target)}` : ""}
                  {v.snapshot.measurementType ? ` · ${label(String(v.snapshot.measurementType))}` : ""}
                </td>
              </tr>
            ))}
          </tbody>
        </Table>
      </Loadable>
    </Modal>
  );
}

export default function LibraryPage() {
  const user = useUser();
  const client = useQueryClient();
  const isHr = user.role === "HR_ADMIN";
  const canRequest = user.role === "MANAGER";
  const [search, setSearch] = useState("");
  const [departmentId, setDepartmentId] = useState("");
  const [showInactive, setShowInactive] = useState(false);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [versions, setVersions] = useState<{ type: "KRA" | "KPI"; item: Kra | Kpi } | null>(null);

  const library = useQuery({ queryKey: ["library"], queryFn: () => api.get<Library>("/library"), ...REFERENCE });
  const departments = useQuery({ queryKey: ["departments"], queryFn: () => api.get<Department[]>("/departments"), ...REFERENCE });
  const designations = useQuery({ queryKey: ["designations"], queryFn: () => api.get<Designation[]>("/designations"), ...REFERENCE });

  const toggle = useMutation({
    mutationFn: ({ kind, item }: { kind: "kras" | "kpis"; item: Kra | Kpi }) =>
      api.patch(`/library/${kind}/${item.id}`, { isActive: !item.isActive }),
    onSuccess: () => client.invalidateQueries({ queryKey: ["library"] }),
  });

  const lib = library.data;
  const q = search.trim().toLowerCase();
  const matches = (k: Kpi) =>
    (showInactive || k.isActive) &&
    (!departmentId || k.departmentIds.includes(departmentId) || k.departmentIds.length === 0) &&
    (!q || `${k.code} ${k.name} ${k.description} ${k.target}`.toLowerCase().includes(q));
  const kras = (lib?.kras ?? []).filter((kra) => {
    if (!showInactive && !kra.isActive) return false;
    if (departmentId && kra.departmentIds.length > 0 && !kra.departmentIds.includes(departmentId)) return false;
    const kraHit = !q || `${kra.code} ${kra.name}`.toLowerCase().includes(q);
    return kraHit || (lib?.kpis ?? []).some((k) => k.kraId === kra.id && matches(k));
  });

  return (
    <>
      <PageHeader
        title="KRA/KPI Library"
        description={
          isHr
            ? "The approved library that managers assign tasks from. Definitions are versioned and never deleted — deactivate one to stop future use."
            : "HR-approved KRAs and KPIs. Tasks must link to a KPI from this library."
        }
        actions={
          <>
            {isHr && <Button variant="secondary" onClick={() => setEditing({ kind: "kra", item: null })}>New KRA</Button>}
            {isHr && <Button onClick={() => setEditing({ kind: "kpi", item: null })}>New KPI</Button>}
            {canRequest && <Button variant="secondary" onClick={() => setEditing({ kind: "kra", item: null })}>Request new KRA</Button>}
            {canRequest && <Button onClick={() => setEditing({ kind: "kpi", item: null })}>Request new KPI</Button>}
          </>
        }
      />
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <Field label="Search" className="w-64"><Input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Code, name or target" /></Field>
        <Field label="Department" className="w-56">
          <Select value={departmentId} onChange={(e) => setDepartmentId(e.target.value)}>
            <option value="">All departments</option>
            {(departments.data ?? []).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </Select>
        </Field>
        {isHr && <div className="pb-2"><Checkbox label="Show deactivated" checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} /></div>}
      </div>
      <ErrorAlert error={toggle.error} className="mb-4" />
      <Loadable isLoading={library.isLoading} error={library.error}>
        {kras.length === 0 ? (
          <Empty title="No KRAs match these filters.">{isHr && "Create a KRA, then add KPIs under it."}</Empty>
        ) : (
          <div className="space-y-4">
            {kras.map((kra) => {
              const kpis = (lib?.kpis ?? []).filter((k) => k.kraId === kra.id && matches(k));
              return (
                <Card
                  key={kra.id}
                  padded={false}
                  title={`${kra.code} — ${kra.name}`}
                  actions={
                    <>
                      {!kra.isActive && <Badge status="CANCELLED">Deactivated</Badge>}
                      <span className="text-xs text-slate-500">v{kra.version}</span>
                      <Button size="sm" variant="ghost" onClick={() => setVersions({ type: "KRA", item: kra })}>History</Button>
                      {isHr && <Button size="sm" variant="ghost" onClick={() => setEditing({ kind: "kra", item: kra })}>Edit</Button>}
                      {isHr && <Button size="sm" variant="ghost" onClick={() => toggle.mutate({ kind: "kras", item: kra })}>{kra.isActive ? "Deactivate" : "Reactivate"}</Button>}
                      {isHr && <Button size="sm" variant="secondary" onClick={() => setEditing({ kind: "kpi", item: null, kraId: kra.id })}>Add KPI</Button>}
                      {canRequest && <Button size="sm" variant="ghost" onClick={() => setEditing({ kind: "kra", item: kra })}>Request change</Button>}
                    </>
                  }
                >
                  {kra.description && <p className="border-b border-slate-100 px-4 py-2 text-sm text-slate-600">{kra.description}</p>}
                  {kpis.length === 0 ? (
                    <p className="px-4 py-3 text-sm text-slate-500">No KPIs under this KRA match the filters.</p>
                  ) : (
                    <Table>
                      <thead><tr><th>Code</th><th>KPI</th><th>Target / expected outcome</th><th>Type</th><th>Evidence</th><th>Version</th><th /></tr></thead>
                      <tbody>
                        {kpis.map((k) => (
                          <tr key={k.id} className={k.isActive ? "" : "text-slate-400"}>
                            <td className="whitespace-nowrap font-mono text-xs">{k.code}</td>
                            <td className="min-w-52">
                              <p className="font-medium text-slate-900">{k.name}</p>
                              {k.measurementDefinition && <p className="text-xs text-slate-500">{k.measurementDefinition}</p>}
                            </td>
                            <td className="min-w-48">{k.target || "—"}</td>
                            <td className="whitespace-nowrap text-xs">
                              {k.measurementType === "PERCENTAGE_HIGHER_BETTER" ? "% higher is better" : <Badge status="WARNING">{label(k.measurementType)} — no formula</Badge>}
                            </td>
                            <td>{k.evidenceRequired ? "Required" : "Optional"}</td>
                            <td>v{k.version}{!k.isActive && " · off"}</td>
                            <td className="whitespace-nowrap text-right">
                              <Button size="sm" variant="ghost" onClick={() => setVersions({ type: "KPI", item: k })}>History</Button>
                              {isHr && <Button size="sm" variant="ghost" onClick={() => setEditing({ kind: "kpi", item: k })}>Edit</Button>}
                              {isHr && <Button size="sm" variant="ghost" onClick={() => toggle.mutate({ kind: "kpis", item: k })}>{k.isActive ? "Deactivate" : "Reactivate"}</Button>}
                              {canRequest && <Button size="sm" variant="ghost" onClick={() => setEditing({ kind: "kpi", item: k })}>Request change</Button>}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </Table>
                  )}
                </Card>
              );
            })}
          </div>
        )}
      </Loadable>
      {editing && lib && (
        <EditModal
          key={`${editing.kind}:${editing.item?.id ?? "new"}`}
          editing={editing} library={lib}
          departments={departments.data ?? []} designations={designations.data ?? []}
          isHr={isHr} onClose={() => setEditing(null)}
        />
      )}
      {versions && <VersionsModal type={versions.type} item={versions.item} onClose={() => setVersions(null)} />}
    </>
  );
}
