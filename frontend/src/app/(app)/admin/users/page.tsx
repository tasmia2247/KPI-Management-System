"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import {
  Alert, Badge, Button, Card, Checkbox, ErrorAlert, Field, Input, Loadable, Modal,
  PageHeader, Select, Table, Tabs, Textarea,
} from "@/components/ui";
import { api } from "@/lib/api";
import { dateTime, ROLE_LABEL } from "@/lib/format";
import { REFERENCE, useUser } from "@/lib/session";
import type {
  Employee, PermissionRecord, PermissionTemplate, Role, RoleRecord, UserAccount,
} from "@/lib/types";

const ROLES = Object.keys(ROLE_LABEL) as Role[];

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
      void client.invalidateQueries({ queryKey: ["catalog-roles"] });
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

function UsersPanel({ onTempPassword }: { onTempPassword: (email: string, password: string) => void }) {
  const client = useQueryClient();
  const me = useUser();
  const [search, setSearch] = useState("");
  const [editing, setEditing] = useState<{ item: UserAccount | null } | null>(null);
  const users = useQuery({ queryKey: ["users"], queryFn: () => api.get<UserAccount[]>("/users") });
  const employees = useQuery({ queryKey: ["employees"], queryFn: () => api.get<Employee[]>("/employees"), ...REFERENCE });

  const resetPassword = useMutation({
    mutationFn: (u: UserAccount) => api.post<{ temporaryPassword: string }>(`/users/${u.id}/reset-password`),
    onSuccess: (res, u) => { onTempPassword(u.email, res.temporaryPassword); void client.invalidateQueries({ queryKey: ["users"] }); },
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
      <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
        <Field label="Search" className="w-72"><Input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Name, email or role" /></Field>
        <Button onClick={() => setEditing({ item: null })}>New account</Button>
      </div>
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
          onClose={() => setEditing(null)} onCreated={onTempPassword}
        />
      )}
    </>
  );
}

// ---- Status pill (On/Off, Active/Inactive) --------------------------------

function StatusPill({ on, labels }: { on: boolean; labels: [string, string] }) {
  return (
    <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset ${on ? "bg-emerald-50 text-emerald-700 ring-emerald-200" : "bg-slate-100 text-slate-600 ring-slate-300"}`}>
      {on ? labels[0] : labels[1]}
    </span>
  );
}

// ---- Roles tab ------------------------------------------------------------

function RoleModal({ item, onClose }: { item: RoleRecord | null; onClose: () => void }) {
  const client = useQueryClient();
  const isNew = !item;
  const [code, setCode] = useState(item?.code ?? "");
  const [label, setLabel] = useState(item?.label ?? "");
  const [description, setDescription] = useState(item?.description ?? "");
  const [baseRole, setBaseRole] = useState<Role>(item?.baseRole ?? "EMPLOYEE");
  const [isActive, setActive] = useState(item?.isActive ?? true);

  const save = useMutation({
    mutationFn: async () => {
      if (isNew) {
        return api.post<RoleRecord>("/users/catalog/roles", { code, label, description, baseRole });
      }
      return api.patch<RoleRecord>(`/users/catalog/roles/${item!.id}`, {
        label, description, isActive, ...(item!.isSystem ? {} : { baseRole }),
      });
    },
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ["catalog-roles"] });
      void client.invalidateQueries({ queryKey: ["catalog-permissions"] });
      void client.invalidateQueries({ queryKey: ["catalog-templates"] });
      onClose();
    },
  });

  const del = useMutation({
    mutationFn: () => api.delete(`/users/catalog/roles/${item!.id}`),
    onSuccess: () => { void client.invalidateQueries({ queryKey: ["catalog-roles"] }); onClose(); },
  });

  return (
    <Modal
      open onClose={onClose}
      title={isNew ? "New role" : `Edit role — ${item!.label}`}
      footer={
        <>
          {!isNew && !item!.isSystem && (
            <Button variant="danger" loading={del.isPending} onClick={() => del.mutate()}>Delete</Button>
          )}
          <span className="flex-1" />
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button loading={save.isPending} disabled={label.length < 2 || (isNew && code.length < 2)} onClick={() => save.mutate()}>
            {isNew ? "Create role" : "Save"}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <ErrorAlert error={save.error ?? del.error} />
        <Field label="Code" required hint={isNew ? "UPPER_SNAKE, 2–40 characters." : "The code of a system role cannot be changed."}>
          <Input value={code} disabled={!isNew} maxLength={40} onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9_]/g, ""))} placeholder="E.G. REGIONAL_MANAGER" />
        </Field>
        <Field label="Display label" required>
          <Input value={label} maxLength={80} onChange={(e) => setLabel(e.target.value)} />
        </Field>
        <Field label="Description">
          <Textarea value={description} rows={3} maxLength={500} onChange={(e) => setDescription(e.target.value)} />
        </Field>
        <Field
          label="Base role" required
          hint={item?.isSystem
            ? "System role — base cannot change. Edit label, description or grants instead."
            : "Runtime enforcement uses this base role's permissions until users are directly assigned to this custom role in a later release."}
        >
          <Select value={baseRole} disabled={item?.isSystem ?? false} onChange={(e) => setBaseRole(e.target.value as Role)}>
            {ROLES.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
          </Select>
        </Field>
        {!isNew && (
          <Checkbox
            label="Role is active"
            checked={isActive}
            disabled={item!.isSystem}
            onChange={(e) => setActive(e.target.checked)}
          />
        )}
        {!isNew && item!.isSystem && (
          <Alert tone="info" title="System role">
            This is one of the five built-in roles. You can rename it, edit its description and change its permission grants.
          </Alert>
        )}
      </div>
    </Modal>
  );
}

function RolesPanel() {
  const roles = useQuery({ queryKey: ["catalog-roles"], queryFn: () => api.get<RoleRecord[]>("/users/catalog/roles") });
  const [editing, setEditing] = useState<{ item: RoleRecord | null } | null>(null);

  return (
    <Loadable isLoading={roles.isLoading} error={roles.error}>
      <Card padded={false}>
        <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
          <h2 className="text-base font-semibold text-slate-900">Roles ({roles.data?.length ?? 0})</h2>
          <Button onClick={() => setEditing({ item: null })}>New Role</Button>
        </div>
        <Table>
          <thead>
            <tr>
              <th>Role</th>
              <th className="text-right">Users</th>
              <th className="text-right">Permissions</th>
              <th>Status</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {(roles.data ?? []).map((r) => (
              <tr key={r.id}>
                <td>
                  <p className="font-semibold text-slate-900">{r.label}{r.isSystem && <span className="ml-2 text-[11px] font-normal uppercase tracking-wider text-slate-400">system</span>}</p>
                  <p className="font-mono text-xs uppercase text-slate-500">{r.code}</p>
                  {r.description && <p className="mt-1 max-w-xl text-sm text-slate-600">{r.description}</p>}
                </td>
                <td className="text-right text-sm text-slate-700">{r.userCount}</td>
                <td className="text-right text-sm text-slate-700">{r.permissionCount}</td>
                <td><StatusPill on={r.isActive} labels={["Active", "Inactive"]} /></td>
                <td className="text-right">
                  <Button size="sm" variant="ghost" onClick={() => setEditing({ item: r })}>Edit</Button>
                </td>
              </tr>
            ))}
          </tbody>
        </Table>
      </Card>
      {editing && <RoleModal key={editing.item?.id ?? "new"} item={editing.item} onClose={() => setEditing(null)} />}
    </Loadable>
  );
}

// ---- Permissions tab ------------------------------------------------------

function PermissionModal({ item, roles, onClose }: { item: PermissionRecord | null; roles: RoleRecord[]; onClose: () => void }) {
  const client = useQueryClient();
  const isNew = !item;
  const [module, setModule] = useState(item?.module ?? "");
  const [action, setAction] = useState(item?.action ?? "");
  const [code, setCode] = useState(item?.code ?? "");
  const [description, setDescription] = useState(item?.description ?? "");
  const [isActive, setActive] = useState(item?.isActive ?? true);
  const grantedIds = new Set((item?.grantedRoles ?? []).map((r) => r.id));
  const [grants, setGrants] = useState<Record<string, boolean>>(
    Object.fromEntries(roles.map((r) => [r.id, grantedIds.has(r.id)])),
  );

  const save = useMutation({
    mutationFn: async () => {
      let saved: PermissionRecord;
      if (isNew) {
        saved = await api.post<PermissionRecord>("/users/catalog/permissions", { module, action, code, description });
      } else {
        saved = await api.patch<PermissionRecord>(`/users/catalog/permissions/${item!.id}`, { module, action, description, isActive });
      }
      // Reconcile grants against desired state.
      const current = new Set(saved.grantedRoles.map((r) => r.id));
      for (const [rid, want] of Object.entries(grants)) {
        if (want && !current.has(rid)) {
          await api.post(`/users/catalog/permissions/${saved.id}/grant`, { roleId: rid, granted: true });
        } else if (!want && current.has(rid)) {
          await api.post(`/users/catalog/permissions/${saved.id}/grant`, { roleId: rid, granted: false });
        }
      }
    },
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ["catalog-permissions"] });
      void client.invalidateQueries({ queryKey: ["catalog-roles"] });
      void client.invalidateQueries({ queryKey: ["catalog-templates"] });
      onClose();
    },
  });

  const del = useMutation({
    mutationFn: () => api.delete(`/users/catalog/permissions/${item!.id}`),
    onSuccess: () => { void client.invalidateQueries({ queryKey: ["catalog-permissions"] }); onClose(); },
  });

  return (
    <Modal
      open onClose={onClose}
      title={isNew ? "New permission" : `Edit permission — ${item!.action}`}
      footer={
        <>
          {!isNew && !item!.isSystem && <Button variant="danger" loading={del.isPending} onClick={() => del.mutate()}>Delete</Button>}
          <span className="flex-1" />
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button loading={save.isPending} disabled={module.length < 2 || action.length < 2 || (isNew && code.length < 2)} onClick={() => save.mutate()}>
            {isNew ? "Create permission" : "Save"}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <ErrorAlert error={save.error ?? del.error} />
        <div className="grid grid-cols-2 gap-3">
          <Field label="Module" required><Input value={module} maxLength={40} onChange={(e) => setModule(e.target.value)} /></Field>
          <Field label="Action (label)" required><Input value={action} maxLength={80} onChange={(e) => setAction(e.target.value)} /></Field>
        </div>
        <Field label="Code" required hint={isNew ? "lowercase, dots or dashes, e.g. module.verb-noun" : "Permission codes cannot be renamed."}>
          <Input value={code} disabled={!isNew} maxLength={80} onChange={(e) => setCode(e.target.value.toLowerCase().replace(/[^a-z0-9.-]/g, ""))} placeholder="e.g. library.view" />
        </Field>
        <Field label="Description"><Textarea value={description} rows={2} maxLength={500} onChange={(e) => setDescription(e.target.value)} /></Field>
        {!isNew && (
          <Checkbox label="Permission is enabled globally (turning it off revokes the capability for everyone)" checked={isActive} onChange={(e) => setActive(e.target.checked)} />
        )}
        <div>
          <p className="mb-1 text-sm font-medium text-slate-700">Granted by roles</p>
          <div className="grid grid-cols-1 gap-1 rounded-md border border-slate-200 p-2 sm:grid-cols-2">
            {roles.map((r) => (
              <Checkbox
                key={r.id}
                label={<><span className="font-medium">{r.label}</span> <span className="text-xs text-slate-500">({r.code})</span></>}
                checked={!!grants[r.id]}
                onChange={(e) => setGrants((g) => ({ ...g, [r.id]: e.target.checked }))}
              />
            ))}
          </div>
        </div>
      </div>
    </Modal>
  );
}

function PermissionsPanel() {
  const client = useQueryClient();
  const perms = useQuery({ queryKey: ["catalog-permissions"], queryFn: () => api.get<PermissionRecord[]>("/users/catalog/permissions") });
  const roles = useQuery({ queryKey: ["catalog-roles"], queryFn: () => api.get<RoleRecord[]>("/users/catalog/roles") });
  const [filter, setFilter] = useState<string>("");
  const [editing, setEditing] = useState<{ item: PermissionRecord | null } | null>(null);

  const toggleActive = useMutation({
    mutationFn: (p: PermissionRecord) => api.patch(`/users/catalog/permissions/${p.id}`, { isActive: !p.isActive }),
    onSuccess: () => client.invalidateQueries({ queryKey: ["catalog-permissions"] }),
  });

  const grouped = useMemo(() => {
    const list = (perms.data ?? []).filter((p) => !filter || p.grantedRoles.some((r) => r.id === filter));
    const m = new Map<string, PermissionRecord[]>();
    for (const p of list) {
      const arr = m.get(p.module) ?? [];
      arr.push(p);
      m.set(p.module, arr);
    }
    return [...m.entries()];
  }, [perms.data, filter]);

  return (
    <Loadable isLoading={perms.isLoading || roles.isLoading} error={perms.error ?? roles.error}>
      <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
        <Field label="Filter by role" className="w-72">
          <Select value={filter} onChange={(e) => setFilter(e.target.value)}>
            <option value="">All roles</option>
            {(roles.data ?? []).map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
          </Select>
        </Field>
        <Button onClick={() => setEditing({ item: null })}>New permission</Button>
      </div>
      <Card padded={false}>
        <div className="border-b border-slate-200 px-4 py-3">
          <h2 className="text-base font-semibold text-slate-900">Permission catalogue</h2>
          <p className="mt-0.5 text-sm text-slate-600">Every right in the KPI system, grouped by module. Edit a permission to rename it, describe it, change grants or switch it off for everyone.</p>
        </div>
        <Table>
          <thead>
            <tr>
              <th>Module</th>
              <th>Action</th>
              <th>Permission Code</th>
              <th>Granted by roles</th>
              <th>Status</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {grouped.flatMap(([module, items]) =>
              items.map((p, idx) => (
                <tr key={p.id}>
                  <td className="align-top">{idx === 0 ? <span className="font-semibold text-slate-900">{module}</span> : null}</td>
                  <td><p className="font-medium text-slate-900">{p.action}</p>{p.description && <p className="text-xs text-slate-500">{p.description}</p>}</td>
                  <td><code className="whitespace-nowrap font-mono text-xs text-slate-700">{p.code}</code></td>
                  <td><div className="flex flex-wrap gap-1">{p.grantedRoles.map((r) => <Badge key={r.id} status="INFO">{r.label}</Badge>)}{p.grantedRoles.length === 0 && <span className="text-xs text-slate-400">None</span>}</div></td>
                  <td>
                    <button
                      type="button"
                      onClick={() => toggleActive.mutate(p)}
                      className="inline-flex"
                      aria-label={p.isActive ? "Turn off" : "Turn on"}
                      disabled={toggleActive.isPending}
                    >
                      <StatusPill on={p.isActive} labels={["On", "Off"]} />
                    </button>
                  </td>
                  <td className="text-right"><Button size="sm" variant="ghost" onClick={() => setEditing({ item: p })}>Edit</Button></td>
                </tr>
              )),
            )}
          </tbody>
        </Table>
      </Card>
      {editing && (
        <PermissionModal
          key={editing.item?.id ?? "new"}
          item={editing.item}
          roles={roles.data ?? []}
          onClose={() => setEditing(null)}
        />
      )}
    </Loadable>
  );
}

// ---- Permission Templates tab --------------------------------------------

function TemplatesPanel() {
  const templates = useQuery({ queryKey: ["catalog-templates"], queryFn: () => api.get<PermissionTemplate[]>("/users/catalog/permission-templates") });
  return (
    <Loadable isLoading={templates.isLoading} error={templates.error}>
      <div className="space-y-4">
        {(templates.data ?? []).map((t) => (
          <Card key={t.roleId} padded={false}>
            <div className="flex items-start justify-between gap-4 border-b border-slate-200 px-4 py-3">
              <div>
                <p className="font-semibold text-slate-900">{t.label}</p>
                <p className="text-xs text-slate-500">{t.description}</p>
              </div>
              <Badge status="INFO">{t.permissions.length} permission(s)</Badge>
            </div>
            <ul className="divide-y divide-slate-100">
              {t.permissions.map((p) => (
                <li key={p.id} className="flex items-start justify-between gap-4 px-4 py-2">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-slate-900">{p.action}</p>
                    <p className="text-xs text-slate-500">{p.module}{p.description ? ` — ${p.description}` : ""}</p>
                  </div>
                  <code className="whitespace-nowrap font-mono text-xs text-slate-500">{p.code}</code>
                </li>
              ))}
            </ul>
          </Card>
        ))}
      </div>
    </Loadable>
  );
}

// ---- Page -----------------------------------------------------------------

type TabId = "users" | "roles" | "permissions" | "templates";

export default function UsersAndRolesPage() {
  const [tab, setTab] = useState<TabId>("users");
  const [temp, setTemp] = useState<{ email: string; password: string } | null>(null);

  return (
    <>
      <PageHeader
        title="Users & Roles"
        description="Manage user accounts, roles and permissions. Super Admin edits role grants, toggles permissions on or off, and defines additional roles."
      />
      <Tabs<TabId>
        tabs={[
          { id: "users", label: "Users" },
          { id: "roles", label: "Roles" },
          { id: "permissions", label: "Permissions" },
          { id: "templates", label: "Permission Templates" },
        ]}
        value={tab}
        onChange={setTab}
      />
      {tab === "users" && <UsersPanel onTempPassword={(email, password) => setTemp({ email, password })} />}
      {tab === "roles" && <RolesPanel />}
      {tab === "permissions" && <PermissionsPanel />}
      {tab === "templates" && <TemplatesPanel />}
      {temp && <TempPassword email={temp.email} password={temp.password} onClose={() => setTemp(null)} />}
    </>
  );
}
