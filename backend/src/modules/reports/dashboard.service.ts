import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, MoreThan, Repository } from 'typeorm';
import { AccessService } from '../../common/access.service.js';
import type { AuthUser } from '../../common/auth.js';
import { CACHE, CacheService } from '../../common/cache.service.js';
import { addDays, today, weekStartOf } from '../../common/dates.js';
import {
  AWAITING_REVIEW_STATUSES,
  CycleStatus,
  EvaluationStatus,
  LIVE_TASK_STATUSES,
  RequestStatus,
  Role,
  TaskStatus,
  UpdateStatus,
} from '../../common/enums.js';
import {
  AuditLog,
  EmployeeCycle,
  KpiChangeRequest,
  ProgressUpdate,
  Task,
  TaskChangeRequest,
  User,
} from '../../entities/index.js';
import { simpleAverage } from '../calculation/engine.js';
import { ResultsService } from '../calculation/results.service.js';
import { CyclesService } from '../cycles/cycles.service.js';

const countBy = <T, K extends string>(rows: T[], key: (row: T) => K) =>
  rows.reduce(
    (acc, row) => {
      const k = key(row);
      acc[k] = (acc[k] ?? 0) + 1;
      return acc;
    },
    {} as Record<K, number>,
  );

/**
 * Role-specific dashboard summaries (SRS §7.1, workflow doc §8). One call
 * returns everything the landing page needs; results are cached per user and
 * cycle and dropped on any workflow write.
 */
@Injectable()
export class DashboardService {
  constructor(
    @InjectRepository(Task) private readonly tasks: Repository<Task>,
    @InjectRepository(ProgressUpdate)
    private readonly updates: Repository<ProgressUpdate>,
    @InjectRepository(EmployeeCycle)
    private readonly employeeCycles: Repository<EmployeeCycle>,
    @InjectRepository(KpiChangeRequest)
    private readonly kpiRequests: Repository<KpiChangeRequest>,
    @InjectRepository(TaskChangeRequest)
    private readonly taskRequests: Repository<TaskChangeRequest>,
    @InjectRepository(User) private readonly users: Repository<User>,
    @InjectRepository(AuditLog) private readonly auditLogs: Repository<AuditLog>,
    private readonly access: AccessService,
    private readonly cycles: CyclesService,
    private readonly results: ResultsService,
    private readonly cache: CacheService,
  ) {}

  get(user: AuthUser, cycleId?: string) {
    return this.cache.wrap(
      `${CACHE.reports.ns}:dashboard:${user.id}:${cycleId ?? 'none'}`,
      30,
      async () => {
        const cycle = cycleId ? await this.cycles.get(cycleId) : null;
        const base = { role: user.role, cycle };
        switch (user.role) {
          case Role.SUPER_ADMIN:
            return {
              ...base,
              admin: await this.admin(),
              hr: cycle ? await this.hr(cycle.id) : null,
              management: await this.management(user, cycle?.id),
            };
          case Role.HR_ADMIN:
            return {
              ...base,
              hr: cycle ? await this.hr(cycle.id) : null,
              personal: cycle ? await this.personal(user, cycle.id) : null,
            };
          case Role.MANAGER:
            return {
              ...base,
              manager: cycle ? await this.manager(user, cycle.id) : null,
              personal: cycle ? await this.personal(user, cycle.id) : null,
            };
          case Role.MANAGEMENT:
            return { ...base, management: await this.management(user, cycle?.id) };
          default:
            return { ...base, personal: cycle ? await this.personal(user, cycle.id) : null };
        }
      },
    );
  }

  /** Employee view: my tasks, deadlines, overdue items and feedback. */
  private async personal(user: AuthUser, cycleId: string) {
    if (!user.employeeId) return null;
    const tasks = (
      await this.tasks.find({
        where: { cycleId, employeeId: user.employeeId },
        order: { dueDate: 'ASC' },
      })
    ).filter((t) => t.status !== TaskStatus.DRAFT && t.status !== TaskStatus.CANCELLED);
    if (!tasks.length) return { tasks: [], byStatus: {}, upcoming: [], overdue: [], sentBack: 0, submittedThisWeek: 0, dueThisWeek: 0, verifiedProgress: 0 };

    const now = today();
    const week = weekStartOf(now);
    const current = await this.updates.find({
      where: { taskId: In(tasks.map((t) => t.id)), isCurrent: true },
    });
    const live = tasks.filter((t) => LIVE_TASK_STATUSES.includes(t.status));
    const thisWeek = current.filter(
      (u) => u.weekStart === week && ![UpdateStatus.DRAFT, UpdateStatus.MISSED].includes(u.status),
    );
    return {
      tasks: tasks.map((t) => ({
        id: t.id, title: t.title, status: t.status, dueDate: t.dueDate,
        weightage: t.weightage, latestVerifiedPercent: t.latestVerifiedPercent,
      })),
      byStatus: countBy(tasks, (t) => t.status),
      upcoming: live
        .filter((t) => t.dueDate >= now && t.dueDate <= addDays(now, 14))
        .map((t) => ({ id: t.id, title: t.title, dueDate: t.dueDate })),
      overdue: tasks
        .filter((t) => t.status === TaskStatus.OVERDUE)
        .map((t) => ({ id: t.id, title: t.title, dueDate: t.dueDate })),
      sentBack: current.filter((u) => u.status === UpdateStatus.SENT_BACK).length,
      submittedThisWeek: thisWeek.length,
      dueThisWeek: live.filter((t) => t.startDate <= addDays(week, 6)).length,
      // Indicative weighted progress from verified values — not a final score.
      verifiedProgress:
        Math.round(
          tasks.reduce((s, t) => s + (t.weightage * (t.latestVerifiedPercent ?? 0)) / 100, 0) * 10,
        ) / 10,
    };
  }

  /** Manager view: team status, verification queue and overdue work. */
  private async manager(user: AuthUser, cycleId: string) {
    const manageable = await this.access.manageableEmployees(user);
    const reviewable = await this.access.verifiableEmployees(user);
    const ids = reviewable.map((e) => e.id);
    const sets = manageable.length
      ? await this.employeeCycles.find({
          where: { cycleId, employeeId: In(manageable.map((e) => e.id)) },
        })
      : [];
    const tasks = ids.length
      ? await this.tasks.find({
          where: { cycleId, employeeId: In(ids) },
          select: ['id', 'employeeId', 'status', 'title', 'dueDate'],
        })
      : [];
    const pending = ids.length
      ? await this.updates.count({
          where: { cycleId, employeeId: In(ids), isCurrent: true, status: In(AWAITING_REVIEW_STATUSES) },
        })
      : 0;
    const missed = ids.length
      ? await this.updates.count({
          where: { cycleId, employeeId: In(ids), isCurrent: true, status: UpdateStatus.MISSED },
        })
      : 0;
    const activeSetIds = new Set(sets.filter((s) => s.taskSetStatus === 'ACTIVE').map((s) => s.employeeId));
    const names = new Map(reviewable.map((e) => [e.id, e.fullName]));
    return {
      teamSize: manageable.length,
      setsActive: activeSetIds.size,
      setsNotActivated: manageable.filter((e) => !activeSetIds.has(e.id)).map((e) => ({ id: e.id, fullName: e.fullName })),
      pendingVerification: pending,
      missedUpdates: missed,
      returnedByHr: sets.filter((s) => s.auditStatus === 'RETURNED').length,
      taskStatus: countBy(
        tasks.filter((t) => t.status !== TaskStatus.DRAFT),
        (t) => t.status,
      ),
      overdue: tasks
        .filter((t) => t.status === TaskStatus.OVERDUE)
        .map((t) => ({ id: t.id, title: t.title, dueDate: t.dueDate, employee: names.get(t.employeeId) ?? '' })),
    };
  }

  /** HR view: cycle status, audit queue and policy work waiting. */
  private async hr(cycleId: string) {
    const sets = await this.employeeCycles.find({ where: { cycleId } });
    const employees = (await this.access.allEmployees()).filter((e) => e.isActive);
    const tasks = await this.tasks.find({ where: { cycleId }, select: ['id', 'status'] });
    const [kpiRequests, taskRequests, missed, awaiting] = await Promise.all([
      this.kpiRequests.count({ where: { status: RequestStatus.PENDING } }),
      this.taskRequests.count({ where: { status: RequestStatus.PENDING } }),
      this.updates.count({ where: { cycleId, isCurrent: true, status: UpdateStatus.MISSED } }),
      this.updates.count({ where: { cycleId, isCurrent: true, status: In(AWAITING_REVIEW_STATUSES) } }),
    ]);
    const active = sets.filter((s) => s.taskSetStatus === 'ACTIVE');
    return {
      employees: employees.length,
      setsActive: active.length,
      setsDraft: sets.length - active.length,
      setsNotStarted: Math.max(0, employees.length - sets.length),
      auditStatus: countBy(active, (s) => s.auditStatus),
      evaluationStatus: countBy(active, (s) => s.evaluationStatus),
      pendingEvaluation: active.filter((s) => s.evaluationStatus === EvaluationStatus.PENDING_EVALUATION).length,
      taskStatus: countBy(
        tasks.filter((t) => t.status !== TaskStatus.DRAFT),
        (t) => t.status,
      ),
      missedUpdates: missed,
      awaitingVerification: awaiting,
      pendingKpiRequests: kpiRequests,
      pendingTaskRevisions: taskRequests,
    };
  }

  /**
   * Management view: finalised results only (FR-9.1). Defaults to the most
   * recent finalised cycle when none is selected.
   */
  private async management(user: AuthUser, cycleId?: string) {
    const finalised = (await this.cycles.list())
      .filter((c) => [CycleStatus.FINALISED, CycleStatus.CLOSED].includes(c.status))
      .sort((a, b) => b.startDate.localeCompare(a.startDate));
    const selected = finalised.find((c) => c.id === cycleId) ?? finalised[0] ?? null;
    if (!selected) return { cycle: null, finalisedCycles: [] };

    const rows = await this.results.list(user, { cycleId: selected.id });
    const scored = rows.filter((r) => r.status === EvaluationStatus.FINALISED && r.overallScore !== null);
    const byDept = new Map<string, number[]>();
    for (const r of scored) byDept.set(r.departmentName, [...(byDept.get(r.departmentName) ?? []), r.overallScore!]);

    const all = await this.results.list(user);
    const trend = [...finalised]
      .reverse()
      .map((c) => {
        const s = all
          .filter((r) => r.cycleId === c.id && r.status === EvaluationStatus.FINALISED && r.overallScore !== null)
          .map((r) => r.overallScore!);
        return { cycle: c.name, type: c.type, score: simpleAverage(s), evaluated: s.length };
      })
      .filter((t) => t.evaluated > 0);

    const bands = [
      { label: '90–100', min: 90, max: 100.01 },
      { label: '80–89.9', min: 80, max: 90 },
      { label: '70–79.9', min: 70, max: 80 },
      { label: '60–69.9', min: 60, max: 70 },
      { label: 'Below 60', min: -1, max: 60 },
    ];
    return {
      cycle: selected,
      finalisedCycles: finalised.map((c) => ({ id: c.id, name: c.name })),
      organisationScore: simpleAverage(scored.map((r) => r.overallScore!)),
      evaluated: scored.length,
      notScored: rows.length - scored.length,
      departments: [...byDept.entries()].map(([department, scores]) => ({
        department,
        score: simpleAverage(scores),
        evaluated: scores.length,
      })),
      // Score ranges only — no rating labels until HR approves bands (OI-7).
      distribution: bands.map((b) => ({
        range: b.label,
        employees: scored.filter((r) => r.overallScore! >= b.min && r.overallScore! < b.max).length,
      })),
      employees: scored
        .map((r) => ({ resultId: r.id, employee: r.employeeName, department: r.departmentName, score: r.overallScore }))
        .sort((a, b) => (b.score ?? 0) - (a.score ?? 0)),
      trend,
    };
  }

  /** Super Admin view: accounts and security events — no performance data. */
  private async admin() {
    const users = await this.users.find({ select: ['id', 'role', 'isActive', 'lockedUntil', 'mustChangePassword'] });
    const since = new Date(Date.now() - 7 * 86_400_000);
    const security = await this.auditLogs
      .createQueryBuilder('a')
      .select('a.action', 'action')
      .addSelect('COUNT(*)::int', 'count')
      .where({ createdAt: MoreThan(since) })
      .andWhere('a.action IN (:...actions)', {
        actions: ['LOGIN', 'LOGIN_FAILED', 'ACCOUNT_LOCKED', 'PASSWORD_RESET_REQUESTED', 'PASSWORD_RESET_BY_ADMIN', 'USER_ROLE_CHANGED', 'USER_DEACTIVATED'],
      })
      .groupBy('a.action')
      .getRawMany<{ action: string; count: number }>();
    return {
      users: users.length,
      activeUsers: users.filter((u) => u.isActive).length,
      lockedUsers: users.filter((u) => u.lockedUntil && u.lockedUntil > new Date()).length,
      pendingPasswordChange: users.filter((u) => u.mustChangePassword).length,
      byRole: countBy(users, (u) => u.role),
      securityLast7Days: Object.fromEntries(security.map((s) => [s.action, s.count])),
    };
  }
}
