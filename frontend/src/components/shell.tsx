"use client";

import { useQuery } from "@tanstack/react-query";
import clsx from "clsx";
import {
  Activity, BarChart3, Bell, BookOpen, CalendarRange, CheckSquare, ClipboardCheck,
  ClipboardList, Database, FileBarChart, GitPullRequest, History, KeyRound,
  LayoutDashboard, ListChecks, LogOut, Menu, Scale, Settings, ShieldCheck, Trophy,
  Users, UsersRound, X, type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { api } from "@/lib/api";
import { date, ROLE_LABEL } from "@/lib/format";
import { CycleProvider, useCycle, useLogout, useMe } from "@/lib/session";
import type { AuthUser, Role } from "@/lib/types";
import { Alert, Badge, Spinner } from "./ui";

interface NavItem {
  href: string;
  label: string;
  icon: LucideIcon;
  roles: Role[];
  /** Only shown when the account is linked to an employee record. */
  needsEmployee?: boolean;
}

const ALL: Role[] = ["SUPER_ADMIN", "HR_ADMIN", "MANAGER", "EMPLOYEE", "MANAGEMENT"];

const NAV: { section: string; items: NavItem[] }[] = [
  {
    section: "Overview",
    items: [{ href: "/dashboard", label: "Dashboard", icon: LayoutDashboard, roles: ALL }],
  },
  {
    section: "My work",
    items: [
      { href: "/my/tasks", label: "My Tasks", icon: ListChecks, roles: ["EMPLOYEE", "MANAGER", "HR_ADMIN"], needsEmployee: true },
      { href: "/my/results", label: "My Results", icon: Trophy, roles: ["EMPLOYEE", "MANAGER", "HR_ADMIN"], needsEmployee: true },
    ],
  },
  {
    section: "Team",
    items: [
      { href: "/manager/assign", label: "Assign Tasks", icon: ClipboardList, roles: ["MANAGER"] },
      { href: "/manager/verification", label: "Verify Progress", icon: CheckSquare, roles: ["MANAGER", "HR_ADMIN"], needsEmployee: true },
      { href: "/manager/team", label: "Team Progress", icon: UsersRound, roles: ["MANAGER"] },
      { href: "/manager/requests", label: "My Requests", icon: GitPullRequest, roles: ["MANAGER"] },
    ],
  },
  {
    section: "HR control",
    items: [
      { href: "/hr/master-data", label: "Master Data", icon: Database, roles: ["HR_ADMIN"] },
      { href: "/hr/library", label: "KRA/KPI Library", icon: BookOpen, roles: ["HR_ADMIN", "MANAGER", "MANAGEMENT"] },
      { href: "/hr/cycles", label: "Evaluation Cycles", icon: CalendarRange, roles: ["HR_ADMIN"] },
      { href: "/hr/policy", label: "Scoring Policy", icon: Scale, roles: ["HR_ADMIN"] },
      { href: "/hr/requests", label: "Approvals", icon: GitPullRequest, roles: ["HR_ADMIN"] },
      { href: "/hr/audit", label: "Audit & Finalise", icon: ClipboardCheck, roles: ["HR_ADMIN"] },
    ],
  },
  {
    section: "Performance",
    items: [
      { href: "/results", label: "KPI Results", icon: BarChart3, roles: ["HR_ADMIN", "MANAGER", "MANAGEMENT"] },
      { href: "/reports", label: "Reports", icon: FileBarChart, roles: ["HR_ADMIN", "MANAGER", "MANAGEMENT", "EMPLOYEE"] },
    ],
  },
  {
    section: "Administration",
    items: [
      { href: "/admin/users", label: "Users & Roles", icon: Users, roles: ["SUPER_ADMIN"] },
      { href: "/admin/settings", label: "System Settings", icon: Settings, roles: ["SUPER_ADMIN"] },
      { href: "/admin/health", label: "System Health", icon: Activity, roles: ["SUPER_ADMIN"] },
    ],
  },
  {
    section: "Records",
    items: [
      { href: "/audit-log", label: "Audit Trail", icon: History, roles: ["HR_ADMIN", "SUPER_ADMIN", "MANAGER", "EMPLOYEE"] },
      { href: "/notifications", label: "Notifications", icon: Bell, roles: ALL },
    ],
  },
];

function visible(item: NavItem, user: AuthUser) {
  // Super Admin sees every page the system has (manages roles/users/settings
  // and oversees every KRA/KPI/task) — items gated on `needsEmployee` still
  // require a linked employee record.
  const roleOk = user.role === "SUPER_ADMIN" || item.roles.includes(user.role);
  return roleOk && (!item.needsEmployee || !!user.employeeId);
}

function Sidebar({ user, onNavigate }: { user: AuthUser; onNavigate?: () => void }) {
  const pathname = usePathname();
  return (
    <nav aria-label="Main" className="flex h-full flex-col overflow-y-auto bg-brand-900 px-3 py-4 text-brand-100">
      <Link href="/dashboard" className="mb-5 flex items-center gap-2 px-2 text-white" onClick={onNavigate}>
        <ShieldCheck className="h-6 w-6" aria-hidden />
        <span className="text-sm font-semibold leading-tight">
          KPI Management
          <span className="block text-xs font-normal text-brand-200">HR &amp; ICT Pilot</span>
        </span>
      </Link>
      {NAV.map(({ section, items }) => {
        const shown = items.filter((i) => visible(i, user));
        if (!shown.length) return null;
        return (
          <div key={section} className="mb-4">
            <p className="mb-1 px-2 text-[11px] font-semibold uppercase tracking-wider text-brand-200/70">{section}</p>
            <ul>
              {shown.map(({ href, label, icon: Icon }) => {
                const active = pathname === href || pathname.startsWith(`${href}/`);
                return (
                  <li key={href}>
                    <Link
                      href={href}
                      onClick={onNavigate}
                      aria-current={active ? "page" : undefined}
                      className={clsx(
                        "flex items-center gap-2.5 rounded-md px-2 py-1.5 text-sm",
                        active ? "bg-white/15 font-medium text-white" : "hover:bg-white/10 hover:text-white",
                      )}
                    >
                      <Icon className="h-4 w-4 shrink-0" aria-hidden />
                      {label}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        );
      })}
    </nav>
  );
}

function CyclePicker() {
  const { cycles, cycle, setCycleId } = useCycle();
  if (!cycles.length) return <span className="text-sm text-slate-500">No evaluation cycle yet</span>;
  return (
    <div className="flex min-w-0 items-center gap-2">
      <label htmlFor="cycle-picker" className="hidden text-xs font-medium text-slate-500 sm:block">Cycle</label>
      <select
        id="cycle-picker"
        value={cycle?.id ?? ""}
        onChange={(e) => setCycleId(e.target.value)}
        className="max-w-[46vw] truncate rounded-md border border-slate-300 bg-white px-2 py-1 text-sm font-medium text-slate-900"
      >
        {cycles.map((c) => (
          <option key={c.id} value={c.id}>{c.name}</option>
        ))}
      </select>
      {cycle && (
        <>
          <Badge status={cycle.status} />
          <span className="hidden text-xs text-slate-500 lg:inline">
            {date(cycle.startDate)} – {date(cycle.endDate)}
          </span>
        </>
      )}
    </div>
  );
}

function NotificationBell() {
  const { data } = useQuery({
    queryKey: ["notifications", "unread-count"],
    queryFn: () => api.get<{ count: number }>("/notifications/unread-count"),
    refetchInterval: 60_000,
  });
  const count = data?.count ?? 0;
  return (
    <Link
      href="/notifications"
      aria-label={count ? `${count} unread notifications` : "Notifications"}
      className="relative rounded-md p-1.5 text-slate-600 hover:bg-slate-100"
    >
      <Bell className="h-5 w-5" aria-hidden />
      {count > 0 && (
        <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-red-600 px-1 text-[10px] font-semibold text-white">
          {count > 99 ? "99+" : count}
        </span>
      )}
    </Link>
  );
}

function UserMenu({ user }: { user: AuthUser }) {
  const logout = useLogout();
  return (
    <div className="flex items-center gap-3">
      <div className="hidden text-right leading-tight sm:block">
        <p className="text-sm font-medium text-slate-900">{user.displayName}</p>
        <p className="text-xs text-slate-500">{ROLE_LABEL[user.role]}</p>
      </div>
      <span className="rounded-full bg-brand-50 px-2 py-0.5 text-xs font-medium text-brand-700 ring-1 ring-brand-200 sm:hidden">
        {ROLE_LABEL[user.role]}
      </span>
      <Link href="/change-password" aria-label="Change password" title="Change password" className="rounded-md p-1.5 text-slate-600 hover:bg-slate-100">
        <KeyRound className="h-4 w-4" aria-hidden />
      </Link>
      <button type="button" onClick={logout} aria-label="Sign out" title="Sign out" className="rounded-md p-1.5 text-slate-600 hover:bg-slate-100">
        <LogOut className="h-4 w-4" aria-hidden />
      </button>
    </div>
  );
}

/** Blocks pages the role may not open. The API enforces this again. */
function RoleGate({ user, children }: { user: AuthUser; children: ReactNode }) {
  const pathname = usePathname();
  const item = NAV.flatMap((s) => s.items).find(
    (i) => pathname === i.href || pathname.startsWith(`${i.href}/`),
  );
  if (item && !visible(item, user)) {
    return (
      <Alert tone="danger" title="You do not have access to this page.">
        Your role ({ROLE_LABEL[user.role]}) is not permitted to open it.
      </Alert>
    );
  }
  return <>{children}</>;
}

export function AppShell({ children }: { children: ReactNode }) {
  const { data, isLoading, error } = useMe();
  const [menuOpen, setMenuOpen] = useState(false);

  const router = useRouter();
  const mustChange = data?.user.mustChangePassword ?? false;
  useEffect(() => {
    if (mustChange) router.replace("/change-password");
  }, [mustChange, router]);

  if (isLoading) return <div className="pt-24"><Spinner label="Loading your workspace…" /></div>;
  if (error || !data) {
    // The API client redirects to /login on 401; this covers other failures.
    return (
      <div className="mx-auto max-w-md pt-24">
        <Alert tone="danger" title="The KPI system could not be reached.">
          Please check your connection and reload the page.
        </Alert>
      </div>
    );
  }
  const { user } = data;

  return (
    <CycleProvider>
      <div className="flex min-h-screen">
        <aside className="no-print fixed inset-y-0 left-0 z-20 hidden w-56 lg:block">
          <Sidebar user={user} />
        </aside>
        {menuOpen && (
          <div className="no-print fixed inset-0 z-30 lg:hidden">
            <button type="button" aria-label="Close menu" className="absolute inset-0 bg-slate-900/50" onClick={() => setMenuOpen(false)} />
            <div className="absolute inset-y-0 left-0 w-60">
              <Sidebar user={user} onNavigate={() => setMenuOpen(false)} />
            </div>
          </div>
        )}
        <div className="flex min-w-0 flex-1 flex-col lg:pl-56">
          <header className="no-print sticky top-0 z-10 flex items-center justify-between gap-3 border-b border-slate-200 bg-white px-4 py-2.5">
            <div className="flex min-w-0 items-center gap-2">
              <button type="button" className="rounded-md p-1.5 text-slate-600 hover:bg-slate-100 lg:hidden" aria-label={menuOpen ? "Close menu" : "Open menu"} onClick={() => setMenuOpen((v) => !v)}>
                {menuOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
              </button>
              <CyclePicker />
            </div>
            <div className="flex items-center gap-2">
              <NotificationBell />
              <UserMenu user={user} />
            </div>
          </header>
          <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-5">
            <RoleGate user={user}>{children}</RoleGate>
          </main>
        </div>
      </div>
    </CycleProvider>
  );
}
