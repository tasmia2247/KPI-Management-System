import { BarChart3 } from "lucide-react";
import type { ReactNode } from "react";

/** Centered card used by the sign-in and password screens. */
export function AuthCard({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle?: string;
  children: ReactNode;
}) {
  return (
    <main className="flex min-h-screen items-center justify-center bg-brand-900 px-4 py-10">
      <div className="w-full max-w-sm">
        <div className="mb-6 flex items-center justify-center gap-2 text-white">
          <BarChart3 className="h-7 w-7" aria-hidden />
          <span className="text-lg font-semibold">KPI Management System</span>
        </div>
        <div className="rounded-lg bg-white p-6 shadow-xl">
          <h1 className="text-lg font-semibold text-slate-900">{title}</h1>
          {subtitle && <p className="mt-1 text-sm text-slate-600">{subtitle}</p>}
          <div className="mt-5">{children}</div>
        </div>
        <p className="mt-4 text-center text-xs text-brand-200">
          HR &amp; ICT pilot · Authorised users only
        </p>
      </div>
    </main>
  );
}
