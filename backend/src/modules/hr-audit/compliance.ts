import { Decimal } from 'decimal.js';
import {
  AWAITING_REVIEW_STATUSES,
  MeasurementType,
  SCORED_TASK_STATUSES,
  TaskOrigin,
  TaskSetStatus,
  UpdateStatus,
  VERIFIED_UPDATE_STATUSES,
} from '../../common/enums.js';
import type {
  ComplianceIssue,
  EmployeeCycle,
  EvaluationCycle,
  Kpi,
  ProgressUpdate,
  ScoringPolicy,
  Task,
  Verification,
} from '../../entities/index.js';

export interface ComplianceContext {
  employeeCycle: EmployeeCycle;
  cycle: EvaluationCycle;
  policy: ScoringPolicy;
  tasks: Task[];
  /** Current (latest-version) updates for the tasks. */
  updates: ProgressUpdate[];
  verifications: Verification[];
  /** Progress-update ids that have at least one evidence item. */
  updatesWithEvidence: Set<string>;
  kpis: Map<string, Kpi>;
  /** User id of the employee being evaluated, if they have an account. */
  employeeUserId: string | null;
}

/** Latest verified update on or before the cycle cut-off (BR-10). */
export function cutoffUpdate(
  taskId: string,
  updates: ProgressUpdate[],
  cutoff: string,
): ProgressUpdate | undefined {
  return updates
    .filter(
      (u) =>
        u.taskId === taskId &&
        u.isCurrent &&
        VERIFIED_UPDATE_STATUSES.includes(u.status) &&
        u.weekStart <= cutoff,
    )
    .sort((a, b) => b.weekStart.localeCompare(a.weekStart))[0];
}

/**
 * Automated HR compliance checks (FR-7.2, FR-7.3). ERROR issues block
 * finalisation; WARNING issues are shown to HR for judgement.
 */
export function checkCompliance(ctx: ComplianceContext): ComplianceIssue[] {
  const issues: ComplianceIssue[] = [];
  const { policy, cycle } = ctx;
  const error = (code: string, message: string, taskId?: string) =>
    issues.push({ code, severity: 'ERROR', message, taskId });
  const warn = (code: string, message: string, taskId?: string) =>
    issues.push({ code, severity: 'WARNING', message, taskId });

  if (ctx.employeeCycle.taskSetStatus !== TaskSetStatus.ACTIVE) {
    error('TASK_SET_NOT_ACTIVE', 'The task set was never activated by the manager.');
    return issues;
  }

  const tasks = ctx.tasks.filter((t) => SCORED_TASK_STATUSES.includes(t.status));
  if (!tasks.length) {
    error('NO_TASKS', 'No scoreable tasks are assigned for this cycle.');
    return issues;
  }

  const assignedTotal = tasks
    .filter((t) => t.origin === TaskOrigin.ASSIGNED)
    .reduce((s, t) => s.plus(t.weightage), new Decimal(0));
  const otherTotal = tasks
    .filter((t) => t.origin === TaskOrigin.OTHER)
    .reduce((s, t) => s.plus(t.weightage), new Decimal(0));
  const expectedAssigned = new Decimal(100).minus(policy.otherTasksShare);
  if (!assignedTotal.equals(expectedAssigned)) {
    error(
      'WEIGHTAGE_TOTAL',
      `Manager-assigned weightages total ${assignedTotal.toString()}%, not ${expectedAssigned.toString()}%.`,
    );
  }
  // The reserved share is unfilled only if the employee added no OTHER tasks.
  // Flag it as a warning so HR can decide whether to finalise anyway.
  if (policy.otherTasksShare > 0 && otherTotal.lessThan(policy.otherTasksShare)) {
    warn(
      'OTHER_SHARE_UNFILLED',
      `The employee has filled ${otherTotal.toString()}% of the ${policy.otherTasksShare}% share HR reserved for self-added tasks.`,
    );
  }

  for (const task of tasks) {
    const name = `"${task.title}"`;
    // Manager-authored tasks are bound by the min/max range; self-added
    // "other" tasks are auto-split and intentionally skip that check.
    if (
      task.origin === TaskOrigin.ASSIGNED &&
      (task.weightage < policy.minTaskWeightage || task.weightage > policy.maxTaskWeightage)
    ) {
      error(
        'WEIGHTAGE_RANGE',
        `${name} has weightage ${task.weightage}%, outside the approved range ${policy.minTaskWeightage}–${policy.maxTaskWeightage}%.`,
        task.id,
      );
    }
    // "Other" tasks are marks-less by design (OI-1 says marks are informational
    // anyway, and the weightage is HR-set via the reserved share).
    if (
      task.origin === TaskOrigin.ASSIGNED &&
      (task.marks <= 0 || (policy.maxMarksPerTask !== null && task.marks > policy.maxMarksPerTask))
    ) {
      error('MARKS_POLICY', `${name} has marks (${task.marks}) outside the approved marks policy.`, task.id);
    }
    if (!task.kpiId) {
      if (policy.requireKpiLink && !task.exceptionCategory) {
        error('KPI_LINK_MISSING', `${name} is not linked to an HR-approved KRA/KPI.`, task.id);
      } else if (task.exceptionCategory && !policy.exceptionCategories.includes(task.exceptionCategory)) {
        error('EXCEPTION_NOT_APPROVED', `${name} uses exception category "${task.exceptionCategory}", which HR has not approved.`, task.id);
      }
    } else {
      const kpi = ctx.kpis.get(task.kpiId);
      if (!kpi) {
        error('KPI_LINK_MISSING', `${name} links to a KPI that is not in the library.`, task.id);
      } else {
        if (kpi.measurementType !== MeasurementType.PERCENTAGE_HIGHER_BETTER) {
          error('FORMULA_NOT_APPROVED', `${name} uses a KPI type (${kpi.measurementType}) with no approved scoring formula.`, task.id);
        }
        if (!kpi.isActive) {
          warn('KPI_DEACTIVATED', `${name} links to a KPI that HR has since deactivated (version ${task.kpiVersion} applies).`, task.id);
        }
      }
    }
    if (task.startDate > task.dueDate || task.startDate > cycle.endDate) {
      error('TASK_DATES', `${name} has invalid dates for this cycle.`, task.id);
    }
    if (task.dueDate > cycle.endDate) {
      warn('CROSS_CYCLE', `${name} continues beyond the cycle end; its achievement at the cut-off will be snapshotted and it may be carried forward.`, task.id);
    }

    const mine = ctx.updates.filter((u) => u.taskId === task.id && u.isCurrent);
    const awaiting = mine.filter((u) => AWAITING_REVIEW_STATUSES.includes(u.status));
    if (awaiting.length) {
      error('PENDING_VERIFICATION', `${name} has ${awaiting.length} update(s) still awaiting manager verification.`, task.id);
    }
    if (mine.some((u) => u.status === UpdateStatus.SENT_BACK)) {
      warn('SENT_BACK_OPEN', `${name} has an update sent back to the employee that was not resubmitted.`, task.id);
    }
    const missed = mine.filter((u) => u.status === UpdateStatus.MISSED).length;
    if (missed) {
      warn('MISSED_WEEKS', `${name} has ${missed} missed weekly update(s).`, task.id);
    }

    const verified = cutoffUpdate(task.id, ctx.updates, cycle.endDate);
    if (!verified) {
      error(
        'NO_VERIFIED_PROGRESS',
        `${name} has no manager-verified progress at the cycle cut-off. It cannot be scored as zero unless HR explicitly applies the zero-achievement rule.`,
        task.id,
      );
    } else if (task.evidenceRequired && !ctx.updatesWithEvidence.has(verified.id)) {
      const anyEvidence = mine.some(
        (u) => VERIFIED_UPDATE_STATUSES.includes(u.status) && ctx.updatesWithEvidence.has(u.id),
      );
      if (anyEvidence) {
        warn('EVIDENCE_LATEST_MISSING', `${name} requires evidence; the latest verified update has none (earlier updates do).`, task.id);
      } else {
        error('EVIDENCE_MISSING', `${name} requires evidence but no verified update has any.`, task.id);
      }
    }

    if (
      ctx.employeeUserId &&
      ctx.verifications.some((v) => v.taskId === task.id && v.verifiedById === ctx.employeeUserId)
    ) {
      error('SELF_VERIFICATION', `${name} was verified by the employee who owns it.`, task.id);
    }
  }
  return issues;
}

export const hasErrors = (issues: ComplianceIssue[]) =>
  issues.some((i) => i.severity === 'ERROR');
