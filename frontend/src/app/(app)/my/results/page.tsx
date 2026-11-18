"use client";

import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { TrendLine } from "@/components/charts";
import { ResultDetailModal } from "@/components/result-detail";
import { Badge, Button, Card, Empty, Loadable, PageHeader, Table } from "@/components/ui";
import { api } from "@/lib/api";
import { dateTime, score } from "@/lib/format";
import type { ResultRow } from "@/lib/types";

export default function MyResultsPage() {
  const [openId, setOpenId] = useState<string | null>(null);
  const { data = [], isLoading, error } = useQuery({
    queryKey: ["results", "mine"],
    queryFn: () => api.get<ResultRow[]>("/results/mine"),
  });
  // Oldest first for the trend; 3- and 6-month cycles are never blended.
  const trend = [...data]
    .reverse()
    .filter((r) => r.overallScore !== null)
    .map((r) => ({ cycle: r.cycleName, score: r.overallScore }));

  return (
    <>
      <PageHeader
        title="My Results"
        description="Your finalised KPI results. A result appears here after HR finalises the cycle and publishes the results."
      />
      <Loadable isLoading={isLoading} error={error}>
        {data.length === 0 ? (
          <Empty title="No published results yet.">
            Scores are calculated only from manager-verified, HR-finalised progress.
          </Empty>
        ) : (
          <div className="space-y-4">
            {trend.length > 1 && (
              <Card title="My score across cycles">
                <TrendLine rows={trend} labelKey="cycle" series={[{ key: "score", label: "Overall score" }]} />
              </Card>
            )}
            <Card padded={false}>
              <Table>
                <thead><tr><th>Cycle</th><th>Status</th><th className="text-right">Overall score / 100</th><th>Calculated</th><th /></tr></thead>
                <tbody>
                  {data.map((r) => (
                    <tr key={r.id}>
                      <td className="font-medium text-slate-900">{r.cycleName}</td>
                      <td><Badge status={r.status} /></td>
                      <td className="text-right text-base font-semibold tabular-nums">{score(r.overallScore)}</td>
                      <td>{dateTime(r.calculatedAt)}</td>
                      <td className="text-right"><Button size="sm" variant="secondary" onClick={() => setOpenId(r.id)}>View breakdown</Button></td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            </Card>
          </div>
        )}
      </Loadable>
      <ResultDetailModal resultId={openId} onClose={() => setOpenId(null)} />
    </>
  );
}
