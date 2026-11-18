import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, type EntityManager, In, Repository } from 'typeorm';
import { AccessService } from '../../common/access.service.js';
import type { AuthUser } from '../../common/auth.js';
import { CACHE, CacheService } from '../../common/cache.service.js';
import {
  addDays,
  isIsoDate,
  submissionDeadline,
  today,
  weekEndOf,
  weekStartOf,
} from '../../common/dates.js';
import {
  CycleStatus,
  EvidenceType,
  LIVE_TASK_STATUSES,
  NotificationType,
  Role,
  TaskStatus,
  UpdateStatus,
} from '../../common/enums.js';
import {
  EmployeeCycle,
  Evidence,
  ProgressUpdate,
  Task,
} from '../../entities/index.js';
import { AuditLogService } from '../audit-log/audit-log.service.js';
import { CyclesService } from '../cycles/cycles.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { TaskStateService } from '../tasks/task-state.service.js';
import type { LinkDto, SaveProgressDto } from './progress.dto.js';
import { StorageService } from './storage.service.js';

type UploadedFile = { originalname: string; mimetype: string; size: number; buffer: Buffer };

/**
 * Employee weekly progress (SRS §3.5). Progress is cumulative; each
 * resubmission is a new version and history is never overwritten.
 */
@Injectable()
export class ProgressService {
  constructor(
    @InjectRepository(Task) private readonly tasks: Repository<Task>,
    @InjectRepository(ProgressUpdate)
    private readonly updates: Repository<ProgressUpdate>,
    @InjectRepository(Evidence) private readonly evidence: Repository<Evidence>,
    @InjectRepository(EmployeeCycle)
    private readonly employeeCycles: Repository<EmployeeCycle>,
    private readonly dataSource: DataSource,
    private readonly access: AccessService,
    private readonly cycles: CyclesService,
    private readonly state: TaskStateService,
    private readonly storage: StorageService,
    private readonly audit: AuditLogService,
    private readonly notifications: NotificationsService,
    private readonly cache: CacheService,
  ) {}

  private requireEmployee(user: AuthUser): string {
    if (!user.employeeId) {
      throw new ForbiddenException('Your account is not linked to an employee record.');
    }
    return user.employeeId;
  }

  /**
   * My Tasks: the caller's assigned tasks for a cycle, each with its current
   * reporting week, whether that week is open, and the latest feedback.
   */
  async myTasks(user: AuthUser, cycleId: string) {
    const employeeId = this.requireEmployee(user);
    const cycle = await this.cycles.get(cycleId);
    const policy = await this.cycles.policyFor(cycle);
    const tasks = (
      await this.tasks.find({
        where: { cycleId, employeeId },
        relations: { kpi: true, kra: true },
        order: { dueDate: 'ASC' },
      })
    ).filter((t) => t.status !== TaskStatus.DRAFT);
    const employeeCycle = await this.employeeCycles.findOne({ where: { cycleId, employeeId } });

    const currentWeek = weekStartOf(today());
    const window = await this.cycles.weekWindow(cycle, policy, employeeId, currentWeek);
    const current = tasks.length
      ? await this.updates.find({
          where: { taskId: In(tasks.map((t) => t.id)), isCurrent: true },
          order: { weekStart: 'DESC' },
        })
      : [];

    return {
      cycle,
      employeeCycle,
      currentWeek: { weekStart: currentWeek, weekEnd: weekEndOf(currentWeek), ...window },
      tasks: tasks.map((task) => {
        const mine = current.filter((u) => u.taskId === task.id);
        const thisWeek = mine.find((u) => u.weekStart === currentWeek) ?? null;
        const live = LIVE_TASK_STATUSES.includes(task.status);
        return {
          ...task,
          thisWeek,
          // Sent-back updates from earlier weeks still need the employee.
          needsAttention: mine.filter((u) => u.status === UpdateStatus.SENT_BACK),
          latestFeedback: mine.find((u) => u.managerFeedback)?.managerFeedback ?? null,
          canSubmitThisWeek:
            live &&
            window.open &&
            task.startDate <= weekEndOf(currentWeek) &&
            (!thisWeek ||
              [UpdateStatus.DRAFT, UpdateStatus.SENT_BACK, UpdateStatus.SUBMITTED, UpdateStatus.MISSED].includes(thisWeek.status)),
        };
      }),
    };
  }

  private async loadOwnTask(user: AuthUser, taskId: string) {
    const employeeId = this.requireEmployee(user);
    const task = await this.tasks.findOne({
      where: { id: taskId },
      relations: { employeeCycle: true },
    });
    if (!task || task.employeeId !== employeeId || task.status === TaskStatus.DRAFT) {
      // Same response whether the task is missing or someone else's.
      throw new NotFoundException('Task not found');
    }
    return task;
  }

  /** Can the employee write to this (task, week)? Throws with the reason. */
  private async assertWritable(task: Task, weekStart: string, current: ProgressUpdate | null) {
    this.state.assertNotLocked(task.employeeCycle);
    if (!LIVE_TASK_STATUSES.includes(task.status)) {
      throw new ConflictException(`This task is ${task.status}; it no longer accepts progress updates.`);
    }
    const cycle = await this.cycles.get(task.cycleId);
    const policy = await this.cycles.policyFor(cycle);

    // Revision loop: a sent-back update can always be corrected and
    // resubmitted, even after the weekly deadline or during evaluation (AC-5).
    if (
      current?.status === UpdateStatus.SENT_BACK &&
      [CycleStatus.OPEN, CycleStatus.UNDER_EVALUATION].includes(cycle.status)
    ) {
      return { late: current.isLate };
    }
    if (weekEndOf(weekStart) < task.startDate) {
      throw new BadRequestException('This reporting week is before the task start date.');
    }
    const window = await this.cycles.weekWindow(cycle, policy, task.employeeId, weekStart);
    if (!window.open) throw new ConflictException({ code: 'WEEK_CLOSED', message: window.reason });
    return { late: window.late };
  }

  /**
   * Creates or updates the draft for a reporting week. Editing a sent-back,
   * missed or not-yet-reviewed update starts a new version; nothing already
   * submitted is ever modified in place (FR-5.4, FR-5.7).
   */
  async saveDraft(user: AuthUser, taskId: string, weekStart: string, dto: SaveProgressDto) {
    if (!isIsoDate(weekStart) || weekStartOf(weekStart) !== weekStart) {
      throw new BadRequestException('The reporting week must be given as its Monday date (YYYY-MM-DD).');
    }
    const task = await this.loadOwnTask(user, taskId);

    const saved = await this.dataSource.transaction(async (m) => {
      const current = await m.findOne(ProgressUpdate, {
        where: { taskId, weekStart, isCurrent: true },
        lock: { mode: 'pessimistic_write' },
      });
      // A draft that revises a sent-back update inherits the revision loop.
      const basis =
        current?.status === UpdateStatus.DRAFT && current.version > 1
          ? await m.findOne(ProgressUpdate, {
              where: { taskId, weekStart, version: current.version - 1 },
            })
          : current;
      await this.assertWritable(task, weekStart, basis);

      const fields = {
        reportedPercent: dto.reportedPercent,
        remarks: dto.remarks?.trim() ?? '',
        decreaseExplanation: dto.decreaseExplanation?.trim() || null,
        updatedBy: user.id,
      };
      if (current?.status === UpdateStatus.DRAFT) {
        await m.update(ProgressUpdate, current.id, fields);
        return current.id;
      }
      if (
        current &&
        [UpdateStatus.PENDING_REVIEW, UpdateStatus.APPROVED, UpdateStatus.REVISED].includes(current.status)
      ) {
        throw new ConflictException(
          current.status === UpdateStatus.PENDING_REVIEW
            ? 'Your manager has started reviewing this update, so it can no longer be changed.'
            : 'This week has already been verified by your manager.',
        );
      }
      // SENT_BACK, MISSED or SUBMITTED (not yet under review) → new version.
      if (current) await m.update(ProgressUpdate, current.id, { isCurrent: false });
      const next = await m.save(
        m.create(ProgressUpdate, {
          ...fields,
          taskId,
          employeeId: task.employeeId,
          cycleId: task.cycleId,
          weekStart,
          version: (current?.version ?? 0) + 1,
          isCurrent: true,
          status: UpdateStatus.DRAFT,
          createdBy: user.id,
        }),
      );
      if (current) {
        // Carry the evidence forward so a revision does not start empty.
        const previous = await m.find(Evidence, { where: { progressUpdateId: current.id } });
        for (const { id: _id, createdAt: _c, updatedAt: _u, ...e } of previous) {
          await m.insert(Evidence, { ...e, progressUpdateId: next.id });
        }
      }
      return next.id;
    });
    return this.getUpdate(saved);
  }

  private async getUpdate(id: string) {
    const update = await this.updates.findOneOrFail({ where: { id } });
    const evidence = await this.evidence.find({
      where: { progressUpdateId: id },
      order: { createdAt: 'ASC' },
    });
    return { ...update, evidence };
  }

  private async loadOwnDraft(user: AuthUser, updateId: string, m?: EntityManager) {
    const employeeId = this.requireEmployee(user);
    const repo = m ? m.getRepository(ProgressUpdate) : this.updates;
    const update = await repo.findOne({ where: { id: updateId } });
    if (!update || update.employeeId !== employeeId) {
      throw new NotFoundException('Progress update not found');
    }
    if (!update.isCurrent || update.status !== UpdateStatus.DRAFT) {
      throw new ConflictException('Only a draft update can be changed. Start a revision first.');
    }
    return update;
  }

  /** Submits a draft for manager verification. */
  async submit(user: AuthUser, updateId: string) {
    const draft = await this.loadOwnDraft(user, updateId);
    const task = await this.loadOwnTask(user, draft.taskId);

    await this.dataSource.transaction(async (m) => {
      const update = await m.findOneOrFail(ProgressUpdate, {
        where: { id: updateId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!update.isCurrent || update.status !== UpdateStatus.DRAFT) {
        throw new ConflictException('This update has already been submitted.');
      }
      // The previous version (if any) decides whether this is a revision.
      const previous =
        update.version > 1
          ? await m.findOne(ProgressUpdate, {
              where: { taskId: update.taskId, weekStart: update.weekStart, version: update.version - 1 },
            })
          : null;
      const { late } = await this.assertWritable(task, update.weekStart, previous);

      if (update.reportedPercent === null) {
        throw new BadRequestException('Enter your cumulative progress percentage (0–100).');
      }
      if (task.baselinePercent > 0 && update.reportedPercent < task.baselinePercent) {
        throw new BadRequestException(
          `This task was carried forward at ${task.baselinePercent}% complete; cumulative progress cannot be below that.`,
        );
      }
      const lastVerified = task.latestVerifiedPercent ?? 0;
      if (update.reportedPercent < lastVerified && !update.decreaseExplanation) {
        throw new BadRequestException({
          code: 'DECREASE_NEEDS_EXPLANATION',
          message: `Progress is cumulative: ${update.reportedPercent}% is lower than your last verified ${lastVerified}%. Explain the decrease so your manager can approve it.`,
        });
      }
      if (task.evidenceRequired) {
        const count = await m.count(Evidence, { where: { progressUpdateId: updateId } });
        if (!count) {
          throw new BadRequestException('This task requires supporting evidence. Attach a file or a link before submitting.');
        }
      }
      await m.update(ProgressUpdate, updateId, {
        status: UpdateStatus.SUBMITTED,
        submittedAt: new Date(),
        isLate: late,
        updatedBy: user.id,
      });
      await this.state.refresh(m, task.id);
      await this.audit.log({
        actor: user,
        action: update.version > 1 ? 'PROGRESS_RESUBMITTED' : 'PROGRESS_SUBMITTED',
        entityType: 'ProgressUpdate',
        entityId: updateId,
        oldValue: previous ? { reportedPercent: previous.reportedPercent, status: previous.status } : null,
        newValue: {
          taskId: task.id,
          weekStart: update.weekStart,
          version: update.version,
          reportedPercent: update.reportedPercent,
          isLate: late,
        },
        manager: m,
      });
    });

    this.cache.invalidate(CACHE.reports.ns);
    const employee = await this.access.getEmployee(task.employeeId);
    await this.notifications.notify({
      userIds: await this.notifications.userIdsForEmployees(
        await this.access.reviewerEmployeeIds(employee),
      ),
      type: NotificationType.UPDATE_SUBMITTED,
      title: 'Progress update awaiting verification',
      message: `${employee.fullName} submitted progress for "${task.title}" (week of ${draft.weekStart}).`,
      link: '/manager/verification',
    });
    return this.getUpdate(updateId);
  }

  // ---- Evidence ----------------------------------------------------------

  async addFile(user: AuthUser, updateId: string, file: UploadedFile | undefined) {
    if (!file) throw new BadRequestException('Choose a file to upload.');
    const update = await this.loadOwnDraft(user, updateId);
    if ((await this.evidence.count({ where: { progressUpdateId: updateId } })) >= 10) {
      throw new BadRequestException('An update can have at most 10 evidence items.');
    }
    const stored = await this.storage.save(file);
    const row = await this.evidence.save(
      this.evidence.create({
        progressUpdateId: update.id,
        type: EvidenceType.FILE,
        ...stored,
        createdBy: user.id,
        updatedBy: user.id,
      }),
    );
    await this.audit.log({
      actor: user,
      action: 'EVIDENCE_UPLOADED',
      entityType: 'Evidence',
      entityId: row.id,
      newValue: { progressUpdateId: updateId, name: stored.name, checksum: stored.checksum, sizeBytes: stored.sizeBytes },
    });
    return row;
  }

  async addLink(user: AuthUser, updateId: string, dto: LinkDto) {
    const update = await this.loadOwnDraft(user, updateId);
    if ((await this.evidence.count({ where: { progressUpdateId: updateId } })) >= 10) {
      throw new BadRequestException('An update can have at most 10 evidence items.');
    }
    const row = await this.evidence.save(
      this.evidence.create({
        progressUpdateId: update.id,
        type: EvidenceType.LINK,
        name: dto.name?.trim() || dto.url,
        url: dto.url,
        createdBy: user.id,
        updatedBy: user.id,
      }),
    );
    await this.audit.log({
      actor: user,
      action: 'EVIDENCE_LINK_ADDED',
      entityType: 'Evidence',
      entityId: row.id,
      newValue: { progressUpdateId: updateId, url: dto.url },
    });
    return row;
  }

  /** Removes evidence from a draft. Files used by earlier versions are kept. */
  async removeEvidence(user: AuthUser, evidenceId: string) {
    const row = await this.evidence.findOne({ where: { id: evidenceId } });
    if (!row) throw new NotFoundException('Evidence not found');
    await this.loadOwnDraft(user, row.progressUpdateId);
    await this.evidence.delete(evidenceId);
    if (row.storageKey && !(await this.evidence.count({ where: { storageKey: row.storageKey } }))) {
      await this.storage.remove(row.storageKey);
    }
    await this.audit.log({
      actor: user,
      action: 'EVIDENCE_REMOVED',
      entityType: 'Evidence',
      entityId: evidenceId,
      oldValue: { progressUpdateId: row.progressUpdateId, name: row.name },
    });
    return { id: evidenceId };
  }

  /** Authorised download: the owner, their reviewers and HR only. */
  async download(user: AuthUser, evidenceId: string) {
    const row = await this.evidence.findOne({
      where: { id: evidenceId },
      relations: { progressUpdate: true },
    });
    if (!row || row.type !== EvidenceType.FILE || !row.storageKey) {
      throw new NotFoundException('Evidence not found');
    }
    if (![Role.HR_ADMIN, Role.MANAGER, Role.EMPLOYEE].includes(user.role)) {
      throw new ForbiddenException();
    }
    await this.access.assertCanView(user, row.progressUpdate.employeeId);
    await this.audit.log({
      actor: user,
      action: 'EVIDENCE_DOWNLOADED',
      entityType: 'Evidence',
      entityId: evidenceId,
    });
    return { row, stream: await this.storage.open(row.storageKey) };
  }

  // ---- Scheduler support -------------------------------------------------

  /**
   * Employees who still owe an update for `weekStart`, with the tasks owed.
   * Used for reminders (FR-5.8).
   */
  async outstanding(cycleId: string, weekStart: string): Promise<Map<string, Task[]>> {
    const weekEnd = weekEndOf(weekStart);
    const tasks = await this.tasks
      .createQueryBuilder('t')
      .where('t.cycleId = :cycleId', { cycleId })
      .andWhere('t.status IN (:...live)', { live: LIVE_TASK_STATUSES })
      .andWhere('t.startDate <= :weekEnd', { weekEnd })
      .getMany();
    if (!tasks.length) return new Map();
    const done = await this.updates.find({
      where: { taskId: In(tasks.map((t) => t.id)), weekStart, isCurrent: true },
      select: ['taskId', 'status'],
    });
    const settled = new Set(
      done
        .filter((u) => ![UpdateStatus.DRAFT, UpdateStatus.MISSED].includes(u.status))
        .map((u) => u.taskId),
    );
    const byEmployee = new Map<string, Task[]>();
    for (const task of tasks) {
      if (settled.has(task.id)) continue;
      byEmployee.set(task.employeeId, [...(byEmployee.get(task.employeeId) ?? []), task]);
    }
    return byEmployee;
  }

  /**
   * Flags reporting weeks whose submission window has closed with no update
   * as Missed. A missed week is only a flag for review — it is never turned
   * into zero achievement (FR-5.8, FR-5.9, BR-12). Idempotent.
   */
  async markMissedWeeks(): Promise<number> {
    let flagged = 0;
    const now = today();
    for (const cycle of await this.cycles.openCycles()) {
      const policy = await this.cycles.policyFor(cycle);
      // Look back four weeks so a missed scheduler run is caught up.
      for (let back = 0; back <= 4; back++) {
        const weekStart = addDays(weekStartOf(now), -7 * back);
        if (weekEndOf(weekStart) < cycle.startDate || weekStart > cycle.endDate) continue;
        const closesOn = addDays(
          submissionDeadline(weekStart, cycle.weeklySubmissionDay),
          policy.lateSubmissionGraceDays,
        );
        if (now <= closesOn) continue;

        const owed = await this.outstanding(cycle.id, weekStart);
        for (const [employeeId, tasks] of owed) {
          const newlyMissed: Task[] = [];
          for (const task of tasks) {
            const done = await this.dataSource.transaction(async (m) => {
              const current = await m.findOne(ProgressUpdate, {
                where: { taskId: task.id, weekStart, isCurrent: true },
                lock: { mode: 'pessimistic_write' },
              });
              if (current?.status === UpdateStatus.MISSED) return false;
              if (current) {
                // An unsubmitted draft: keep its content, flag the week.
                await m.update(ProgressUpdate, current.id, { status: UpdateStatus.MISSED });
              } else {
                await m.insert(ProgressUpdate, {
                  taskId: task.id,
                  employeeId,
                  cycleId: cycle.id,
                  weekStart,
                  version: 1,
                  isCurrent: true,
                  status: UpdateStatus.MISSED,
                });
              }
              await this.audit.log({
                actor: null,
                action: 'PROGRESS_WEEK_MISSED',
                entityType: 'Task',
                entityId: task.id,
                newValue: { weekStart, employeeId },
                manager: m,
              });
              return true;
            });
            if (done) newlyMissed.push(task);
          }
          if (!newlyMissed.length) continue;
          flagged += newlyMissed.length;
          const employee = await this.access.getEmployee(employeeId);
          await this.notifications.notify({
            userIds: await this.notifications.userIdsForEmployees([employeeId]),
            type: NotificationType.UPDATE_MISSED,
            title: `Weekly update missed (week of ${weekStart})`,
            message: `No progress was submitted for ${newlyMissed.length} task(s). The week has been flagged for review.`,
            link: '/my/tasks',
            dedupKey: `missed:${cycle.id}:${weekStart}`,
          });
          await this.notifications.notify({
            userIds: await this.notifications.userIdsForEmployees(
              await this.access.reviewerEmployeeIds(employee),
            ),
            type: NotificationType.UPDATE_MISSED,
            title: `${employee.fullName} missed a weekly update`,
            message: `No progress was submitted for ${newlyMissed.length} task(s) in the week of ${weekStart}.`,
            link: '/manager/team',
            dedupKey: `missed-mgr:${cycle.id}:${weekStart}:${employeeId}`,
          });
        }
      }
    }
    if (flagged) this.cache.invalidate(CACHE.reports.ns);
    return flagged;
  }
}
