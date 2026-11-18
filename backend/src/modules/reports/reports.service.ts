import {
  BadRequestException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { AccessService } from '../../common/access.service.js';
import type { AuthUser } from '../../common/auth.js';
import { CACHE, CacheService } from '../../common/cache.service.js';
import { today } from '../../common/dates.js';
import {
  CycleStatus,
  DepartmentAggregation,
  EvaluationStatus,
  Role,
  TaskStatus,
  UpdateStatus,
} from '../../common/enums.js';
import { env } from '../../config/env.js';
import {
  AuditRecord,
  EmployeeCycle,
  ProgressUpdate,
  Task,
} from '../../entities/index.js';
import { simpleAverage } from '../calculation/engine.js';
import { type ResultRow, ResultsService } from '../calculation/results.service.js';
import { CyclesService } from '../cycles/cycles.service.js';

export interface ReportColumn {
  key: string;
  header: string;
  /** Relative width used by the PDF and Excel renderers. */
  width?: number;
  align?: 'left' | 'right' | 'center';
  format?: 'score' | 'percent' | 'number' | 'date';
}

/** One report, in a shape the UI, PDF and Excel renderers all consume. */
export interface ReportTable {
  name: string;
  title: string;
  /** Cycle, scope and method disclosures (FR-9.8, §5.7). */
  context: string[];
  generatedAt: string;
  generatedBy: string;
  columns: ReportColumn[];
  rows: Record<string, string | number | null>[];
  /** Optional chart series for the UI. */
  chart?: {
    type: 'bar' | 'line';
    labelKey: string;
    series: { key: string; label: string }[];
  };
}

export interface ReportQuery {
  cycleId?: string;
  departmentId?: string;
  employeeId?: string;
  scope?: 'organisation' | 'department' | 'employee';
}

const AGGREGATION_LABEL: Record<DepartmentAggregation, string> = {
  [DepartmentAggregation.SIMPLE_AVERAGE]:
    'Department score = simple average of finalised employee scores; Incomplete and Not Evaluated records are excluded.',
};

const REPORT_ROLES: Record<string, Role[]> = {
  'performance-matrix': [Role.HR_ADMIN, Role.MANAGEMENT, Role.MANAGER, Role.EMPLOYEE],
  'employee-scores': [Role.HR_ADMIN, Role.MANAGEMENT, Role.MANAGER, Role.EMPLOYEE],
  'department-comparison': [Role.HR_ADMIN, Role.MANAGEMENT, Role.MANAGER],
  trends: [Role.HR_ADMIN, Role.MANAGEMENT, Role.MANAGER, Role.EMPLOYEE],
  'weekly-submissions': [Role.HR_ADMIN, Role.MANAGER],
  'overdue-tasks': [Role.HR_ADMIN, Role.MANAGER],
  audit: [Role.HR_ADMIN],
  'cycle-completion': [Role.HR_ADMIN],
};

export const REPORT_NAMES = Object.keys(REPORT_ROLES);

/**
 * Reporting (SRS §3.9, §7.2). Every report is built for the calling user's
 * scope, so the on-screen view and its PDF/Excel export always enforce the
 * same permissions (FR-9.5). Results are cached briefly per user and query
 * and dropped whenever workflow data changes.
 */
@Injectable()
export class ReportsService {
  constructor(
    @InjectRepository(Task) private readonly tasks: Repository<Task>,
    @InjectRepository(ProgressUpdate)
    private readonly updates: Repository<ProgressUpdate>,
    @InjectRepository(EmployeeCycle)
    private readonly employeeCycles: Repository<EmployeeCycle>,
    @InjectRepository(AuditRecord)
    private readonly auditRecords: Repository<AuditRecord>,
    private readonly results: ResultsService,
    private readonly cycles: CyclesService,
    private readonly access: AccessService,
    private readonly cache: CacheService,
  ) {}

  available(user: AuthUser): string[] {
    return REPORT_NAMES.filter((n) => REPORT_ROLES[n].includes(user.role));
  }

  build(user: AuthUser, name: string, q: ReportQuery): Promise<ReportTable> {
    const roles = REPORT_ROLES[name];
    if (!roles) throw new BadRequestException(`Unknown report "${name}"`);
    if (!roles.includes(user.role)) {
      throw new ForbiddenException('Your role cannot access this report.');
    }
    const key = `${CACHE.reports.ns}:${name}:${user.id}:${JSON.stringify(q)}`;
    return this.cache.wrap(key, CACHE.reports.ttl, async () => {
      switch (name) {
        case 'performance-matrix': return this.performanceMatrix(user, q);
        case 'employee-scores': return this.employeeScores(user, q);
        case 'department-comparison': return this.departmentComparison(user, q);
        case 'trends': return this.trends(user, q);
        case 'weekly-submissions': return this.weeklySubmissions(user, q);
        case 'overdue-tasks': return this.overdueTasks(user, q);
        case 'audit': return this.auditReport(user, q);
        default: return this.cycleCompletion(user, q);
      }
    });
  }

  private async frame(
    user: AuthUser,
    name: string,
    title: string,
    q: ReportQuery,
    extraContext: string[] = [],
  ): Promise<Pick<ReportTable, 'name' | 'title' | 'context' | 'generatedAt' | 'generatedBy'>> {
    const context: string[] = [];
    if (q.cycleId) {
      const c = await this.cycles.get(q.cycleId);
      context.push(`Cycle: ${c.name} (${c.startDate} to ${c.endDate}) — ${c.status}`);
    }
    if (q.departmentId) {
      context.push(`Department: ${(await this.access.departmentNames()).get(q.departmentId) ?? q.departmentId}`);
    }
    return {
      name,
      title,
      context: [...context, ...extraContext],
      generatedAt: new Date().toLocaleString('en-GB', { timeZone: env.timezone, hour12: false }) + ` (${env.timezone})`,
      generatedBy: `${user.displayName} (${user.role})`,
    };
  }

  private requireCycle(q: ReportQuery): string {
    if (!q.cycleId) throw new BadRequestException('Select an evaluation cycle for this report.');
    return q.cycleId;
  }

  private statusLabel(r: ResultRow): string {
    return r.status === EvaluationStatus.FINALISED ? 'Finalised' : r.status === EvaluationStatus.INCOMPLETE ? 'Incomplete' : 'Not Evaluated';
  }

  // ---- Result-based reports ----------------------------------------------

  /** Employee × task matrix with weightage, achievement and scores (FR-8.5). */
  private async performanceMatrix(user: AuthUser, q: ReportQuery): Promise<ReportTable> {
    const cycleId = this.requireCycle(q);
    const rows = await this.results.list(user, { cycleId, departmentId: q.departmentId, employeeId: q.employeeId });
    const out: ReportTable['rows'] = [];
    for (const r of rows) {
      if (!r.taskScores.length) {
        out.push({
          employee: r.employeeName, department: r.departmentName, kra: '—', kpi: '—',
          task: r.reason ?? '—', marks: null, weightage: null, achievement: null,
          weightedScore: null, overallScore: null, status: this.statusLabel(r),
        });
        continue;
      }
      r.taskScores.forEach((t, i) =>
        out.push({
          employee: r.employeeName,
          department: r.departmentName,
          kra: t.kraName ?? '—',
          kpi: t.kpiName ?? '—',
          task: t.title + (t.zeroRuleReason ? ' (HR zero rule applied)' : ''),
          marks: t.marks,
          weightage: t.weightage,
          achievement: t.scoredAchievement,
          weightedScore: t.weightedScore,
          overallScore: i === 0 ? r.overallScore : null,
          status: i === 0 ? this.statusLabel(r) : '',
        }),
      );
    }
    return {
      ...(await this.frame(user, 'performance-matrix', 'Employee Performance Matrix', q, [
        'Formula WA-1.0: task score = weightage × verified achievement ÷ 100; overall = sum of task scores (1 decimal). Marks are informational.',
      ])),
      columns: [
        { key: 'employee', header: 'Employee', width: 16 },
        { key: 'department', header: 'Department', width: 10 },
        { key: 'kra', header: 'KRA', width: 14 },
        { key: 'kpi', header: 'KPI', width: 14 },
        { key: 'task', header: 'Task', width: 18 },
        { key: 'marks', header: 'Marks', width: 6, align: 'right', format: 'number' },
        { key: 'weightage', header: 'Weightage %', width: 8, align: 'right', format: 'percent' },
        { key: 'achievement', header: 'Achievement %', width: 9, align: 'right', format: 'percent' },
        { key: 'weightedScore', header: 'Weighted score', width: 8, align: 'right', format: 'score' },
        { key: 'overallScore', header: 'Overall / 100', width: 8, align: 'right', format: 'score' },
        { key: 'status', header: 'Status', width: 9 },
      ],
      rows: out,
    };
  }

  private async employeeScores(user: AuthUser, q: ReportQuery): Promise<ReportTable> {
    const cycleId = this.requireCycle(q);
    const rows = await this.results.list(user, { cycleId, departmentId: q.departmentId });
    rows.sort((a, b) => (b.overallScore ?? -1) - (a.overallScore ?? -1));
    return {
      ...(await this.frame(user, 'employee-scores', 'Employee KPI Scores', q)),
      columns: [
        { key: 'employeeCode', header: 'Code', width: 8 },
        { key: 'employee', header: 'Employee', width: 20 },
        { key: 'designation', header: 'Designation', width: 16 },
        { key: 'department', header: 'Department', width: 12 },
        { key: 'overallScore', header: 'Overall score / 100', width: 12, align: 'right', format: 'score' },
        { key: 'status', header: 'Status', width: 12 },
        { key: 'note', header: 'Note', width: 20 },
      ],
      rows: rows.map((r) => ({
        resultId: r.id,
        employeeCode: r.employeeCode,
        employee: r.employeeName,
        designation: r.designation,
        department: r.departmentName,
        overallScore: r.overallScore,
        status: this.statusLabel(r),
        note: r.status === EvaluationStatus.FINALISED ? '' : (r.reason ?? ''),
      })),
      chart: { type: 'bar', labelKey: 'employee', series: [{ key: 'overallScore', label: 'Overall score' }] },
    };
  }

  private aggregate(rows: ResultRow[]) {
    const scores = rows
      .filter((r) => r.status === EvaluationStatus.FINALISED && r.overallScore !== null)
      .map((r) => r.overallScore as number);
    return {
      evaluated: scores.length,
      excluded: rows.length - scores.length,
      average: simpleAverage(scores),
      highest: scores.length ? Math.max(...scores) : null,
      lowest: scores.length ? Math.min(...scores) : null,
    };
  }

  private async departmentComparison(user: AuthUser, q: ReportQuery): Promise<ReportTable> {
    const cycleId = this.requireCycle(q);
    const cycle = await this.cycles.get(cycleId);
    const policy = await this.cycles.policyFor(cycle);
    let rows = await this.results.list(user, { cycleId });
    // A Manager compares only within their own department.
    if (user.role === Role.MANAGER) rows = rows.filter((r) => r.departmentId === user.departmentId);
    const byDept = new Map<string, ResultRow[]>();
    for (const r of rows) byDept.set(r.departmentName, [...(byDept.get(r.departmentName) ?? []), r]);
    return {
      ...(await this.frame(user, 'department-comparison', 'Department Comparison', q, [
        AGGREGATION_LABEL[policy.departmentAggregation],
      ])),
      columns: [
        { key: 'department', header: 'Department', width: 20 },
        { key: 'evaluated', header: 'Employees scored', width: 10, align: 'right', format: 'number' },
        { key: 'excluded', header: 'Excluded (not scored)', width: 12, align: 'right', format: 'number' },
        { key: 'average', header: 'Department score / 100', width: 12, align: 'right', format: 'score' },
        { key: 'highest', header: 'Highest', width: 8, align: 'right', format: 'score' },
        { key: 'lowest', header: 'Lowest', width: 8, align: 'right', format: 'score' },
      ],
      rows: [...byDept.entries()]
        .map(([department, list]) => ({ department, ...this.aggregate(list) }))
        .sort((a, b) => a.department.localeCompare(b.department)),
      chart: { type: 'bar', labelKey: 'department', series: [{ key: 'average', label: 'Department score' }] },
    };
  }

  /**
   * Score trend across finalised cycles for the organisation, a department or
   * an employee. 3-month and 6-month cycles are reported as separate rows and
   * never blended into one figure (FR-3.6).
   */
  private async trends(user: AuthUser, q: ReportQuery): Promise<ReportTable> {
    const scope = q.scope ?? (user.role === Role.EMPLOYEE ? 'employee' : 'organisation');
    let rows: ResultRow[];
    let subject: string;
    if (scope === 'employee') {
      const employeeId = q.employeeId ?? user.employeeId;
      if (!employeeId) throw new BadRequestException('Select an employee.');
      rows = await this.results.list(user, { employeeId });
      subject = `Employee: ${rows[0]?.employeeName ?? (await this.access.getEmployee(employeeId)).fullName}`;
    } else if (scope === 'department') {
      const departmentId = q.departmentId ?? user.departmentId;
      if (!departmentId) throw new BadRequestException('Select a department.');
      if (user.role === Role.MANAGER && departmentId !== user.departmentId) {
        throw new ForbiddenException('You can view trends for your own department only.');
      }
      if (user.role === Role.EMPLOYEE) {
        throw new ForbiddenException('You can view your own trend only.');
      }
      rows = await this.results.list(user, { departmentId });
      subject = `Department: ${(await this.access.departmentNames()).get(departmentId) ?? ''}`;
    } else {
      if (![Role.HR_ADMIN, Role.MANAGEMENT].includes(user.role)) {
        throw new ForbiddenException('Organisation-wide trends are limited to HR and Management.');
      }
      rows = await this.results.list(user);
      subject = 'Organisation (all pilot departments)';
    }
    const cycles = (await this.cycles.list()).filter((c) =>
      [CycleStatus.FINALISED, CycleStatus.CLOSED].includes(c.status),
    );
    const series = cycles
      .sort((a, b) => a.startDate.localeCompare(b.startDate))
      .map((c) => {
        const agg = this.aggregate(rows.filter((r) => r.cycleId === c.id));
        return {
          cycle: c.name,
          type: c.type === 'THREE_MONTH' ? '3-month' : '6-month',
          period: `${c.startDate} to ${c.endDate}`,
          score: agg.average,
          evaluated: agg.evaluated,
          excluded: agg.excluded,
        };
      })
      .filter((s) => s.evaluated + s.excluded > 0);
    return {
      ...(await this.frame(user, 'trends', 'Performance Trend Across Cycles', {}, [
        subject,
        scope === 'employee'
          ? 'Score = the employee\'s finalised overall KPI score per cycle.'
          : 'Score = simple average of finalised employee scores per cycle.',
        '3-month and 6-month cycles are separate results and are not combined.',
      ])),
      columns: [
        { key: 'cycle', header: 'Cycle', width: 22 },
        { key: 'type', header: 'Type', width: 8 },
        { key: 'period', header: 'Period', width: 20 },
        { key: 'score', header: 'Score / 100', width: 10, align: 'right', format: 'score' },
        { key: 'evaluated', header: 'Scored', width: 8, align: 'right', format: 'number' },
        { key: 'excluded', header: 'Not scored', width: 8, align: 'right', format: 'number' },
      ],
      rows: series,
      chart: { type: 'line', labelKey: 'cycle', series: [{ key: 'score', label: 'Score' }] },
    };
  }

  // ---- Operational reports ----------------------------------------------

  /** Employee ids the caller may see operational data for. */
  private async operationalScope(user: AuthUser, departmentId?: string) {
    const all = await this.access.allEmployees();
    let list = user.role === Role.HR_ADMIN ? all : await this.access.verifiableEmployees(user);
    if (departmentId) list = list.filter((e) => e.departmentId === departmentId);
    return list;
  }

  /** Submitted, late and missed weekly updates per employee (§7.2). */
  private async weeklySubmissions(user: AuthUser, q: ReportQuery): Promise<ReportTable> {
    const cycleId = this.requireCycle(q);
    const employees = await this.operationalScope(user, q.departmentId);
    const ids = employees.map((e) => e.id);
    const stats = ids.length
      ? await this.updates
          .createQueryBuilder('u')
          .select('u.employeeId', 'employeeId')
          .addSelect(`COUNT(*) FILTER (WHERE u.status NOT IN ('DRAFT','MISSED'))::int`, 'submitted')
          .addSelect(`COUNT(*) FILTER (WHERE u.status NOT IN ('DRAFT','MISSED') AND u.isLate)::int`, 'late')
          .addSelect(`COUNT(*) FILTER (WHERE u.status = 'MISSED')::int`, 'missed')
          .addSelect(`COUNT(*) FILTER (WHERE u.status IN ('SUBMITTED','PENDING_REVIEW'))::int`, 'awaiting')
          .addSelect(`COUNT(*) FILTER (WHERE u.status = 'SENT_BACK')::int`, 'sentBack')
          .where('u.cycleId = :cycleId', { cycleId })
          .andWhere('u.isCurrent = true')
          .andWhere('u.employeeId IN (:...ids)', { ids })
          .groupBy('u.employeeId')
          .getRawMany<{ employeeId: string; submitted: number; late: number; missed: number; awaiting: number; sentBack: number }>()
      : [];
    const byEmployee = new Map(stats.map((s) => [s.employeeId, s]));
    const rows = employees
      .filter((e) => byEmployee.has(e.id))
      .map((e) => {
        const s = byEmployee.get(e.id)!;
        return {
          employee: e.fullName,
          department: e.department?.name ?? '',
          submitted: s.submitted,
          onTime: s.submitted - s.late,
          late: s.late,
          missed: s.missed,
          awaiting: s.awaiting,
          sentBack: s.sentBack,
        };
      });
    return {
      ...(await this.frame(user, 'weekly-submissions', 'Weekly Submission Report', q, [
        'Counts are task-weeks: one update per task per reporting week. Missed weeks are flagged for review and are not scored as zero.',
      ])),
      columns: [
        { key: 'employee', header: 'Employee', width: 20 },
        { key: 'department', header: 'Department', width: 12 },
        { key: 'submitted', header: 'Submitted', width: 9, align: 'right', format: 'number' },
        { key: 'onTime', header: 'On time', width: 8, align: 'right', format: 'number' },
        { key: 'late', header: 'Late', width: 7, align: 'right', format: 'number' },
        { key: 'missed', header: 'Missed', width: 7, align: 'right', format: 'number' },
        { key: 'awaiting', header: 'Awaiting verification', width: 11, align: 'right', format: 'number' },
        { key: 'sentBack', header: 'Sent back', width: 8, align: 'right', format: 'number' },
      ],
      rows,
      chart: {
        type: 'bar',
        labelKey: 'employee',
        series: [
          { key: 'onTime', label: 'On time' },
          { key: 'late', label: 'Late' },
          { key: 'missed', label: 'Missed' },
        ],
      },
    };
  }

  private async overdueTasks(user: AuthUser, q: ReportQuery): Promise<ReportTable> {
    const cycleId = this.requireCycle(q);
    const employees = await this.operationalScope(user, q.departmentId);
    const byId = new Map(employees.map((e) => [e.id, e]));
    const tasks = byId.size
      ? await this.tasks.find({
          where: { cycleId, status: TaskStatus.OVERDUE, employeeId: In([...byId.keys()]) },
          order: { dueDate: 'ASC' },
        })
      : [];
    const now = today();
    return {
      ...(await this.frame(user, 'overdue-tasks', 'Overdue Tasks', q)),
      columns: [
        { key: 'employee', header: 'Employee', width: 18 },
        { key: 'department', header: 'Department', width: 12 },
        { key: 'task', header: 'Task', width: 26 },
        { key: 'dueDate', header: 'Due date', width: 10, format: 'date' },
        { key: 'daysOverdue', header: 'Days overdue', width: 9, align: 'right', format: 'number' },
        { key: 'verified', header: 'Verified %', width: 9, align: 'right', format: 'percent' },
        { key: 'weightage', header: 'Weightage %', width: 9, align: 'right', format: 'percent' },
      ],
      rows: tasks.map((t) => ({
        employee: byId.get(t.employeeId)?.fullName ?? '',
        department: byId.get(t.employeeId)?.department?.name ?? '',
        task: t.title,
        dueDate: t.dueDate,
        daysOverdue: Math.round((Date.parse(now) - Date.parse(t.dueDate)) / 86_400_000),
        verified: t.latestVerifiedPercent ?? 0,
        weightage: t.weightage,
      })),
    };
  }

  /** Flagged, returned, compliant and finalised items with reasons (§7.2). */
  private async auditReport(user: AuthUser, q: ReportQuery): Promise<ReportTable> {
    const cycleId = this.requireCycle(q);
    const sets = await this.employeeCycles.find({
      where: { cycleId, ...(q.departmentId ? { departmentId: q.departmentId } : {}) },
    });
    const employees = new Map((await this.access.allEmployees()).map((e) => [e.id, e]));
    const records = sets.length
      ? await this.auditRecords.find({
          where: { employeeCycleId: In(sets.map((s) => s.id)) },
          order: { createdAt: 'ASC' },
        })
      : [];
    return {
      ...(await this.frame(user, 'audit', 'HR Audit Report', q)),
      columns: [
        { key: 'employee', header: 'Employee', width: 16 },
        { key: 'department', header: 'Department', width: 10 },
        { key: 'auditStatus', header: 'Audit status', width: 10 },
        { key: 'evaluationStatus', header: 'Evaluation', width: 12 },
        { key: 'errors', header: 'Blocking issues', width: 8, align: 'right', format: 'number' },
        { key: 'warnings', header: 'Warnings', width: 8, align: 'right', format: 'number' },
        { key: 'returned', header: 'Times returned', width: 8, align: 'right', format: 'number' },
        { key: 'reopened', header: 'Times reopened', width: 8, align: 'right', format: 'number' },
        { key: 'issues', header: 'Open issues / reason', width: 30 },
      ],
      rows: sets.map((s) => {
        const mine = records.filter((r) => r.employeeCycleId === s.id);
        const e = employees.get(s.employeeId);
        return {
          employee: e?.fullName ?? '',
          department: e?.department?.name ?? '',
          auditStatus: s.auditStatus,
          evaluationStatus: s.evaluationStatus,
          errors: s.complianceIssues.filter((i) => i.severity === 'ERROR').length,
          warnings: s.complianceIssues.filter((i) => i.severity === 'WARNING').length,
          returned: mine.filter((r) => r.action === 'RETURNED').length,
          reopened: mine.filter((r) => r.action === 'REOPENED').length,
          issues:
            s.complianceIssues.filter((i) => i.severity === 'ERROR').map((i) => i.message).join(' | ') ||
            s.hrComment ||
            '',
        };
      }),
    };
  }

  private async cycleCompletion(user: AuthUser, q: ReportQuery): Promise<ReportTable> {
    const cycleId = this.requireCycle(q);
    const sets = await this.employeeCycles.find({ where: { cycleId } });
    const employees = (await this.access.allEmployees()).filter((e) => e.isActive);
    const departments = await this.access.departmentNames();
    const tasks = await this.tasks.find({ where: { cycleId }, select: ['id', 'departmentId', 'status'] });
    const missed = await this.updates
      .createQueryBuilder('u')
      .innerJoin('u.task', 't')
      .select('t.departmentId', 'departmentId')
      .addSelect('COUNT(*)::int', 'count')
      .where('u.cycleId = :cycleId', { cycleId })
      .andWhere('u.isCurrent = true')
      .andWhere('u.status = :s', { s: UpdateStatus.MISSED })
      .groupBy('t.departmentId')
      .getRawMany<{ departmentId: string; count: number }>();
    const deptIds = [...new Set(sets.map((s) => s.departmentId))];
    const rows = deptIds.map((departmentId) => {
      const dSets = sets.filter((s) => s.departmentId === departmentId);
      const dTasks = tasks.filter((t) => t.departmentId === departmentId && t.status !== TaskStatus.DRAFT && t.status !== TaskStatus.CANCELLED);
      return {
        department: departments.get(departmentId) ?? '',
        employees: employees.filter((e) => e.departmentId === departmentId).length,
        activeSets: dSets.filter((s) => s.taskSetStatus === 'ACTIVE').length,
        draftSets: dSets.filter((s) => s.taskSetStatus === 'DRAFT').length,
        tasks: dTasks.length,
        completed: dTasks.filter((t) => t.status === TaskStatus.COMPLETED).length,
        overdue: dTasks.filter((t) => t.status === TaskStatus.OVERDUE).length,
        missed: missed.find((m) => m.departmentId === departmentId)?.count ?? 0,
        finalised: dSets.filter((s) => s.evaluationStatus === EvaluationStatus.FINALISED).length,
        notScored: dSets.filter((s) => [EvaluationStatus.INCOMPLETE, EvaluationStatus.NOT_EVALUATED].includes(s.evaluationStatus)).length,
        pending: dSets.filter((s) => s.taskSetStatus === 'ACTIVE' && s.evaluationStatus === EvaluationStatus.PENDING_EVALUATION).length,
      };
    });
    return {
      ...(await this.frame(user, 'cycle-completion', 'Cycle Completion Report', q)),
      columns: [
        { key: 'department', header: 'Department', width: 16 },
        { key: 'employees', header: 'Employees', width: 8, align: 'right', format: 'number' },
        { key: 'activeSets', header: 'Task sets active', width: 9, align: 'right', format: 'number' },
        { key: 'draftSets', header: 'Still draft', width: 8, align: 'right', format: 'number' },
        { key: 'tasks', header: 'Tasks', width: 7, align: 'right', format: 'number' },
        { key: 'completed', header: 'Completed', width: 8, align: 'right', format: 'number' },
        { key: 'overdue', header: 'Overdue', width: 8, align: 'right', format: 'number' },
        { key: 'missed', header: 'Missed updates', width: 9, align: 'right', format: 'number' },
        { key: 'finalised', header: 'Finalised', width: 8, align: 'right', format: 'number' },
        { key: 'notScored', header: 'Incomplete / Not evaluated', width: 11, align: 'right', format: 'number' },
        { key: 'pending', header: 'Pending evaluation', width: 9, align: 'right', format: 'number' },
      ],
      rows,
    };
  }
}
