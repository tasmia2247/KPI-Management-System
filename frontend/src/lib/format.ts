import type { Role } from "./types";

export const ROLE_LABEL: Record<Role, string> = {
  SUPER_ADMIN: "Super Admin",
  HR_ADMIN: "HR Admin",
  MANAGER: "Department Manager",
  EMPLOYEE: "Employee",
  MANAGEMENT: "Management",
};

export const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** "UNDER_EVALUATION" → "Under evaluation" */
export function label(value: string | null | undefined): string {
  if (!value) return "—";
  const s = value.replace(/_/g, " ").toLowerCase();
  return s.charAt(0).toUpperCase() + s.slice(1);
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Formats a YYYY-MM-DD business date without any timezone shift. */
export function date(value: string | null | undefined): string {
  if (!value) return "—";
  const [y, m, d] = value.slice(0, 10).split("-").map(Number);
  return `${d} ${MONTHS[m - 1]} ${y}`;
}

export function dateTime(value: string | null | undefined): string {
  if (!value) return "—";
  return new Date(value).toLocaleString("en-GB", {
    day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit",
  });
}

export function percent(value: number | null | undefined): string {
  return value === null || value === undefined ? "—" : `${Number(value.toFixed(2))}%`;
}

export function score(value: number | null | undefined): string {
  return value === null || value === undefined ? "—" : value.toFixed(1);
}

export function fileSize(bytes: number | null): string {
  if (!bytes) return "";
  return bytes < 1024 * 1024 ? `${Math.ceil(bytes / 1024)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export type Tone = "neutral" | "info" | "success" | "warning" | "danger";

/** One colour meaning per state, used consistently across every screen. */
const TONES: Record<string, Tone> = {
  // cycles
  DRAFT: "neutral", OPEN: "info", UNDER_EVALUATION: "warning", FINALISED: "success", CLOSED: "neutral",
  // tasks
  ASSIGNED: "info", IN_PROGRESS: "info", PENDING_VERIFICATION: "warning", VERIFIED: "success",
  OVERDUE: "danger", COMPLETED: "success", CANCELLED: "neutral", CARRIED_FORWARD: "neutral",
  // updates
  SUBMITTED: "warning", PENDING_REVIEW: "warning", APPROVED: "success", REVISED: "success",
  SENT_BACK: "danger", MISSED: "danger",
  // audit / evaluation
  PENDING: "neutral", FLAGGED: "danger", RETURNED: "warning", REOPENED: "warning",
  PENDING_EVALUATION: "neutral", INCOMPLETE: "warning", NOT_EVALUATED: "neutral",
  // requests / misc
  REJECTED: "danger", ACTIVE: "success", NOT_STARTED: "neutral", ERROR: "danger", WARNING: "warning",
  SUCCESS: "success", FAILED: "danger", RUNNING: "info",
};

export function tone(status: string | null | undefined): Tone {
  return (status && TONES[status]) || "neutral";
}

export function todayIso(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
