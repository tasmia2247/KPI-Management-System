"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Alert, Badge, Button, Card, ErrorAlert, Loadable, PageHeader, Stat, Table,
} from "@/components/ui";
import { api } from "@/lib/api";
import { dateTime, label } from "@/lib/format";

interface JobRun {
  id: string;
  status: "RUNNING" | "SUCCESS" | "FAILED";
  startedAt: string;
  finishedAt: string | null;
  details: string | null;
}

interface Health {
  status: "ok" | "degraded";
  environment: string;
  timezone: string;
  uptimeSeconds: number;
  database: { status: string; latencyMs: number; pendingMigrations: boolean };
  evidenceStorage: { writable: boolean };
  email: { enabled: boolean; failedDeliveries: number };
  cache: { entries: number; hits: number; misses: number };
  memoryMb: number;
  jobsEnabled: boolean;
  jobs: { name: string; lastRun: JobRun | null; lastSuccess: { finishedAt: string } | null }[];
}

function uptime(seconds: number) {
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  return d ? `${d}d ${h}h` : h ? `${h}h ${m}m` : `${m}m`;
}

export default function HealthPage() {
  const client = useQueryClient();
  const { data, isLoading, error, isFetching, refetch } = useQuery({
    queryKey: ["admin-health"],
    queryFn: () => api.get<Health>("/admin/health"),
    refetchInterval: 30_000,
    staleTime: 0,
  });
  const run = useMutation({
    mutationFn: (name: string) => api.post<JobRun>(`/admin/jobs/${name}/run`),
    onSuccess: () => client.invalidateQueries({ queryKey: ["admin-health"] }),
  });
  const hitRate = data && data.cache.hits + data.cache.misses > 0
    ? Math.round((data.cache.hits / (data.cache.hits + data.cache.misses)) * 100)
    : null;

  return (
    <>
      <PageHeader
        title="System Health"
        description="Database, evidence storage, email, cache and background jobs. Refreshes every 30 seconds."
        actions={<Button variant="secondary" loading={isFetching} onClick={() => refetch()}>Refresh</Button>}
      />
      <Loadable isLoading={isLoading} error={error}>
        {data && (
          <div className="space-y-4">
            {data.status !== "ok" && <Alert tone="danger" title="The system is degraded.">Database: {data.database.status}</Alert>}
            {data.database.pendingMigrations && <Alert tone="warning" title="Database migrations are pending.">Run the migration command before using new features.</Alert>}
            {!data.evidenceStorage.writable && <Alert tone="danger" title="Evidence storage is not writable.">File uploads will fail until the storage volume is fixed.</Alert>}
            {!data.jobsEnabled && <Alert tone="warning" title="Scheduled jobs are disabled on this instance (JOBS_ENABLED=false)." />}
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <Stat label="Database" value={data.database.status === "ok" ? "Healthy" : "Error"} hint={`${data.database.latencyMs} ms`} tone={data.database.status === "ok" ? "success" : "danger"} />
              <Stat label="Evidence storage" value={data.evidenceStorage.writable ? "Writable" : "Unavailable"} tone={data.evidenceStorage.writable ? "success" : "danger"} />
              <Stat label="Email notifications" value={data.email.enabled ? "Enabled" : "In-app only"} hint={data.email.enabled ? `${data.email.failedDeliveries} failed deliveries` : "SMTP is not configured"} tone={data.email.failedDeliveries ? "warning" : "neutral"} />
              <Stat label="Uptime" value={uptime(data.uptimeSeconds)} hint={`${data.environment} · ${data.timezone} · ${data.memoryMb} MB`} />
            </div>
            <Card title="API cache">
              <p className="text-sm text-slate-700">
                {data.cache.entries} cached entries · {data.cache.hits.toLocaleString()} hits · {data.cache.misses.toLocaleString()} misses
                {hitRate !== null && <> · <strong>{hitRate}%</strong> of reads served without querying the database</>}
              </p>
            </Card>
            <Card title="Background jobs" padded={false}>
              <ErrorAlert error={run.error} className="m-3" />
              <Table>
                <thead><tr><th>Job</th><th>Last run</th><th>Status</th><th>Result</th><th>Last success</th><th /></tr></thead>
                <tbody>
                  {data.jobs.map((j) => (
                    <tr key={j.name}>
                      <td className="font-medium text-slate-900">{label(j.name.replace(/-/g, "_"))}</td>
                      <td className="whitespace-nowrap text-xs">{dateTime(j.lastRun?.startedAt)}</td>
                      <td>{j.lastRun ? <Badge status={j.lastRun.status} /> : <span className="text-xs text-slate-500">Never run</span>}</td>
                      <td className="max-w-md truncate text-xs text-slate-600" title={j.lastRun?.details ?? ""}>{j.lastRun?.details?.split("\n")[0] ?? "—"}</td>
                      <td className="whitespace-nowrap text-xs">{dateTime(j.lastSuccess?.finishedAt)}</td>
                      <td className="text-right"><Button size="sm" variant="secondary" loading={run.isPending && run.variables === j.name} onClick={() => run.mutate(j.name)}>Run now</Button></td>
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
