"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { api } from "@/lib/api";
import { dateTime, label, percent, score } from "@/lib/format";
import { useUser } from "@/lib/session";
import type { ResultDetail, TaskScore } from "@/lib/types";
import {
  Alert, Badge, Button, ErrorAlert, Field, Loadable, Modal, Select, Table, Textarea,
} from "./ui";

const DECISIONS = ["RECOGNITION", "DEVELOPMENT", "PROMOTION_CONSIDERATION", "IMPROVEMENT_PLAN", "OTHER"];

/** Task × weightage × achievement × score matrix for one result (FR-8.5). */
export function ScoreMatrix({ taskScores, overall }: { taskScores: TaskScore[]; overall: number | null }) {
  const carried = taskScores.some((t) => t.baseline > 0);
  return (
    <Table>
      <thead>
        <tr>
          <th>Task</th><th>KRA</th><th>KPI</th><th className="text-right">Marks</th>
          <th className="text-right">Weightage</th>
          {carried && <th className="text-right">Verified (cumulative)</th>}
          <th className="text-right">Achievement</th><th className="text-right">Weighted score</th>
        </tr>
      </thead>
      <tbody>
        {taskScores.map((t) => (
          <tr key={t.taskId}>
            <td className="font-medium text-slate-900">
              {t.title}
              {t.zeroRuleReason && <p className="text-xs font-normal text-amber-800">HR zero-achievement rule: {t.zeroRuleReason}</p>}
              {t.baseline > 0 && <p className="text-xs font-normal text-slate-500">Carried forward at {t.baseline}% — only progress beyond it is scored.</p>}
            </td>
            <td>{t.kraName ?? "—"}</td>
            <td>{t.kpiName ?? "—"}{t.kpiVersion ? ` (v${t.kpiVersion})` : ""}</td>
            <td className="text-right tabular-nums">{t.marks}</td>
            <td className="text-right tabular-nums">{percent(t.weightage)}</td>
            {carried && <td className="text-right tabular-nums">{percent(t.achievement)}</td>}
            <td className="text-right tabular-nums">{percent(t.scoredAchievement)}</td>
            <td className="text-right tabular-nums">{t.weightedScore.toFixed(1)}</td>
          </tr>
        ))}
      </tbody>
      <tfoot>
        <tr className="bg-brand-50 font-semibold text-slate-900">
          <td colSpan={4}>Overall KPI score</td>
          <td className="text-right tabular-nums">{percent(taskScores.reduce((s, t) => s + t.weightage, 0))}</td>
          {carried && <td />}
          <td />
          <td className="text-right tabular-nums">{score(overall)} / 100</td>
        </tr>
      </tfoot>
    </Table>
  );
}

export function ResultDetailModal({ resultId, onClose }: { resultId: string | null; onClose: () => void }) {
  const user = useUser();
  const client = useQueryClient();
  const [decisionType, setDecisionType] = useState(DECISIONS[0]);
  const [note, setNote] = useState("");
  const { data, isLoading, error } = useQuery({
    queryKey: ["result", resultId],
    queryFn: () => api.get<ResultDetail>(`/results/${resultId}`),
    enabled: !!resultId,
  });
  const addDecision = useMutation({
    mutationFn: () => api.post(`/results/${resultId}/decisions`, { decisionType, note }),
    onSuccess: () => {
      setNote("");
      void client.invalidateQueries({ queryKey: ["result", resultId] });
      void client.invalidateQueries({ queryKey: ["decisions"] });
    },
  });
  const showDecisions = user.role === "MANAGEMENT" || user.role === "HR_ADMIN";

  return (
    <Modal open={!!resultId} onClose={onClose} title={data ? `${data.employee.fullName} — ${data.cycle.name}` : "KPI result"} size="xl">
      <Loadable isLoading={isLoading} error={error}>
        {data && (
          <div className="space-y-5">
            <div className="flex flex-wrap items-center gap-3">
              <Badge status={data.result.status} />
              {data.result.status === "FINALISED" && (
                <span className="text-2xl font-semibold tabular-nums text-slate-900">
                  {score(data.result.overallScore)} <span className="text-sm font-normal text-slate-500">/ 100</span>
                </span>
              )}
              <span className="text-xs text-slate-500">
                Calculated {dateTime(data.result.calculatedAt)} · formula {data.method.formulaVersion} · HR policy v{data.method.policyVersion}
                {data.result.runNumber > 1 && ` · run ${data.result.runNumber} (recalculated after HR reopened)`}
              </span>
            </div>
            {data.result.status === "FINALISED" ? (
              <>
                <ScoreMatrix taskScores={data.result.taskScores} overall={data.result.overallScore} />
                <p className="text-xs text-slate-500">{data.method.description}</p>
              </>
            ) : (
              <Alert tone="neutral" title={`${label(data.result.status)} — no score was calculated for this cycle.`}>
                {data.result.reason}
              </Alert>
            )}

            {data.history.length > 1 && (
              <section>
                <h3 className="mb-2 text-sm font-semibold text-slate-900">Calculation history</h3>
                <Table>
                  <thead><tr><th>Run</th><th>Status</th><th className="text-right">Score</th><th>Calculated</th><th>Current</th></tr></thead>
                  <tbody>
                    {data.history.map((h) => (
                      <tr key={h.id}>
                        <td>#{h.runNumber}</td><td><Badge status={h.status} /></td>
                        <td className="text-right tabular-nums">{score(h.overallScore)}</td>
                        <td>{dateTime(h.calculatedAt)}</td><td>{h.isCurrent ? "Yes" : "Superseded"}</td>
                      </tr>
                    ))}
                  </tbody>
                </Table>
              </section>
            )}

            {showDecisions && (
              <section>
                <h3 className="mb-2 text-sm font-semibold text-slate-900">Management decisions</h3>
                {data.decisions.length ? (
                  <ul className="space-y-2">
                    {data.decisions.map((d) => (
                      <li key={d.id} className="rounded-md border border-slate-200 px-3 py-2 text-sm">
                        <span className="font-medium">{label(d.decisionType)}</span>
                        <span className="text-slate-500"> · {d.decidedByName} · {dateTime(d.decidedAt)}</span>
                        <p className="mt-1 whitespace-pre-wrap text-slate-700">{d.note}</p>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-sm text-slate-500">No decision has been recorded.</p>
                )}
                {user.role === "MANAGEMENT" && data.result.isCurrent && (
                  <div className="mt-3 space-y-3 rounded-md border border-slate-200 bg-slate-50 p-3">
                    <ErrorAlert error={addDecision.error} />
                    <div className="grid gap-3 sm:grid-cols-[14rem_1fr]">
                      <Field label="Decision">
                        <Select value={decisionType} onChange={(e) => setDecisionType(e.target.value)}>
                          {DECISIONS.map((d) => <option key={d} value={d}>{label(d)}</option>)}
                        </Select>
                      </Field>
                      <Field label="Note" required hint="Decisions are recorded separately and never change the score.">
                        <Textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={2000} />
                      </Field>
                    </div>
                    <Button disabled={note.trim().length < 5} loading={addDecision.isPending} onClick={() => addDecision.mutate()}>
                      Record decision
                    </Button>
                  </div>
                )}
              </section>
            )}
          </div>
        )}
      </Loadable>
    </Modal>
  );
}
