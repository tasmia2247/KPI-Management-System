"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import {
  Alert, Badge, Button, Card, Checkbox, Empty, ErrorAlert, Field, Input, Loadable,
  Modal, PageHeader, Select, Table, Tabs,
} from "@/components/ui";
import { api } from "@/lib/api";
import { date, label, todayIso } from "@/lib/format";
import { REFERENCE } from "@/lib/session";
import type { Department, Designation, Employee } from "@/lib/types";

type Tab = "employees" | "departments" | "designations";

function useMasterData() {
  return {
    departments: useQuery({ queryKey: ["departments"], queryFn: () => api.get<Department[]>("/departments"), ...REFERENCE }),
    designations: useQuery({ queryKey: ["designations"], queryFn: () => api.get<Designation[]>("/designations"), ...REFERENCE }),
    employees: useQuery({ queryKey: ["employees"], queryFn: () => api.get<Employee[]>("/employees"), ...REFERENCE }),
  };
}

function useSave(path: string, id: string | undefined, onDone: () => void) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: unknown) => (id ? api.patch(`${path}/${id}`, body) : api.post(path, body)),
    onSuccess: () => {
      // Master data feeds scope and lookups across the app.
      for (const key of ["departments", "designations", "employees", "task-sets", "me"]) {
        void client.invalidateQueries({ queryKey: [key] });
      }
      onDone();
    },
  });
}

function DepartmentModal({ item, employees, onClose }: { item: Department | null; employees: Employee[]; onClose: () => void }) {
  const [code, setCode] = useState(item?.code ?? "");
  const [name, setName] = useState(item?.name ?? "");
  const [headEmployeeId, setHead] = useState(item?.headEmployeeId ?? "");
  const [isActive, setActive] = useState(item?.isActive ?? true);
  const save = useSave("/departments", item?.id, onClose);
  return (
    <Modal
      open onClose={onClose} title={item ? "Edit department" : "New department"}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={save.isPending} disabled={code.length < 2 || name.length < 2} onClick={() => save.mutate({ code, name, headEmployeeId: headEmployeeId || null, isActive })}>Save</Button></>}
    >
      <div className="space-y-3">
        <ErrorAlert error={save.error} />
        <div className="grid gap-3 sm:grid-cols-[8rem_1fr]">
          <Field label="Code" required><Input value={code} maxLength={20} onChange={(e) => setCode(e.target.value)} /></Field>
          <Field label="Name" required><Input value={name} maxLength={120} onChange={(e) => setName(e.target.value)} /></Field>
        </div>
        <Field label="Department head">
          <Select value={headEmployeeId} onChange={(e) => setHead(e.target.value)}>
            <option value="">Not set</option>
            {employees.filter((e) => e.isActive).map((e) => <option key={e.id} value={e.id}>{e.fullName}</option>)}
          </Select>
        </Field>
        <Checkbox label="Active" checked={isActive} onChange={(e) => setActive(e.target.checked)} />
      </div>
    </Modal>
  );
}

function DesignationModal({ item, departments, onClose }: { item: Designation | null; departments: Department[]; onClose: () => void }) {
  const [title, setTitle] = useState(item?.title ?? "");
  const [departmentId, setDepartment] = useState(item?.departmentId ?? "");
  const [isActive, setActive] = useState(item?.isActive ?? true);
  const save = useSave("/designations", item?.id, onClose);
  return (
    <Modal
      open onClose={onClose} title={item ? "Edit designation" : "New designation"}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={save.isPending} disabled={title.length < 2} onClick={() => save.mutate({ title, departmentId: departmentId || null, isActive })}>Save</Button></>}
    >
      <div className="space-y-3">
        <ErrorAlert error={save.error} />
        <Field label="Title" required><Input value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} /></Field>
        <Field label="Department">
          <Select value={departmentId} onChange={(e) => setDepartment(e.target.value)}>
            <option value="">Any department</option>
            {departments.filter((d) => d.isActive).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </Select>
        </Field>
        <Checkbox label="Active" checked={isActive} onChange={(e) => setActive(e.target.checked)} />
      </div>
    </Modal>
  );
}

function EmployeeModal({
  item, employees, departments, designations, onClose,
}: {
  item: Employee | null; employees: Employee[]; departments: Department[]; designations: Designation[]; onClose: () => void;
}) {
  const [f, setF] = useState({
    employeeCode: item?.employeeCode ?? "",
    fullName: item?.fullName ?? "",
    email: item?.email ?? "",
    departmentId: item?.departmentId ?? "",
    designationId: item?.designationId ?? "",
    lineManagerId: item?.lineManagerId ?? "",
    alternateReviewerId: item?.alternateReviewerId ?? "",
    employmentStatus: item?.employmentStatus ?? "ACTIVE",
    joinedOn: item?.joinedOn ?? "",
    isActive: item?.isActive ?? true,
    effectiveFrom: todayIso(),
  });
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }));
  const save = useSave("/employees", item?.id, onClose);
  const placementChanged =
    !!item && (f.departmentId !== item.departmentId || f.designationId !== item.designationId || f.lineManagerId !== (item.lineManagerId ?? ""));
  const others = employees.filter((e) => e.isActive && e.id !== item?.id);
  const ready = f.employeeCode.length >= 2 && f.fullName.length >= 2 && f.email.includes("@") && f.departmentId && f.designationId;

  return (
    <Modal
      open onClose={onClose} size="lg" title={item ? `Edit employee — ${item.fullName}` : "New employee"}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button
            loading={save.isPending} disabled={!ready}
            onClick={() =>
              save.mutate({
                ...f,
                lineManagerId: f.lineManagerId || null,
                alternateReviewerId: f.alternateReviewerId || null,
                joinedOn: f.joinedOn || null,
                effectiveFrom: !item || placementChanged ? f.effectiveFrom : undefined,
              })
            }
          >
            Save
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <ErrorAlert error={save.error} />
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Employee code" required><Input value={f.employeeCode} maxLength={30} onChange={(e) => set("employeeCode", e.target.value)} /></Field>
          <Field label="Full name" required className="sm:col-span-2"><Input value={f.fullName} maxLength={150} onChange={(e) => set("fullName", e.target.value)} /></Field>
          <Field label="Email" required className="sm:col-span-2"><Input type="email" value={f.email} onChange={(e) => set("email", e.target.value)} /></Field>
          <Field label="Joined on"><Input type="date" value={f.joinedOn} onChange={(e) => set("joinedOn", e.target.value)} /></Field>
          <Field label="Department" required>
            <Select value={f.departmentId} onChange={(e) => set("departmentId", e.target.value)}>
              <option value="">Select…</option>
              {departments.filter((d) => d.isActive).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </Select>
          </Field>
          <Field label="Designation" required>
            <Select value={f.designationId} onChange={(e) => set("designationId", e.target.value)}>
              <option value="">Select…</option>
              {designations.filter((d) => d.isActive && (!d.departmentId || !f.departmentId || d.departmentId === f.departmentId)).map((d) => <option key={d.id} value={d.id}>{d.title}</option>)}
            </Select>
          </Field>
          <Field label="Employment status">
            <Select value={f.employmentStatus} onChange={(e) => set("employmentStatus", e.target.value as Employee["employmentStatus"])}>
              {["ACTIVE", "ON_LEAVE", "SEPARATED"].map((s) => <option key={s} value={s}>{label(s)}</option>)}
            </Select>
          </Field>
          <Field label="Line manager" hint="Assigns tasks and verifies progress.">
            <Select value={f.lineManagerId} onChange={(e) => set("lineManagerId", e.target.value)}>
              <option value="">None</option>
              {others.map((e) => <option key={e.id} value={e.id}>{e.fullName}</option>)}
            </Select>
          </Field>
          <Field label="Alternate reviewer" className="sm:col-span-2" hint="HR-designated reviewer when the manager cannot verify (e.g. the manager's own tasks).">
            <Select value={f.alternateReviewerId} onChange={(e) => set("alternateReviewerId", e.target.value)}>
              <option value="">None</option>
              {others.map((e) => <option key={e.id} value={e.id}>{e.fullName}</option>)}
            </Select>
          </Field>
        </div>
        {placementChanged && (
          <Alert tone="warning" title="Department, designation or manager is changing">
            <Field label="Effective from" required className="mt-2 w-48">
              <Input type="date" value={f.effectiveFrom} onChange={(e) => set("effectiveFrom", e.target.value)} />
            </Field>
            <p className="mt-1 text-xs">The previous placement is kept in the employee&apos;s history. Tasks already assigned stay with the cycle they belong to.</p>
          </Alert>
        )}
        <Checkbox label="Active (deactivating keeps all historical performance records)" checked={f.isActive} onChange={(e) => set("isActive", e.target.checked)} />
      </div>
    </Modal>
  );
}

function HistoryModal({ employee, departments, designations, employees, onClose }: {
  employee: Employee; departments: Department[]; designations: Designation[]; employees: Employee[]; onClose: () => void;
}) {
  const { data = [], isLoading, error } = useQuery({
    queryKey: ["employee-history", employee.id],
    queryFn: () => api.get<{ id: string; departmentId: string; designationId: string; lineManagerId: string | null; effectiveFrom: string; effectiveTo: string | null }[]>(`/employees/${employee.id}/history`),
  });
  return (
    <Modal open onClose={onClose} title={`Placement history — ${employee.fullName}`} size="lg">
      <Loadable isLoading={isLoading} error={error}>
        <Table>
          <thead><tr><th>From</th><th>To</th><th>Department</th><th>Designation</th><th>Line manager</th></tr></thead>
          <tbody>
            {data.map((h) => (
              <tr key={h.id}>
                <td>{date(h.effectiveFrom)}</td><td>{h.effectiveTo ? date(h.effectiveTo) : "Current"}</td>
                <td>{departments.find((d) => d.id === h.departmentId)?.name}</td>
                <td>{designations.find((d) => d.id === h.designationId)?.title}</td>
                <td>{employees.find((e) => e.id === h.lineManagerId)?.fullName ?? "—"}</td>
              </tr>
            ))}
          </tbody>
        </Table>
      </Loadable>
    </Modal>
  );
}

export default function MasterDataPage() {
  const [tab, setTab] = useState<Tab>("employees");
  const [search, setSearch] = useState("");
  const [modal, setModal] = useState<
    | { kind: "department"; item: Department | null }
    | { kind: "designation"; item: Designation | null }
    | { kind: "employee"; item: Employee | null }
    | { kind: "history"; item: Employee }
    | null
  >(null);
  const { departments, designations, employees } = useMasterData();
  const d = departments.data ?? [];
  const g = designations.data ?? [];
  const e = employees.data ?? [];
  const name = (id: string | null) => e.find((x) => x.id === id)?.fullName ?? "—";
  const q = search.trim().toLowerCase();
  const shownEmployees = e.filter((x) => !q || `${x.employeeCode} ${x.fullName} ${x.email}`.toLowerCase().includes(q));

  return (
    <>
      <PageHeader
        title="Master Data"
        description="Departments, designations, employees and reporting lines. Access scope across the system is derived from this data."
        actions={
          <Button onClick={() => setModal(tab === "employees" ? { kind: "employee", item: null } : tab === "departments" ? { kind: "department", item: null } : { kind: "designation", item: null })}>
            New {tab === "employees" ? "employee" : tab === "departments" ? "department" : "designation"}
          </Button>
        }
      />
      <Tabs
        tabs={[{ id: "employees", label: `Employees (${e.length})` }, { id: "departments", label: `Departments (${d.length})` }, { id: "designations", label: `Designations (${g.length})` }]}
        value={tab}
        onChange={setTab}
      />
      <Loadable isLoading={departments.isLoading || designations.isLoading || employees.isLoading} error={departments.error ?? designations.error ?? employees.error}>
        {tab === "employees" && (
          <>
            <Field label="Search" className="mb-3 w-72"><Input type="search" value={search} onChange={(ev) => setSearch(ev.target.value)} placeholder="Code, name or email" /></Field>
            {shownEmployees.length === 0 ? <Empty title="No employees found." /> : (
              <Card padded={false}>
                <Table>
                  <thead><tr><th>Code</th><th>Name</th><th>Department</th><th>Designation</th><th>Line manager</th><th>Alternate reviewer</th><th>Status</th><th /></tr></thead>
                  <tbody>
                    {shownEmployees.map((x) => (
                      <tr key={x.id} className={x.isActive ? "" : "text-slate-400"}>
                        <td className="whitespace-nowrap font-mono text-xs">{x.employeeCode}</td>
                        <td><p className="font-medium text-slate-900">{x.fullName}</p><p className="text-xs text-slate-500">{x.email}</p></td>
                        <td>{x.department?.name}</td>
                        <td>{x.designation?.title}</td>
                        <td>{name(x.lineManagerId)}</td>
                        <td>{name(x.alternateReviewerId)}</td>
                        <td>{x.isActive ? <Badge status={x.employmentStatus === "ACTIVE" ? "ACTIVE" : "WARNING"}>{label(x.employmentStatus)}</Badge> : <Badge status="CANCELLED">Inactive</Badge>}</td>
                        <td className="whitespace-nowrap text-right">
                          <Button size="sm" variant="ghost" onClick={() => setModal({ kind: "history", item: x })}>History</Button>
                          <Button size="sm" variant="ghost" onClick={() => setModal({ kind: "employee", item: x })}>Edit</Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </Table>
              </Card>
            )}
          </>
        )}
        {tab === "departments" && (
          <Card padded={false}>
            <Table>
              <thead><tr><th>Code</th><th>Name</th><th>Head</th><th className="text-right">Employees</th><th>Status</th><th /></tr></thead>
              <tbody>
                {d.map((x) => (
                  <tr key={x.id}>
                    <td className="font-mono text-xs">{x.code}</td><td className="font-medium text-slate-900">{x.name}</td>
                    <td>{name(x.headEmployeeId)}</td>
                    <td className="text-right tabular-nums">{e.filter((y) => y.departmentId === x.id && y.isActive).length}</td>
                    <td><Badge status={x.isActive ? "ACTIVE" : "CANCELLED"}>{x.isActive ? "Active" : "Inactive"}</Badge></td>
                    <td className="text-right"><Button size="sm" variant="ghost" onClick={() => setModal({ kind: "department", item: x })}>Edit</Button></td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </Card>
        )}
        {tab === "designations" && (
          <Card padded={false}>
            <Table>
              <thead><tr><th>Title</th><th>Department</th><th className="text-right">Employees</th><th>Status</th><th /></tr></thead>
              <tbody>
                {g.map((x) => (
                  <tr key={x.id}>
                    <td className="font-medium text-slate-900">{x.title}</td>
                    <td>{d.find((y) => y.id === x.departmentId)?.name ?? "Any"}</td>
                    <td className="text-right tabular-nums">{e.filter((y) => y.designationId === x.id && y.isActive).length}</td>
                    <td><Badge status={x.isActive ? "ACTIVE" : "CANCELLED"}>{x.isActive ? "Active" : "Inactive"}</Badge></td>
                    <td className="text-right"><Button size="sm" variant="ghost" onClick={() => setModal({ kind: "designation", item: x })}>Edit</Button></td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </Card>
        )}
      </Loadable>
      {modal?.kind === "department" && <DepartmentModal item={modal.item} employees={e} onClose={() => setModal(null)} />}
      {modal?.kind === "designation" && <DesignationModal item={modal.item} departments={d} onClose={() => setModal(null)} />}
      {modal?.kind === "employee" && <EmployeeModal item={modal.item} employees={e} departments={d} designations={g} onClose={() => setModal(null)} />}
      {modal?.kind === "history" && <HistoryModal employee={modal.item} departments={d} designations={g} employees={e} onClose={() => setModal(null)} />}
    </>
  );
}
