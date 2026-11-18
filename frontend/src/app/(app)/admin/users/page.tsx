"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import {
  Alert, Badge, Button, Card, Checkbox, ErrorAlert, Field, Input, Loadable, Modal,
  PageHeader, Select, Table,
} from "@/components/ui";
import { api } from "@/lib/api";
import { dateTime, ROLE_LABEL } from "@/lib/format";
import { REFERENCE, useUser } from "@/lib/session";
import type { Employee, Role, UserAccount } from "@/lib/types";

const ROLES = Object.keys(ROLE_LABEL) as Role[];

/** A temporary password is shown exactly once, to hand to the user. */
function TempPassword({ email, password, onClose }: { email: string; password: string; onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  return (
    <Modal open onClose={onClose} title="Temporary password" footer={<Button onClick={onClose}>Done</Button>}>
      <div className="space-y-3">
        <Alert tone="warning" title="Copy this now — it will not be shown again.">
          Give it to {email} through a secure channel. They must choose a new password at first sign-in.
        </Alert>
        <div className="flex items-center gap-2">
          <code className="flex-1 select-all rounded-md border border-slate-300 bg-slate-50 px-3 py-2 font-mono text-sm">{password}</code>
          <Button variant="secondary" onClick={() => { void navigator.clipboard.writeText(password); setCopied(true); }}>{copied ? "Copied" : "Copy"}</Button>
        </div>
      </div>
    </Modal>
  );
}

function UserModal({
  item, users, employees, onClose, onCreated,
}: {
  item: UserAccount | null; users: UserAccount[]; employees: Employee[]; onClose: () => void;
  onCreated: (email: string, password: string) => void;
}) {
  const client = useQueryClient();
  const me = useUser();
  const [email, setEmail] = useState(item?.email ?? "");
  const [displayName, setDisplayName] = useState(item?.displayName ?? "");
  const [role, setRole] = useState<Role>(item?.role ?? "EMPLOYEE");
  const [employeeId, setEmployeeId] = useState(item?.employeeId ?? "");
  const [isActive, setActive] = useState(item?.isActive ?? true);

  const linked = new Set(users.filter((u) => u.id !== item?.id).map((u) => u.employeeId));
  const free = employees.filter((e) => e.isActive && !linked.has(e.id));
  const needsEmployee = role === "MANAGER" || role === "EMPLOYEE";
  const isSelf = item?.id === me.id;

  const save = useMutation({
    mutationFn: async (): Promise<{ email: string; temporaryPassword: string } | null> => {
      if (item) {
        await api.patch(`/users/${item.id}`, { displayName, role, employeeId: employeeId || null, isActive });
        return null;
      }
      return api.post("/users", { email, displayName, role, employeeId: employeeId || undefined });
    },
    onSuccess: (created) => {
      void client.invalidateQueries({ queryKey: ["users"] });
      void client.invalidateQueries({ queryKey: ["dashboard"] });
      onClose();
      if (created) onCreated(created.email, created.temporaryPassword);
    },
  });

  return (
    <Modal
      open onClose={onClose} title={item ? `Edit account — ${item.email}` : "New user account"}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={save.isPending} disabled={!email.includes("@") || displayName.length < 2 || (needsEmployee && !employeeId)} onClick={() => save.mutate()}>{item ? "Save" : "Create account"}</Button></>}
    >
      <div className="space-y-3">
        <ErrorAlert error={save.error} />
        <Field label="Email (sign-in name)" required><Input type="email" value={email} disabled={!!item} onChange={(e) => setEmail(e.target.value)} /></Field>
        <Field label="Display name" required><Input value={displayName} maxLength={150} onChange={(e) => setDisplayName(e.target.value)} /></Field>
        <Field label="Role" required hint={isSelf ? "You cannot change your own role." : undefined}>
          <Select value={role} disabled={isSelf} onChange={(e) => setRole(e.target.value as Role)}>
            {ROLES.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
          </Select>
        </Field>
        <Field
          label="Linked employee record" required={needsEmployee}
          hint="Maintained by HR. Department scope and reporting lines come from this record — required for Managers and Employees."
        >
          <Select
            value={employeeId}
            onChange={(e) => {
              setEmployeeId(e.target.value);
              const emp = employees.find((x) => x.id === e.target.value);
              if (emp && !item) { setDisplayName((n) => n || emp.fullName); setEmail((m) => m || emp.email); }
            }}
          >
            <option value="">None</option>
            {free.map((e) => <option key={e.id} value={e.id}>{e.fullName} — {e.department?.name}</option>)}
          </Select>
        </Field>
        {item && <Checkbox label="Account is active (deactivating signs the user out and keeps all history)" checked={isActive} disabled={isSelf} onChange={(e) => setActive(e.target.checked)} />}
        {!item && <p className="text-xs text-slate-500">A temporary password is generated and shown once after the account is created.</p>}
      </div>
    </Modal>
  );
}

export default function UsersPage() {
  const client = useQueryClient();
  const me = useUser();
  const [search, setSearch] = useState("");
  const [editing, setEditing] = useState<{ item: UserAccount | null } | null>(null);
  const [temp, setTemp] = useState<{ email: string; password: string } | null>(null);
  const users = useQuery({ queryKey: ["users"], queryFn: () => api.get<UserAccount[]>("/users") });
  const employees = useQuery({ queryKey: ["employees"], queryFn: () => api.get<Employee[]>("/employees"), ...REFERENCE });

  const resetPassword = useMutation({
    mutationFn: (u: UserAccount) => api.post<{ temporaryPassword: string }>(`/users/${u.id}/reset-password`),
    onSuccess: (res, u) => { setTemp({ email: u.email, password: res.temporaryPassword }); void client.invalidateQueries({ queryKey: ["users"] }); },
  });
  const unlock = useMutation({
    mutationFn: (u: UserAccount) => api.post(`/users/${u.id}/unlock`),
    onSuccess: () => client.invalidateQueries({ queryKey: ["users"] }),
  });

  const q = search.trim().toLowerCase();
  const rows = (users.data ?? []).filter((u) => !q || `${u.email} ${u.displayName} ${ROLE_LABEL[u.role]}`.toLowerCase().includes(q));
  const isLocked = (u: UserAccount) => !!u.lockedUntil && new Date(u.lockedUntil).getTime() > new Date().getTime();

  return (
    <>
      <PageHeader
        title="User Accounts"
        description="Create accounts, assign roles, activate or deactivate, unlock and reset passwords. Account administration grants no authority over KPI policy, achievements or scores."
        actions={<Button onClick={() => setEditing({ item: null })}>New account</Button>}
      />
      <Field label="Search" className="mb-3 w-72"><Input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Name, email or role" /></Field>
      <ErrorAlert error={resetPassword.error ?? unlock.error} className="mb-3" />
      <Loadable isLoading={users.isLoading} error={users.error}>
        <Card padded={false}>
          <Table>
            <thead><tr><th>Account</th><th>Role</th><th>Employee record</th><th>Status</th><th>Last sign-in</th><th /></tr></thead>
            <tbody>
              {rows.map((u) => (
                <tr key={u.id} className={u.isActive ? "" : "text-slate-400"}>
                  <td><p className="font-medium text-slate-900">{u.displayName}{u.id === me.id && <span className="ml-1 text-xs font-normal text-slate-500">(you)</span>}</p><p className="text-xs text-slate-500">{u.email}</p></td>
                  <td>{ROLE_LABEL[u.role]}</td>
                  <td>{u.employee ? <>{u.employee.employeeCode} · {u.employee.department?.name}</> : <span className="text-slate-400">Not linked</span>}</td>
                  <td className="space-x-1">
                    <Badge status={u.isActive ? "ACTIVE" : "CANCELLED"}>{u.isActive ? "Active" : "Deactivated"}</Badge>
                    {isLocked(u) && <Badge status="ERROR">Locked</Badge>}
                    {u.mustChangePassword && <Badge status="WARNING">Must change password</Badge>}
                  </td>
                  <td className="whitespace-nowrap text-xs">{dateTime(u.lastLoginAt)}</td>
                  <td className="whitespace-nowrap text-right">
                    {isLocked(u) && <Button size="sm" variant="ghost" loading={unlock.isPending && unlock.variables?.id === u.id} onClick={() => unlock.mutate(u)}>Unlock</Button>}
                    <Button size="sm" variant="ghost" disabled={u.id === me.id} loading={resetPassword.isPending && resetPassword.variables?.id === u.id} onClick={() => resetPassword.mutate(u)}>Reset password</Button>
                    <Button size="sm" variant="ghost" onClick={() => setEditing({ item: u })}>Edit</Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </Table>
        </Card>
      </Loadable>
      {editing && (
        <UserModal
          key={editing.item?.id ?? "new"} item={editing.item} users={users.data ?? []} employees={employees.data ?? []}
          onClose={() => setEditing(null)} onCreated={(email, password) => setTemp({ email, password })}
        />
      )}
      {temp && <TempPassword email={temp.email} password={temp.password} onClose={() => setTemp(null)} />}
    </>
  );
}
