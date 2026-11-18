import { ConflictException, Injectable } from '@nestjs/common';
import { type EntityManager, In } from 'typeorm';
import { today } from '../../common/dates.js';
import {
  AuditStatus,
  AWAITING_REVIEW_STATUSES,
  TaskStatus,
  UpdateStatus,
  VERIFIED_UPDATE_STATUSES,
} from '../../common/enums.js';
import { EmployeeCycle, ProgressUpdate, Task } from '../../entities/index.js';

/**
 * Derives a task's status and latest verified achievement from its progress
 * history. Called after every submission, verification and by the scheduler,
 * so the stored status always follows one set of rules (FR-4.10).
 */
@Injectable()
export class TaskStateService {
  /** Rejects any change to inputs that HR has finalised (FR-7.4, AC-7). */
  assertNotLocked(ec: Pick<EmployeeCycle, 'auditStatus'>) {
    if (ec.auditStatus === AuditStatus.FINALISED) {
      throw new ConflictException({
        code: 'FINALISED_LOCKED',
        message:
          'This evaluation has been finalised by HR and is locked. HR must reopen it, with a reason, before anything can change.',
      });
    }
  }

  async refresh(m: EntityManager, taskId: string): Promise<Task> {
    const task = await m.findOneOrFail(Task, { where: { id: taskId } });
    const terminal = [
      TaskStatus.DRAFT,
      TaskStatus.CANCELLED,
      TaskStatus.CARRIED_FORWARD,
    ];
    if (terminal.includes(task.status)) return task;

    const updates = await m.find(ProgressUpdate, {
      where: { taskId, isCurrent: true },
      order: { weekStart: 'DESC' },
    });
    const latestVerified = updates.find((u) =>
      VERIFIED_UPDATE_STATUSES.includes(u.status),
    );
    // Cross-cycle tasks start from the baseline carried over from last cycle.
    const verifiedPercent =
      latestVerified?.verifiedPercent ??
      (task.carriedFromTaskId ? task.baselinePercent : null);

    let status: TaskStatus;
    if (verifiedPercent !== null && verifiedPercent >= 100) {
      status = TaskStatus.COMPLETED;
    } else if (updates.some((u) => AWAITING_REVIEW_STATUSES.includes(u.status))) {
      status = TaskStatus.PENDING_VERIFICATION;
    } else if (today() > task.dueDate) {
      status = TaskStatus.OVERDUE;
    } else if (latestVerified && updates[0]?.id === latestVerified.id) {
      status = TaskStatus.VERIFIED;
    } else if (updates.some((u) => u.status !== UpdateStatus.MISSED)) {
      status = TaskStatus.IN_PROGRESS;
    } else {
      status = TaskStatus.ASSIGNED;
    }

    if (status !== task.status || verifiedPercent !== task.latestVerifiedPercent) {
      await m.update(Task, taskId, { status, latestVerifiedPercent: verifiedPercent });
      task.status = status;
      task.latestVerifiedPercent = verifiedPercent;
    }
    return task;
  }

  /** Marks live tasks whose due date has passed as Overdue. Idempotent. */
  async markOverdue(m: EntityManager): Promise<number> {
    const candidates = await m
      .createQueryBuilder(Task, 't')
      .where('t.status IN (:...statuses)', {
        statuses: [TaskStatus.ASSIGNED, TaskStatus.IN_PROGRESS, TaskStatus.VERIFIED],
      })
      .andWhere('t.dueDate < :today', { today: today() })
      .select('t.id')
      .getMany();
    for (const t of candidates) await this.refresh(m, t.id);
    return candidates.length;
  }

  /** True once the employee has reported any progress on a task. */
  async progressBegun(m: EntityManager, taskIds: string[]): Promise<Set<string>> {
    if (!taskIds.length) return new Set();
    const rows = await m
      .createQueryBuilder(ProgressUpdate, 'u')
      .select('DISTINCT u.taskId', 'taskId')
      .where({ taskId: In(taskIds) })
      .andWhere('u.status NOT IN (:...ignored)', {
        ignored: [UpdateStatus.DRAFT, UpdateStatus.MISSED],
      })
      .getRawMany<{ taskId: string }>();
    return new Set(rows.map((r) => r.taskId));
  }
}
