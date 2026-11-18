import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, In, Repository } from 'typeorm';
import { AccessService } from '../../common/access.service.js';
import type { AuthUser } from '../../common/auth.js';
import { CACHE, CacheService } from '../../common/cache.service.js';
import {
  AWAITING_REVIEW_STATUSES,
  NotificationType,
  Role,
  TaskStatus,
  UpdateStatus,
  VerificationDecision,
} from '../../common/enums.js';
import {
  EmployeeCycle,
  Evidence,
  ProgressUpdate,
  Task,
  Verification,
} from '../../entities/index.js';
import { AuditLogService } from '../audit-log/audit-log.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { TaskStateService } from '../tasks/task-state.service.js';
import type { DecideDto, QueueQuery } from './verification.controller.js';

/**
 * Manager verification (SRS §3.6). Only values verified here can reach HR
 * audit and the score; employee-reported values alone never do (FR-6.5).
 */
@Injectable()
export class VerificationService {
  constructor(
    @InjectRepository(ProgressUpdate)
    private readonly updates: Repository<ProgressUpdate>,
    @InjectRepository(Evidence) private readonly evidence: Repository<Evidence>,
    @InjectRepository(Task) private readonly tasks: Repository<Task>,
    private readonly dataSource: DataSource,
    private readonly access: AccessService,
    private readonly state: TaskStateService,
    private readonly audit: AuditLogService,
    private readonly notifications: NotificationsService,
    private readonly cache: CacheService,
  ) {}

  /**
   * Updates the caller may review. Own updates are never included: a
   * manager's own progress is routed to their line manager or the
   * HR-designated alternate reviewer (FR-6.6, AC-14).
   */
  async queue(user: AuthUser, q: QueueQuery) {
    const reviewable = await this.access.verifiableEmployees(user);
    const ids = reviewable.map((e) => e.id);
    if (!ids.length) return [];
    const statuses = q.status
      ? [q.status]
      : q.scope === 'all'
        ? Object.values(UpdateStatus).filter((s) => s !== UpdateStatus.DRAFT)
        : AWAITING_REVIEW_STATUSES;

    const qb = this.updates
      .createQueryBuilder('u')
      .innerJoinAndSelect('u.task', 't')
      .leftJoinAndSelect('t.kpi', 'kpi')
      .where('u.isCurrent = true')
      .andWhere('u.employeeId IN (:...ids)', { ids })
      .andWhere('u.status IN (:...statuses)', { statuses });
    if (q.cycleId) qb.andWhere('u.cycleId = :cycleId', { cycleId: q.cycleId });
    if (q.employeeId) qb.andWhere('u.employeeId = :employeeId', { employeeId: q.employeeId });
    if (q.taskId) qb.andWhere('u.taskId = :taskId', { taskId: q.taskId });
    if (q.weekStart) qb.andWhere('u.weekStart = :weekStart', { weekStart: q.weekStart });
    const rows = await qb.orderBy('u.submittedAt', 'ASC', 'NULLS LAST').take(500).getMany();

    const evidence = rows.length
      ? await this.evidence.find({ where: { progressUpdateId: In(rows.map((r) => r.id)) } })
      : [];
    const byId = new Map(reviewable.map((e) => [e.id, e]));
    return rows.map((u) => ({
      ...u,
      employee: byId.get(u.employeeId),
      evidence: evidence.filter((e) => e.progressUpdateId === u.id),
    }));
  }

  private async loadForReview(user: AuthUser, updateId: string) {
    const update = await this.updates.findOne({
      where: { id: updateId },
      relations: { task: { employeeCycle: true } },
    });
    if (!update) throw new NotFoundException('Progress update not found');
    if (![Role.MANAGER, Role.HR_ADMIN].includes(user.role)) throw new ForbiddenException();
    const employee = await this.access.assertCanVerify(user, update.employeeId);
    this.state.assertNotLocked(update.task.employeeCycle);
    if (!update.isCurrent || !AWAITING_REVIEW_STATUSES.includes(update.status)) {
      throw new ConflictException(
        `This update is ${update.status} and is not awaiting verification.`,
      );
    }
    return { update, employee };
  }

  /** Marks an update as under review, which locks it for the employee. */
  async startReview(user: AuthUser, updateId: string) {
    const { update } = await this.loadForReview(user, updateId);
    if (update.status === UpdateStatus.SUBMITTED) {
      await this.updates.update(updateId, {
        status: UpdateStatus.PENDING_REVIEW,
        reviewStartedById: user.id,
      });
      await this.audit.log({
        actor: user,
        action: 'VERIFICATION_STARTED',
        entityType: 'ProgressUpdate',
        entityId: updateId,
        oldValue: { status: UpdateStatus.SUBMITTED },
        newValue: { status: UpdateStatus.PENDING_REVIEW },
      });
    }
    return { id: updateId, status: UpdateStatus.PENDING_REVIEW };
  }

  /** Approve, revise the verified percentage, or send back (FR-6.2). */
  async decide(user: AuthUser, updateId: string, dto: DecideDto) {
    const { update, employee } = await this.loadForReview(user, updateId);
    const reported = update.reportedPercent ?? 0;
    const remarks = dto.remarks?.trim() || null;
    const reason = dto.reason?.trim() || null;

    let verifiedPercent: number | null = null;
    let status: UpdateStatus;
    switch (dto.decision) {
      case VerificationDecision.APPROVED:
        verifiedPercent = reported;
        status = UpdateStatus.APPROVED;
        break;
      case VerificationDecision.REVISED:
        if (dto.verifiedPercent === undefined) {
          throw new BadRequestException('Enter the verified percentage.');
        }
        if (dto.verifiedPercent === reported) {
          throw new BadRequestException(
            'The verified percentage equals the reported one — approve the update instead.',
          );
        }
        if (!reason) {
          throw new BadRequestException(
            'Record why the verified achievement differs from what the employee reported.',
          );
        }
        verifiedPercent = dto.verifiedPercent;
        status = UpdateStatus.REVISED;
        break;
      default:
        if (!remarks) {
          throw new BadRequestException('Tell the employee what needs to be corrected.');
        }
        status = UpdateStatus.SENT_BACK;
    }
    if (verifiedPercent !== null && verifiedPercent < update.task.baselinePercent) {
      throw new BadRequestException(
        `This task was carried forward at ${update.task.baselinePercent}%; verified progress cannot be below that.`,
      );
    }

    const task = await this.dataSource.transaction(async (m) => {
      const locked = await m.findOneOrFail(ProgressUpdate, {
        where: { id: updateId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!locked.isCurrent || !AWAITING_REVIEW_STATUSES.includes(locked.status)) {
        throw new ConflictException('This update was already decided by another reviewer.');
      }
      const ec = await m.findOneOrFail(EmployeeCycle, { where: { id: update.task.employeeCycleId } });
      this.state.assertNotLocked(ec);

      const before = await m.findOneOrFail(Task, { where: { id: update.taskId } });
      await m.insert(Verification, {
        progressUpdateId: updateId,
        taskId: update.taskId,
        decision: dto.decision,
        reportedPercent: update.reportedPercent,
        verifiedPercent,
        remarks,
        reason,
        verifiedById: user.id,
        createdBy: user.id,
      });
      await m.update(ProgressUpdate, updateId, {
        status,
        verifiedPercent,
        managerFeedback: remarks,
        updatedBy: user.id,
      });
      const after = await this.state.refresh(m, update.taskId);
      await this.audit.log({
        actor: user,
        action: `PROGRESS_${dto.decision}`,
        entityType: 'ProgressUpdate',
        entityId: updateId,
        oldValue: {
          status: locked.status,
          reportedPercent: update.reportedPercent,
          taskVerifiedPercent: before.latestVerifiedPercent,
          taskStatus: before.status,
        },
        newValue: {
          status,
          verifiedPercent,
          taskVerifiedPercent: after.latestVerifiedPercent,
          taskStatus: after.status,
          weekStart: update.weekStart,
        },
        reason: reason ?? remarks,
        manager: m,
      });
      return after;
    });

    this.cache.invalidate(CACHE.reports.ns);
    const outcome = {
      [VerificationDecision.APPROVED]: {
        type: NotificationType.UPDATE_APPROVED,
        title: 'Progress update approved',
        message: `Your ${reported}% progress on "${task.title}" (week of ${update.weekStart}) was approved.`,
      },
      [VerificationDecision.REVISED]: {
        type: NotificationType.UPDATE_REVISED,
        title: 'Progress update revised by your manager',
        message: `Your progress on "${task.title}" was verified at ${verifiedPercent}% (you reported ${reported}%). Reason: ${reason}`,
      },
      [VerificationDecision.SENT_BACK]: {
        type: NotificationType.UPDATE_SENT_BACK,
        title: 'Progress update sent back',
        message: `Your update on "${task.title}" (week of ${update.weekStart}) needs correction: ${remarks}`,
      },
    }[dto.decision];
    await this.notifications.notify({
      userIds: await this.notifications.userIdsForEmployees([employee.id]),
      ...outcome,
      link: '/my/tasks',
    });
    return { id: updateId, status, verifiedPercent, task: { id: task.id, status: task.status, latestVerifiedPercent: task.latestVerifiedPercent } };
  }

  /** Per-employee progress summary for the manager's team dashboard. */
  async teamSummary(user: AuthUser, cycleId: string) {
    const team = await this.access.verifiableEmployees(user);
    if (!team.length) return [];
    const ids = team.map((e) => e.id);
    const tasks = await this.tasks.find({
      where: { cycleId, employeeId: In(ids) },
      select: ['id', 'employeeId', 'status', 'weightage', 'latestVerifiedPercent', 'dueDate', 'title'],
    });
    const pending = await this.updates
      .createQueryBuilder('u')
      .select('u.employeeId', 'employeeId')
      .addSelect('COUNT(*)::int', 'count')
      .where('u.cycleId = :cycleId', { cycleId })
      .andWhere('u.isCurrent = true')
      .andWhere('u.employeeId IN (:...ids)', { ids })
      .andWhere('u.status IN (:...s)', { s: AWAITING_REVIEW_STATUSES })
      .groupBy('u.employeeId')
      .getRawMany<{ employeeId: string; count: number }>();
    const missed = await this.updates
      .createQueryBuilder('u')
      .select('u.employeeId', 'employeeId')
      .addSelect('COUNT(DISTINCT u.weekStart)::int', 'count')
      .where('u.cycleId = :cycleId', { cycleId })
      .andWhere('u.isCurrent = true')
      .andWhere('u.employeeId IN (:...ids)', { ids })
      .andWhere('u.status = :s', { s: UpdateStatus.MISSED })
      .groupBy('u.employeeId')
      .getRawMany<{ employeeId: string; count: number }>();
    const pendingBy = new Map(pending.map((p) => [p.employeeId, p.count]));
    const missedBy = new Map(missed.map((p) => [p.employeeId, p.count]));

    return team.map((employee) => {
      const mine = tasks.filter(
        (t) => t.employeeId === employee.id &&
          ![TaskStatus.DRAFT, TaskStatus.CANCELLED].includes(t.status),
      );
      // Indicative only: weighted verified progress so far, not a final score.
      const weighted = mine.reduce(
        (sum, t) => sum + (t.weightage * (t.latestVerifiedPercent ?? 0)) / 100,
        0,
      );
      return {
        employee,
        taskCount: mine.length,
        completed: mine.filter((t) => t.status === TaskStatus.COMPLETED).length,
        overdue: mine.filter((t) => t.status === TaskStatus.OVERDUE).length,
        pendingVerification: pendingBy.get(employee.id) ?? 0,
        missedWeeks: missedBy.get(employee.id) ?? 0,
        verifiedProgress: Math.round(weighted * 10) / 10,
      };
    });
  }
}
