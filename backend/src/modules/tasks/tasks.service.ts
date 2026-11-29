import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Decimal } from 'decimal.js';
import { DataSource, type EntityManager, In, Repository } from 'typeorm';
import { AccessService } from '../../common/access.service.js';
import type { AuthUser } from '../../common/auth.js';
import { CACHE, CacheService } from '../../common/cache.service.js';
import { isIsoDate, today } from '../../common/dates.js';
import {
  AuditStatus,
  CarryForwardPolicy,
  CycleStatus,
  MeasurementType,
  NotificationType,
  RequestStatus,
  Role,
  SCORED_TASK_STATUSES,
  TaskOrigin,
  TaskSetStatus,
  TaskStatus,
} from '../../common/enums.js';
import {
  CycleSnapshot,
  type Employee,
  EmployeeCycle,
  type EvaluationCycle,
  Evidence,
  KpiResult,
  ProgressUpdate,
  type ScoringPolicy,
  Task,
  TaskChangeRequest,
  TaskVersion,
  Verification,
} from '../../entities/index.js';
import { AuditLogService } from '../audit-log/audit-log.service.js';
import { CyclesService } from '../cycles/cycles.service.js';
import { LibraryService } from '../library/library.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { TaskStateService } from './task-state.service.js';
import type {
  AddOtherTaskDto,
  BulkAssignDto,
  CarryForwardDto,
  DecideTaskChangeDto,
  ReviseDto,
  TaskInputDto,
} from './tasks.dto.js';

/** Task definition fields a Manager controls. */
const EDITABLE = [
  'kpiId', 'kraId', 'kpiVersion', 'exceptionCategory', 'title', 'description',
  'startDate', 'dueDate', 'marks', 'weightage', 'expectedOutcome',
  'evidenceRequired',
] as const;
type TaskFields = Pick<Task, (typeof EDITABLE)[number]>;
/** Changes to these need HR approval once progress has begun (OI-16). */
const SCORE_AFFECTING: (keyof TaskFields)[] = ['weightage', 'expectedOutcome', 'kpiId'];

interface Prepared extends TaskFields {
  id?: string;
  cancel: boolean;
}

function total(tasks: { weightage: number }[]): Decimal {
  return tasks.reduce((sum, t) => sum.plus(t.weightage), new Decimal(0));
}

function definition(task: Task): Record<string, unknown> {
  const { cycle: _c, employee: _e, employeeCycle: _ec, kra: _kra, kpi: _kpi, ...rest } = task;
  return rest;
}

/**
 * Task assignment by Department Managers (SRS §3.4).
 *  - A task set is drafted freely, then activated only at exactly 100%.
 *  - An active set changes only through a revision that keeps it at 100%,
 *    with a reason, an effective date, version history and audit log.
 */
@Injectable()
export class TasksService {
  constructor(
    @InjectRepository(Task) private readonly tasks: Repository<Task>,
    @InjectRepository(EmployeeCycle)
    private readonly employeeCycles: Repository<EmployeeCycle>,
    @InjectRepository(TaskChangeRequest)
    private readonly changeRequests: Repository<TaskChangeRequest>,
    @InjectRepository(TaskVersion)
    private readonly taskVersions: Repository<TaskVersion>,
    @InjectRepository(ProgressUpdate)
    private readonly updates: Repository<ProgressUpdate>,
    @InjectRepository(Evidence) private readonly evidence: Repository<Evidence>,
    @InjectRepository(Verification)
    private readonly verifications: Repository<Verification>,
    private readonly dataSource: DataSource,
    private readonly access: AccessService,
    private readonly cycles: CyclesService,
    private readonly library: LibraryService,
    private readonly state: TaskStateService,
    private readonly audit: AuditLogService,
    private readonly notifications: NotificationsService,
    private readonly cache: CacheService,
  ) {}

  // ---- Validation --------------------------------------------------------

  /** Validates task inputs against the library, cycle and HR scoring policy. */
  private async prepare(
    inputs: TaskInputDto[],
    cycle: EvaluationCycle,
    policy: ScoringPolicy,
    opts: { existing?: Map<string, Task> } = {},
  ): Promise<Prepared[]> {
    const lib = await this.library.all();
    const errors: string[] = [];
    const prepared: Prepared[] = [];
    const seen = new Set<string>();

    inputs.forEach((input, i) => {
      const label = `Task ${i + 1}${input.title ? ` (${input.title})` : ''}`;
      const fail = (msg: string) => errors.push(`${label}: ${msg}`);
      if (input.id) {
        if (seen.has(input.id)) fail('appears more than once.');
        seen.add(input.id);
      }
      const before = input.id ? opts.existing?.get(input.id) : undefined;

      let kraId: string | null = null;
      let kpiVersion: number | null = null;
      let evidenceRequired = input.evidenceRequired ?? false;
      const kpiId = input.kpiId ?? null;
      const exceptionCategory = kpiId ? null : (input.exceptionCategory?.trim() || null);

      if (!input.cancel) {
        if (kpiId) {
          const kpi = lib.kpis.find((k) => k.id === kpiId);
          const unchanged = before?.kpiId === kpiId;
          if (!kpi) {
            fail('the selected KPI does not exist in the HR library.');
          } else {
            const kra = lib.kras.find((k) => k.id === kpi.kraId);
            // A task keeps the KPI version it was assigned with, even if HR
            // has since deactivated or revised the definition (FR-2.8).
            if (!unchanged && (!kpi.isActive || !kra?.isActive)) {
              fail(`KPI "${kpi.name}" is not active in the approved library.`);
            }
            if (kpi.measurementType !== MeasurementType.PERCENTAGE_HIGHER_BETTER) {
              fail(
                `KPI "${kpi.name}" uses a measurement type (${kpi.measurementType}) with no HR-approved scoring formula yet, so it cannot be assigned.`,
              );
            }
            kraId = kpi.kraId;
            kpiVersion = unchanged ? before!.kpiVersion : kpi.version;
            evidenceRequired = evidenceRequired || kpi.evidenceRequired;
          }
        } else if (policy.requireKpiLink && !exceptionCategory) {
          fail('must be linked to an HR-approved KRA/KPI.');
        } else if (exceptionCategory && !policy.exceptionCategories.includes(exceptionCategory)) {
          fail(`"${exceptionCategory}" is not an HR-approved exception category.`);
        } else if (!exceptionCategory) {
          fail('select a KPI or an HR-approved exception category.');
        }

        if (!isIsoDate(input.startDate) || !isIsoDate(input.dueDate)) {
          fail('start and due dates must be valid dates.');
        } else {
          if (input.startDate > input.dueDate) fail('the due date cannot be before the start date.');
          if (input.startDate > cycle.endDate) fail(`must start on or before the cycle end date (${cycle.endDate}).`);
          if (input.dueDate < cycle.startDate) fail(`must be due on or after the cycle start date (${cycle.startDate}).`);
        }
        if (input.weightage < policy.minTaskWeightage || input.weightage > policy.maxTaskWeightage) {
          fail(`weightage must be between ${policy.minTaskWeightage}% and ${policy.maxTaskWeightage}% (HR policy v${policy.version}).`);
        }
        if (policy.maxMarksPerTask !== null && input.marks > policy.maxMarksPerTask) {
          fail(`marks cannot exceed ${policy.maxMarksPerTask} (HR policy v${policy.version}).`);
        }
      }

      prepared.push({
        id: input.id,
        cancel: !!input.cancel,
        kpiId,
        kraId,
        kpiVersion,
        exceptionCategory,
        title: input.title.trim(),
        description: input.description ?? '',
        startDate: input.startDate,
        dueDate: input.dueDate,
        marks: input.marks,
        weightage: input.weightage,
        expectedOutcome: input.expectedOutcome ?? '',
        evidenceRequired,
      });
    });

    if (errors.length) {
      throw new BadRequestException({
        code: 'TASK_VALIDATION',
        message: 'Some tasks are not valid. Please correct them and retry.',
        details: errors,
      });
    }
    return prepared;
  }

  /** Expected total weightage for the manager-assigned part of the 100% pool. */
  private assignedShare(policy: ScoringPolicy): Decimal {
    return new Decimal(100).minus(policy.otherTasksShare);
  }

  private assertAssignedTotal(
    tasks: { weightage: number }[],
    policy: ScoringPolicy,
  ) {
    const expected = this.assignedShare(policy);
    const sum = total(tasks);
    if (!sum.equals(expected)) {
      const share = policy.otherTasksShare;
      const suffix = share > 0
        ? ` (HR reserves ${share}% of the 100% pool for the employee's own "other" tasks).`
        : '';
      throw new BadRequestException({
        code: 'WEIGHTAGE_TOTAL',
        message: `Assigned task weightages total ${sum.toString()}%. They must total exactly ${expected.toString()}% before the task set can be activated${suffix}`,
      });
    }
  }

  private fields(p: Prepared): TaskFields {
    const { id: _id, cancel: _cancel, ...fields } = p;
    return fields;
  }

  // ---- Reads -------------------------------------------------------------

  private async assertCanViewSet(user: AuthUser, employeeId: string) {
    if (user.role === Role.MANAGEMENT) {
      throw new ForbiddenException('Your role cannot view task assignments.');
    }
    return this.access.assertCanView(user, employeeId);
  }

  async getTaskSet(user: AuthUser, cycleId: string, employeeId: string) {
    const employee = await this.assertCanViewSet(user, employeeId);
    const cycle = await this.cycles.get(cycleId);
    const policy = await this.cycles.policyFor(cycle);
    const employeeCycle = await this.employeeCycles.findOne({
      where: { cycleId, employeeId },
    });
    const isOwner = user.employeeId === employeeId;
    let tasks: Task[] = [];
    if (employeeCycle) {
      tasks = await this.tasks.find({
        where: { employeeCycleId: employeeCycle.id },
        relations: { kpi: true, kra: true },
        order: { createdAt: 'ASC' },
      });
      // Employees never see drafts that have not been assigned to them yet.
      if (isOwner) tasks = tasks.filter((t) => t.status !== TaskStatus.DRAFT);
    }
    const counted = tasks.filter(
      (t) =>
        t.origin === TaskOrigin.ASSIGNED &&
        (t.status === TaskStatus.DRAFT || SCORED_TASK_STATUSES.includes(t.status)),
    );
    const otherCounted = tasks.filter(
      (t) =>
        t.origin === TaskOrigin.OTHER && SCORED_TASK_STATUSES.includes(t.status),
    );
    const pendingChange = employeeCycle
      ? await this.changeRequests.findOne({
          where: { employeeCycleId: employeeCycle.id, status: RequestStatus.PENDING },
        })
      : null;
    return {
      cycle,
      policy,
      employee,
      employeeCycle,
      tasks,
      weightageTotal: total(counted).toNumber(),
      otherWeightageTotal: total(otherCounted).toNumber(),
      assignedShareExpected: this.assignedShare(policy).toNumber(),
      otherShareExpected: policy.otherTasksShare,
      pendingChange,
      canManage: this.access.canManage(user, employee),
    };
  }

  /** One row per employee in scope, for the assignment and audit screens. */
  async listTaskSets(user: AuthUser, cycleId: string) {
    await this.cycles.get(cycleId);
    let employees: Employee[];
    if (user.role === Role.SUPER_ADMIN || user.role === Role.HR_ADMIN) {
      employees = (await this.access.allEmployees()).filter((e) => e.isActive);
    } else if (user.role === Role.MANAGER) {
      employees = await this.access.manageableEmployees(user);
    } else {
      throw new ForbiddenException();
    }
    const sets = await this.employeeCycles.find({ where: { cycleId } });
    const setByEmployee = new Map(sets.map((s) => [s.employeeId, s]));
    const stats = await this.tasks
      .createQueryBuilder('t')
      .select('t.employeeCycleId', 'ecId')
      .addSelect('COUNT(*)::int', 'taskCount')
      .addSelect(
        `COALESCE(SUM(CASE WHEN t.origin = :assigned THEN t.weightage END), 0)::float`,
        'weightageTotal',
      )
      .where('t.cycleId = :cycleId', { cycleId })
      .andWhere('t.status <> :cancelled', { cancelled: TaskStatus.CANCELLED })
      .setParameters({ assigned: TaskOrigin.ASSIGNED })
      .groupBy('t.employeeCycleId')
      .getRawMany<{ ecId: string; taskCount: number; weightageTotal: number }>();
    const statByEc = new Map(stats.map((s) => [s.ecId, s]));

    return employees.map((e) => {
      const set = setByEmployee.get(e.id);
      const stat = set ? statByEc.get(set.id) : undefined;
      return {
        employee: e,
        employeeCycleId: set?.id ?? null,
        taskSetStatus: set?.taskSetStatus ?? 'NOT_STARTED',
        auditStatus: set?.auditStatus ?? null,
        evaluationStatus: set?.evaluationStatus ?? null,
        taskCount: stat?.taskCount ?? 0,
        weightageTotal: stat?.weightageTotal ?? 0,
      };
    });
  }

  /** Full task record: definition, versions, weekly history and decisions. */
  async getTask(user: AuthUser, id: string) {
    const task = await this.tasks.findOne({
      where: { id },
      relations: { kpi: true, kra: true, employee: true, cycle: true, employeeCycle: true },
    });
    if (!task) throw new NotFoundException('Task not found');
    await this.assertCanViewSet(user, task.employeeId);
    if (user.employeeId === task.employeeId && task.status === TaskStatus.DRAFT) {
      throw new NotFoundException('Task not found');
    }
    const updates = await this.updates.find({
      where: { taskId: id },
      order: { weekStart: 'DESC', version: 'DESC' },
    });
    const updateIds = updates.map((u) => u.id);
    const [evidence, verifications, versions] = await Promise.all([
      updateIds.length
        ? this.evidence.find({ where: { progressUpdateId: In(updateIds) }, order: { createdAt: 'ASC' } })
        : [],
      this.verifications.find({ where: { taskId: id }, order: { verifiedAt: 'ASC' } }),
      this.taskVersions.find({ where: { taskId: id }, order: { version: 'DESC' } }),
    ]);
    return {
      task,
      versions,
      updates: updates.map((u) => ({
        ...u,
        evidence: evidence.filter((e) => e.progressUpdateId === u.id),
        verifications: verifications.filter((v) => v.progressUpdateId === u.id),
      })),
    };
  }

  // ---- Draft and activation ----------------------------------------------

  private async getOrCreateSet(
    m: EntityManager,
    cycleId: string,
    employee: Employee,
    actor: AuthUser,
  ): Promise<EmployeeCycle> {
    const existing = await m.findOne(EmployeeCycle, {
      where: { cycleId, employeeId: employee.id },
      lock: { mode: 'pessimistic_write' },
    });
    if (existing) return existing;
    return m.save(
      m.create(EmployeeCycle, {
        cycleId,
        employeeId: employee.id,
        departmentId: employee.departmentId,
        designationId: employee.designationId,
        createdBy: actor.id,
        updatedBy: actor.id,
      }),
    );
  }

  /** Replaces the employee's draft task list. Totals need not be 100% yet. */
  async saveDraft(
    actor: AuthUser,
    cycleId: string,
    employeeId: string,
    inputs: TaskInputDto[],
  ) {
    const employee = await this.access.assertCanManage(actor, employeeId);
    const cycle = await this.cycles.get(cycleId);
    await this.cycles.assertAssignmentWindow(cycle, employeeId);
    const policy = await this.cycles.policyFor(cycle);
    const prepared = await this.prepare(inputs, cycle, policy);

    await this.dataSource.transaction(async (m) => {
      const ec = await this.getOrCreateSet(m, cycleId, employee, actor);
      if (ec.taskSetStatus === TaskSetStatus.ACTIVE) {
        throw new ConflictException(
          'This task set is already active. Submit a revision instead.',
        );
      }
      const existing = await m.find(Task, {
        where: { employeeCycleId: ec.id, origin: TaskOrigin.ASSIGNED },
      });
      const byId = new Map(existing.map((t) => [t.id, t]));
      const keep = new Set<string>();
      for (const p of prepared) {
        if (p.id) {
          if (!byId.has(p.id)) throw new BadRequestException('A task in this draft no longer exists. Reload and retry.');
          keep.add(p.id);
          await m.update(Task, p.id, { ...this.fields(p), updatedBy: actor.id });
        } else {
          await m.insert(Task, {
            ...this.fields(p),
            cycleId,
            employeeId,
            employeeCycleId: ec.id,
            departmentId: employee.departmentId,
            status: TaskStatus.DRAFT,
            assignedById: actor.id,
            createdBy: actor.id,
            updatedBy: actor.id,
          });
        }
      }
      // Drafts were never part of an evaluation, so removing them is safe.
      const removed = existing.filter((t) => !keep.has(t.id) && t.status === TaskStatus.DRAFT);
      if (removed.length) await m.delete(Task, removed.map((t) => t.id));
      await this.audit.log({
        actor,
        action: 'TASK_SET_DRAFT_SAVED',
        entityType: 'EmployeeCycle',
        entityId: ec.id,
        newValue: { tasks: prepared.length, weightageTotal: total(prepared).toNumber() },
        manager: m,
      });
    });
    return this.getTaskSet(actor, cycleId, employeeId);
  }

  /** Activates a draft set — blocked unless weightage is exactly 100% (AC-2). */
  async activate(actor: AuthUser, employeeCycleId: string) {
    const ec0 = await this.employeeCycles.findOne({ where: { id: employeeCycleId } });
    if (!ec0) throw new NotFoundException('Task set not found');
    const employee = await this.access.assertCanManage(actor, ec0.employeeId);
    const cycle = await this.cycles.get(ec0.cycleId);
    await this.cycles.assertAssignmentWindow(cycle, ec0.employeeId);
    const policy = await this.cycles.policyFor(cycle);

    const count = await this.dataSource.transaction(async (m) => {
      const ec = await m.findOneOrFail(EmployeeCycle, {
        where: { id: employeeCycleId },
        lock: { mode: 'pessimistic_write' },
      });
      if (ec.taskSetStatus === TaskSetStatus.ACTIVE) {
        throw new ConflictException('This task set is already active.');
      }
      const drafts = await m.find(Task, {
        where: {
          employeeCycleId,
          status: TaskStatus.DRAFT,
          origin: TaskOrigin.ASSIGNED,
        },
      });
      if (!drafts.length) throw new BadRequestException('Add at least one task before activating.');
      // Re-validate: the library or policy may have changed since drafting.
      await this.prepare(
        drafts.map((t) => ({ ...t, kpiId: t.kpiId, id: t.id })),
        cycle,
        policy,
        { existing: new Map() },
      );
      this.assertAssignedTotal(drafts, policy);

      for (const task of drafts) {
        task.status = TaskStatus.ASSIGNED;
        task.version = 1;
        task.updatedBy = actor.id;
        await m.save(task);
        await m.insert(TaskVersion, {
          taskId: task.id,
          version: 1,
          snapshot: definition(task),
          reason: 'Initial assignment',
          effectiveDate: today(),
          createdBy: actor.id,
        });
        await this.state.refresh(m, task.id);
      }
      await m.update(EmployeeCycle, employeeCycleId, {
        taskSetStatus: TaskSetStatus.ACTIVE,
        activatedAt: new Date(),
        activatedById: actor.id,
        updatedBy: actor.id,
      });
      await this.audit.log({
        actor,
        action: 'TASK_SET_ACTIVATED',
        entityType: 'EmployeeCycle',
        entityId: employeeCycleId,
        oldValue: { taskSetStatus: TaskSetStatus.DRAFT },
        newValue: {
          taskSetStatus: TaskSetStatus.ACTIVE,
          tasks: drafts.map((t) => ({ id: t.id, title: t.title, weightage: t.weightage, kpiId: t.kpiId, kpiVersion: t.kpiVersion })),
        },
        manager: m,
      });
      return drafts.length;
    });

    this.cache.invalidate(CACHE.reports.ns);
    await this.notifications.notify({
      userIds: await this.notifications.userIdsForEmployees([employee.id]),
      type: NotificationType.TASK_ASSIGNED,
      title: `${count} task(s) assigned for ${cycle.name}`,
      message: `${actor.displayName} assigned your tasks for this evaluation cycle. Submit your cumulative progress every week.`,
      link: '/my/tasks',
    });
    return this.getTaskSet(actor, ec0.cycleId, ec0.employeeId);
  }

  // ---- Revision of an active set (FR-4.8) --------------------------------

  async revise(actor: AuthUser, employeeCycleId: string, dto: ReviseDto) {
    const ec = await this.employeeCycles.findOne({ where: { id: employeeCycleId } });
    if (!ec) throw new NotFoundException('Task set not found');
    await this.access.assertCanManage(actor, ec.employeeId);
    this.state.assertNotLocked(ec);
    if (ec.taskSetStatus !== TaskSetStatus.ACTIVE) {
      throw new ConflictException('This task set is still a draft; edit it directly.');
    }
    const cycle = await this.cycles.get(ec.cycleId);
    if (![CycleStatus.OPEN, CycleStatus.UNDER_EVALUATION].includes(cycle.status)) {
      throw new ConflictException(`Tasks cannot change while the cycle is ${cycle.status}.`);
    }
    if (await this.changeRequests.findOne({ where: { employeeCycleId, status: RequestStatus.PENDING } })) {
      throw new ConflictException('A revision of this task set is already awaiting HR approval.');
    }
    const policy = await this.cycles.policyFor(cycle);
    const plan = await this.planRevision(this.dataSource.manager, ec, cycle, policy, dto.tasks);
    if (plan.added.length) await this.cycles.assertAssignmentWindow(cycle, ec.employeeId);

    const begun = await this.state.progressBegun(
      this.dataSource.manager,
      [...plan.changed.map((c) => c.task.id), ...plan.cancelled.map((t) => t.id)],
    );
    const needsApproval =
      policy.taskChangeNeedsHrApproval &&
      (plan.cancelled.some((t) => begun.has(t.id)) ||
        plan.changed.some(
          (c) => begun.has(c.task.id) && SCORE_AFFECTING.some((f) => f in c.patch),
        ));

    if (needsApproval) {
      const request = await this.changeRequests.save(
        this.changeRequests.create({
          employeeCycleId,
          payload: dto.tasks as unknown as Record<string, unknown>[],
          reason: dto.reason.trim(),
          effectiveDate: dto.effectiveDate,
          requestedById: actor.id,
          createdBy: actor.id,
          updatedBy: actor.id,
        }),
      );
      await this.audit.log({
        actor,
        action: 'TASK_REVISION_REQUESTED',
        entityType: 'EmployeeCycle',
        entityId: employeeCycleId,
        newValue: { requestId: request.id, tasks: dto.tasks },
        reason: dto.reason,
      });
      await this.notifications.notify({
        userIds: await this.notifications.userIdsByRole(Role.HR_ADMIN),
        type: NotificationType.CHANGE_REQUEST,
        title: 'Task revision needs HR approval',
        message: `${actor.displayName} changed weightage/target on tasks that already have progress.`,
        link: '/hr/requests',
      });
      return { outcome: 'PENDING_HR_APPROVAL' as const, requestId: request.id };
    }

    await this.dataSource.transaction((m) =>
      this.applyRevision(m, ec, cycle, policy, dto.tasks, dto.reason, dto.effectiveDate, actor),
    );
    await this.afterRevision(ec, cycle, actor);
    return { outcome: 'APPLIED' as const };
  }

  /** Works out what a revision changes and checks the result is still 100%. */
  private async planRevision(
    m: EntityManager,
    ec: EmployeeCycle,
    cycle: EvaluationCycle,
    policy: ScoringPolicy,
    inputs: TaskInputDto[],
  ) {
    const existing = await m.find(Task, {
      where: {
        employeeCycleId: ec.id,
        status: In(SCORED_TASK_STATUSES),
        origin: TaskOrigin.ASSIGNED,
      },
    });
    const byId = new Map(existing.map((t) => [t.id, t]));
    const prepared = await this.prepare(inputs, cycle, policy, { existing: byId });

    const changed: { task: Task; patch: Partial<TaskFields> }[] = [];
    const cancelled: Task[] = [];
    const added: Prepared[] = [];
    const result = new Map<string, { weightage: number }>(existing.map((t) => [t.id, t]));

    for (const p of prepared) {
      if (!p.id) {
        if (p.cancel) continue;
        added.push(p);
        continue;
      }
      const task = byId.get(p.id);
      if (!task) {
        throw new BadRequestException('A task in this revision is not part of the active set. Reload and retry.');
      }
      if (p.cancel) {
        if ([TaskStatus.COMPLETED, TaskStatus.CARRIED_FORWARD].includes(task.status)) {
          throw new ConflictException(`"${task.title}" is ${task.status} and cannot be cancelled.`);
        }
        cancelled.push(task);
        result.delete(task.id);
        continue;
      }
      const patch: Partial<TaskFields> = {};
      for (const f of EDITABLE) {
        if (task[f] !== p[f]) (patch as Record<string, unknown>)[f] = p[f];
      }
      if (Object.keys(patch).length) {
        changed.push({ task, patch });
        result.set(task.id, { weightage: p.weightage });
      }
    }

    if (!changed.length && !cancelled.length && !added.length) {
      throw new BadRequestException('This revision does not change anything.');
    }
    this.assertAssignedTotal([...result.values(), ...added], policy);
    return { changed, cancelled, added };
  }

  private async applyRevision(
    m: EntityManager,
    ec: EmployeeCycle,
    cycle: EvaluationCycle,
    policy: ScoringPolicy,
    inputs: TaskInputDto[],
    reason: string,
    effectiveDate: string,
    actor: AuthUser,
  ) {
    const locked = await m.findOneOrFail(EmployeeCycle, {
      where: { id: ec.id },
      lock: { mode: 'pessimistic_write' },
    });
    this.state.assertNotLocked(locked);
    const plan = await this.planRevision(m, ec, cycle, policy, inputs);
    const employee = await this.access.getEmployee(ec.employeeId);

    for (const { task, patch } of plan.changed) {
      const before = Object.fromEntries(
        Object.keys(patch).map((k) => [k, task[k as keyof Task]]),
      );
      Object.assign(task, patch, { version: task.version + 1, updatedBy: actor.id });
      await m.save(task);
      await m.insert(TaskVersion, {
        taskId: task.id,
        version: task.version,
        snapshot: definition(task),
        reason,
        effectiveDate,
        createdBy: actor.id,
      });
      await this.audit.log({
        actor,
        action: 'TASK_REVISED',
        entityType: 'Task',
        entityId: task.id,
        oldValue: before,
        newValue: { ...patch, version: task.version, effectiveDate },
        reason,
        manager: m,
      });
      await this.state.refresh(m, task.id);
    }
    for (const task of plan.cancelled) {
      await m.update(Task, task.id, {
        status: TaskStatus.CANCELLED,
        cancelReason: reason,
        version: task.version + 1,
        updatedBy: actor.id,
      });
      await m.insert(TaskVersion, {
        taskId: task.id,
        version: task.version + 1,
        snapshot: { ...definition(task), status: TaskStatus.CANCELLED },
        reason,
        effectiveDate,
        createdBy: actor.id,
      });
      await this.audit.log({
        actor,
        action: 'TASK_CANCELLED',
        entityType: 'Task',
        entityId: task.id,
        oldValue: { status: task.status, weightage: task.weightage },
        newValue: { status: TaskStatus.CANCELLED, effectiveDate },
        reason,
        manager: m,
      });
    }
    for (const p of plan.added) {
      const task = await m.save(
        m.create(Task, {
          ...this.fields(p),
          cycleId: ec.cycleId,
          employeeId: ec.employeeId,
          employeeCycleId: ec.id,
          departmentId: employee.departmentId,
          status: TaskStatus.ASSIGNED,
          version: 1,
          assignedById: actor.id,
          createdBy: actor.id,
          updatedBy: actor.id,
        }),
      );
      await m.insert(TaskVersion, {
        taskId: task.id,
        version: 1,
        snapshot: definition(task),
        reason,
        effectiveDate,
        createdBy: actor.id,
      });
      await this.audit.log({
        actor,
        action: 'TASK_ADDED',
        entityType: 'Task',
        entityId: task.id,
        newValue: { ...this.fields(p), effectiveDate },
        reason,
        manager: m,
      });
      await this.state.refresh(m, task.id);
    }
  }

  private async afterRevision(ec: EmployeeCycle, cycle: EvaluationCycle, actor: AuthUser) {
    this.cache.invalidate(CACHE.reports.ns);
    await this.notifications.notify({
      userIds: await this.notifications.userIdsForEmployees([ec.employeeId]),
      type: NotificationType.TASK_CHANGED,
      title: `Your tasks for ${cycle.name} were changed`,
      message: `${actor.displayName} revised your assigned tasks. Review the updated list.`,
      link: '/my/tasks',
    });
  }

  listChangeRequests(user: AuthUser, status?: RequestStatus) {
    return this.changeRequests.find({
      where: {
        ...(user.role === Role.HR_ADMIN ? {} : { requestedById: user.id }),
        ...(status ? { status } : {}),
      },
      relations: { employeeCycle: { employee: true, cycle: true } },
      order: { createdAt: 'DESC' },
    });
  }

  /** HR approves (applying the revision) or rejects a pending task revision. */
  async decideChangeRequest(actor: AuthUser, id: string, dto: DecideTaskChangeDto) {
    const req = await this.changeRequests.findOne({
      where: { id },
      relations: { employeeCycle: true },
    });
    if (!req) throw new NotFoundException('Request not found');
    if (req.status !== RequestStatus.PENDING) {
      throw new ConflictException('This request has already been decided.');
    }
    if (dto.decision === RequestStatus.REJECTED && !dto.comment?.trim()) {
      throw new BadRequestException('Give a reason when rejecting a revision.');
    }
    const ec = req.employeeCycle;
    const cycle = await this.cycles.get(ec.cycleId);
    const policy = await this.cycles.policyFor(cycle);
    const requester = { id: req.requestedById } as AuthUser;

    await this.dataSource.transaction(async (m) => {
      if (dto.decision === RequestStatus.APPROVED) {
        await this.applyRevision(
          m, ec, cycle, policy,
          req.payload as unknown as TaskInputDto[],
          `${req.reason} (HR approved)`,
          req.effectiveDate,
          actor,
        );
      }
      await m.update(TaskChangeRequest, id, {
        status: dto.decision,
        reviewedById: actor.id,
        reviewedAt: new Date(),
        reviewComment: dto.comment?.trim() ?? null,
        updatedBy: actor.id,
      });
      await this.audit.log({
        actor,
        action: `TASK_REVISION_${dto.decision}`,
        entityType: 'EmployeeCycle',
        entityId: ec.id,
        oldValue: { requestId: id, status: RequestStatus.PENDING },
        newValue: { status: dto.decision, comment: dto.comment },
        manager: m,
      });
    });

    if (dto.decision === RequestStatus.APPROVED) await this.afterRevision(ec, cycle, actor);
    await this.notifications.notify({
      userIds: [requester.id],
      type: NotificationType.CHANGE_REQUEST,
      title: `Task revision ${dto.decision.toLowerCase()} by HR`,
      message:
        dto.decision === RequestStatus.APPROVED
          ? 'HR approved your task revision and it has been applied.'
          : `HR rejected your task revision: ${dto.comment}`,
      link: '/manager/assign',
    });
    return { id, status: dto.decision };
  }

  // ---- Bulk assignment (FR-4.11) -----------------------------------------

  /**
   * Assigns the same task list to several employees. Each employee is
   * processed independently and must satisfy the 100% rule on their own.
   */
  async bulkAssign(actor: AuthUser, dto: BulkAssignDto) {
    const results: { employeeId: string; outcome: string; message?: string }[] = [];
    const inputs = dto.tasks.map(({ id: _id, cancel: _c, ...t }) => t as TaskInputDto);
    for (const employeeId of new Set(dto.employeeIds)) {
      try {
        const set = await this.saveDraft(actor, dto.cycleId, employeeId, inputs);
        if (dto.activate) {
          await this.activate(actor, set.employeeCycle!.id);
          results.push({ employeeId, outcome: 'ACTIVATED' });
        } else {
          results.push({ employeeId, outcome: 'DRAFT_SAVED' });
        }
      } catch (err) {
        const res = (err as { response?: { message?: string; details?: string[] }; message?: string });
        results.push({
          employeeId,
          outcome: 'FAILED',
          message: [res.response?.message ?? res.message, ...(res.response?.details ?? [])].join(' '),
        });
      }
    }
    return results;
  }

  // ---- Employee self-added "other" tasks ---------------------------------

  /** Caps the number of OTHER tasks per employee-cycle to keep splits sane. */
  private readonly OTHER_TASKS_LIMIT = 10;

  /**
   * Splits the HR-reserved `otherTasksShare` evenly across the employee's
   * live OTHER tasks, within the policy's rounding decimals. Any rounding
   * remainder is given to the earliest-created row so the total matches the
   * reserved share to the cent.
   */
  private async rebalanceOtherWeightages(
    m: EntityManager,
    employeeCycleId: string,
    policy: ScoringPolicy,
    actor: AuthUser,
  ) {
    const others = await m.find(Task, {
      where: {
        employeeCycleId,
        origin: TaskOrigin.OTHER,
        status: In([...SCORED_TASK_STATUSES, TaskStatus.DRAFT]),
      },
      order: { createdAt: 'ASC' },
    });
    if (!others.length) return;
    const share = new Decimal(policy.otherTasksShare);
    const decimals = Math.max(0, policy.roundingDecimals ?? 2);
    const each = share
      .div(others.length)
      .toDecimalPlaces(decimals, Decimal.ROUND_DOWN);
    const assigned = each.times(others.length);
    const remainder = share.minus(assigned);
    for (let i = 0; i < others.length; i++) {
      const task = others[i];
      const weightage = i === 0 ? each.plus(remainder) : each;
      const next = weightage.toNumber();
      if (next === task.weightage) continue;
      await m.update(Task, task.id, { weightage: next, updatedBy: actor.id });
    }
  }

  /**
   * Employee adds one of their "other" tasks under the HR-reserved share.
   * Lighter form than an assigned task: KPI, title/description, dates. The
   * weightage is auto-split evenly across every OTHER task they have in this
   * cycle, so adding one rebalances the others.
   */
  async addOtherTask(
    actor: AuthUser,
    cycleId: string,
    dto: AddOtherTaskDto,
  ) {
    if (!actor.employeeId) {
      throw new ForbiddenException('Your account is not linked to an employee record.');
    }
    const employee = await this.access.getEmployee(actor.employeeId);
    const cycle = await this.cycles.get(cycleId);
    const policy = await this.cycles.policyFor(cycle);
    if (policy.otherTasksShare <= 0) {
      throw new ConflictException(
        'HR has not reserved a share of the 100% pool for self-added tasks in this cycle.',
      );
    }
    if (cycle.status !== CycleStatus.OPEN) {
      throw new ConflictException(
        `Other tasks can only be added while the cycle is open (this cycle is ${cycle.status}).`,
      );
    }
    const lib = await this.library.all();
    const kpi = lib.kpis.find((k) => k.id === dto.kpiId);
    if (!kpi) throw new BadRequestException('The selected KPI does not exist in the HR library.');
    const kra = lib.kras.find((k) => k.id === kpi.kraId);
    if (!kpi.isActive || !kra?.isActive) {
      throw new BadRequestException(`KPI "${kpi.name}" is not active in the approved library.`);
    }
    if (kpi.measurementType !== MeasurementType.PERCENTAGE_HIGHER_BETTER) {
      throw new BadRequestException(
        `KPI "${kpi.name}" uses a measurement type with no HR-approved scoring formula.`,
      );
    }
    if (!isIsoDate(dto.startDate) || !isIsoDate(dto.dueDate)) {
      throw new BadRequestException('Start and due dates must be valid dates.');
    }
    if (dto.startDate > dto.dueDate) {
      throw new BadRequestException('The due date cannot be before the start date.');
    }
    if (dto.startDate > cycle.endDate) {
      throw new BadRequestException(`Must start on or before the cycle end date (${cycle.endDate}).`);
    }
    if (dto.dueDate < cycle.startDate) {
      throw new BadRequestException(`Must be due on or after the cycle start date (${cycle.startDate}).`);
    }

    const created = await this.dataSource.transaction(async (m) => {
      const ec = await m.findOne(EmployeeCycle, {
        where: { cycleId, employeeId: actor.employeeId! },
        lock: { mode: 'pessimistic_write' },
      });
      if (!ec) {
        throw new ConflictException(
          'Your task set for this cycle has not been created yet. Your manager assigns tasks first.',
        );
      }
      this.state.assertNotLocked(ec);
      if (ec.taskSetStatus !== TaskSetStatus.ACTIVE) {
        throw new ConflictException(
          'Your manager has not activated your assigned tasks yet, so other tasks cannot be added.',
        );
      }
      const existingOther = await m.count(Task, {
        where: {
          employeeCycleId: ec.id,
          origin: TaskOrigin.OTHER,
          status: In([...SCORED_TASK_STATUSES, TaskStatus.DRAFT]),
        },
      });
      if (existingOther >= this.OTHER_TASKS_LIMIT) {
        throw new BadRequestException(
          `You can add at most ${this.OTHER_TASKS_LIMIT} other tasks per cycle.`,
        );
      }
      const task = await m.save(
        m.create(Task, {
          cycleId,
          employeeId: actor.employeeId!,
          employeeCycleId: ec.id,
          departmentId: employee.departmentId,
          kraId: kpi.kraId,
          kpiId: kpi.id,
          kpiVersion: kpi.version,
          exceptionCategory: null,
          title: dto.title.trim(),
          description: dto.description?.trim() ?? '',
          startDate: dto.startDate,
          dueDate: dto.dueDate,
          marks: 0,
          weightage: 0,
          expectedOutcome: '',
          evidenceRequired: kpi.evidenceRequired,
          status: TaskStatus.ASSIGNED,
          origin: TaskOrigin.OTHER,
          version: 1,
          assignedById: actor.id,
          createdBy: actor.id,
          updatedBy: actor.id,
        }),
      );
      await this.rebalanceOtherWeightages(m, ec.id, policy, actor);
      const reloaded = await m.findOneOrFail(Task, { where: { id: task.id } });
      await m.insert(TaskVersion, {
        taskId: task.id,
        version: 1,
        snapshot: definition(reloaded),
        reason: 'Employee-added other task',
        effectiveDate: today(),
        createdBy: actor.id,
      });
      await this.audit.log({
        actor,
        action: 'OTHER_TASK_ADDED',
        entityType: 'Task',
        entityId: task.id,
        newValue: {
          title: reloaded.title,
          kpiId: reloaded.kpiId,
          weightage: reloaded.weightage,
          otherTasksShare: policy.otherTasksShare,
        },
        manager: m,
      });
      await this.state.refresh(m, task.id);
      return reloaded;
    });
    this.cache.invalidate(CACHE.reports.ns);
    return created;
  }

  /**
   * Employee removes one of their OTHER tasks before any progress has been
   * reported on it. The reserved share is re-split across any remaining OTHER
   * tasks of the cycle.
   */
  async removeOtherTask(actor: AuthUser, taskId: string) {
    if (!actor.employeeId) {
      throw new ForbiddenException('Your account is not linked to an employee record.');
    }
    const task = await this.tasks.findOne({
      where: { id: taskId },
      relations: { employeeCycle: true },
    });
    if (!task || task.employeeId !== actor.employeeId) {
      throw new NotFoundException('Task not found');
    }
    if (task.origin !== TaskOrigin.OTHER) {
      throw new ForbiddenException('Only your own "other" tasks can be removed here.');
    }
    this.state.assertNotLocked(task.employeeCycle);
    const cycle = await this.cycles.get(task.cycleId);
    if (cycle.status !== CycleStatus.OPEN) {
      throw new ConflictException(
        `Other tasks can only be removed while the cycle is open (this cycle is ${cycle.status}).`,
      );
    }
    const begun = await this.state.progressBegun(this.dataSource.manager, [task.id]);
    if (begun.has(task.id)) {
      throw new ConflictException(
        'This task already has reported progress and cannot be removed. Ask your manager to cancel it if needed.',
      );
    }
    const policy = await this.cycles.policyFor(cycle);
    await this.dataSource.transaction(async (m) => {
      await m.delete(TaskVersion, { taskId: task.id });
      await m.delete(Task, task.id);
      await this.rebalanceOtherWeightages(m, task.employeeCycleId, policy, actor);
      await this.audit.log({
        actor,
        action: 'OTHER_TASK_REMOVED',
        entityType: 'Task',
        entityId: task.id,
        oldValue: {
          title: task.title,
          kpiId: task.kpiId,
          weightage: task.weightage,
        },
        manager: m,
      });
    });
    this.cache.invalidate(CACHE.reports.ns);
    return { id: task.id };
  }

  // ---- Cross-cycle carry-forward (§5.4, AC-12) ---------------------------

  /**
   * Continues an unfinished task in a later cycle. The achievement locked in
   * the finalised source cycle becomes the new task's baseline, so the same
   * completed work is never scored twice.
   */
  async carryForward(actor: AuthUser, taskId: string, dto: CarryForwardDto) {
    const task = await this.tasks.findOne({
      where: { id: taskId },
      relations: { employeeCycle: true },
    });
    if (!task) throw new NotFoundException('Task not found');
    const employee = await this.access.assertCanManage(actor, task.employeeId);
    if (task.status === TaskStatus.CARRIED_FORWARD) {
      throw new ConflictException('This task has already been carried forward.');
    }
    if (task.employeeCycle.auditStatus !== AuditStatus.FINALISED) {
      throw new ConflictException(
        'A task can be carried forward only after HR has finalised its current cycle, so the scored achievement is locked.',
      );
    }
    const result = await this.dataSource.manager.findOne(KpiResult, {
      where: { employeeCycleId: task.employeeCycleId, isCurrent: true },
    });
    const snapshot = result
      ? await this.dataSource.manager.findOne(CycleSnapshot, { where: { resultId: result.id, taskId } })
      : null;
    if (!snapshot) {
      throw new ConflictException('No finalised snapshot exists for this task in its cycle.');
    }
    if (snapshot.cutoffAchievement >= 100) {
      throw new ConflictException('This task was already 100% complete at the cycle cut-off.');
    }

    const source = await this.cycles.get(task.cycleId);
    const target = await this.cycles.get(dto.targetCycleId);
    if (target.startDate <= source.endDate) {
      throw new BadRequestException('The target cycle must start after the current cycle ends.');
    }
    await this.cycles.assertAssignmentWindow(target, task.employeeId);
    const policy = await this.cycles.policyFor(target);
    let weightage = task.weightage;
    if (policy.carryForwardPolicy === CarryForwardPolicy.REASSIGN_WEIGHTAGE) {
      if (dto.weightage === undefined) {
        throw new BadRequestException(
          'HR policy requires a new weightage for carried-forward tasks. Enter the weightage for the next cycle.',
        );
      }
      weightage = dto.weightage;
    }
    if (weightage < policy.minTaskWeightage || weightage > policy.maxTaskWeightage) {
      throw new BadRequestException(
        `Weightage must be between ${policy.minTaskWeightage}% and ${policy.maxTaskWeightage}%.`,
      );
    }

    const created = await this.dataSource.transaction(async (m) => {
      const ec = await this.getOrCreateSet(m, target.id, employee, actor);
      if (ec.taskSetStatus === TaskSetStatus.ACTIVE) {
        throw new ConflictException(
          "The employee's task set in the target cycle is already active. Carry tasks forward before activating it.",
        );
      }
      const row = await m.save(
        m.create(Task, {
          cycleId: target.id,
          employeeId: task.employeeId,
          employeeCycleId: ec.id,
          departmentId: employee.departmentId,
          kraId: task.kraId,
          kpiId: task.kpiId,
          kpiVersion: task.kpiVersion,
          exceptionCategory: task.exceptionCategory,
          title: task.title,
          description: task.description,
          startDate: target.startDate,
          dueDate: task.dueDate >= target.startDate ? task.dueDate : target.endDate,
          marks: task.marks,
          weightage,
          expectedOutcome: task.expectedOutcome,
          evidenceRequired: task.evidenceRequired,
          status: TaskStatus.DRAFT,
          assignedById: actor.id,
          baselinePercent: snapshot.cutoffAchievement,
          latestVerifiedPercent: snapshot.cutoffAchievement,
          carriedFromTaskId: task.id,
          createdBy: actor.id,
          updatedBy: actor.id,
        }),
      );
      await m.update(Task, task.id, { status: TaskStatus.CARRIED_FORWARD, updatedBy: actor.id });
      await this.audit.log({
        actor,
        action: 'TASK_CARRIED_FORWARD',
        entityType: 'Task',
        entityId: task.id,
        oldValue: { status: task.status, cycleId: task.cycleId },
        newValue: {
          status: TaskStatus.CARRIED_FORWARD,
          newTaskId: row.id,
          targetCycleId: target.id,
          baselinePercent: snapshot.cutoffAchievement,
          weightage,
          carryForwardPolicy: policy.carryForwardPolicy,
        },
        manager: m,
      });
      return row;
    });
    this.cache.invalidate(CACHE.reports.ns);
    return created;
  }
}
