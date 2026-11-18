"use client";

import { dateTime, label } from "@/lib/format";
import type { AuditLogEntry } from "@/lib/types";
import { Table } from "./ui";

function compact(value: unknown): string {
  if (value === null || value === undefined) return "";
  const text = typeof value === "string" ? value : JSON.stringify(value);
  return text.length > 220 ? `${text.slice(0, 220)}…` : text;
}

/** Audit entries with actor, time, action and old/new values (AC-10). */
export function AuditTrailTable({ entries }: { entries: AuditLogEntry[] }) {
  return (
    <Table>
      <thead>
        <tr><th>When</th><th>Who</th><th>Action</th><th>Record</th><th>Old value</th><th>New value</th><th>Reason</th></tr>
      </thead>
      <tbody>
        {entries.map((e) => (
          <tr key={e.id}>
            <td className="whitespace-nowrap text-xs">{dateTime(e.createdAt)}</td>
            <td className="text-xs">
              {e.actorEmail ?? "System"}
              <span className="block text-slate-500">{label(e.actorRole)}</span>
            </td>
            <td className="whitespace-nowrap text-xs font-medium">{label(e.action)}</td>
            <td className="text-xs text-slate-600">{e.entityType}</td>
            <td className="max-w-56 break-words font-mono text-[11px] text-slate-600">{compact(e.oldValue)}</td>
            <td className="max-w-64 break-words font-mono text-[11px] text-slate-600">{compact(e.newValue)}</td>
            <td className="max-w-48 text-xs">{e.reason ?? ""}</td>
          </tr>
        ))}
      </tbody>
    </Table>
  );
}
