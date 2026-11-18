import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, type EntityManager, In, Repository } from 'typeorm';
import { AccessService } from '../../common/access.service.js';
import type { AuthUser } from '../../common/auth.js';
import { CACHE, CacheService } from '../../common/cache.service.js';
import {
  AuditStatus,
  CycleStatus,
  EvaluationStatus,
  HrAuditAction,
  MissingDataPolicy,
  NotificationType,
  SCORED_TASK_STATUSES,
  TaskSetStatus,
} from '../../common/enums.js';
import {
  AuditLog,
  AuditRecord,
  type ComplianceIssue,
  CycleSnapshot,
  EmployeeCycle,
  Evidence,
  KpiResult,
  ProgressUpdate,
  Task,
  type TaskScore,
  User,
  Verification,
} from '../../entities/index.js';
import { AuditLogService } from '../audit-log/audit-log.service.js';
import {
  calculateScore,
  FORMULA_VERSION,
  inputsHash,
  type ScoreInput,
} from '../calculation/engine.js';
import { CyclesService } from '../cycles/cycles.service.js';
import { LibraryService } from '../library/library.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import {
  checkCompliance,
  type ComplianceContext,
  cutoffUpdate,
  hasErrors,
} from './compliance.js';
import type { FinaliseDto, MarkDto } from './hr-audit.controller.js';

/**
 * HR audit, finalisation and the KPI calculation it triggers (SRS §3.7, §3.8).
 * Finalising locks the audited inputs, snapshots them and calculates the
 * score in one transaction, so a score can never exist without locked inputs.
 */
@Injectable()
export class HrAuditService {
  constructor(
    @InjectRepository(EmployeeCycle)
    private readonly employeeCycles: Repository<EmployeeCycle>,
    @InjectRepository(AuditRecord)
    private readonly records: Repository<AuditRecord>,
    @InjectRepository(KpiResult) private readonly results: Repository<KpiResult>,
    @InjectRepository(AuditLog) private readonly auditLogs: Repository<AuditLog>,
    private readonly dataSource: DataSource,
    private readonly access: AccessService,
    private readonly cycles: CyclesService,
    private readonly library: LibraryService,
    private readonly audit: AuditLogService,
    private readonly notifications: NotificationsService,
    private readonly cache: CacheService,
  ) {}

  private async context(m: EntityManager, ec: EmployeeCycle): Promise<ComplianceContext> {
    const cycle = await this.cycles.get(ec.cycleId);
    const policy = await this.cycles.policyFor(cycle);
    const tasks = await m.find(Task, {
      where: { employeeCycleId: ec.id },
      relations: { kpi: true, kra: true },
      order: { createdAt: 'ASC' },
    });
    const taskIds = tasks.map((t) => t.id);
    const updates = taskIds.length
      ? await m.find(ProgressUpdate, {
          where: { taskId: In(taskIds), isCurrent: true },
          order: { weekStart: 'ASC' },
        })
      : [];
    const verifications = taskIds.length
      ? await m.find(Verification, { where: { taskId: In(taskIds) }, order: { verifiedAt: 'ASC' } })
      : [];
    const evidence = updates.length
      ? await m.find(Evidence, {
          where: { progressUpdateId: In(updates.map((u) => u.id)) },
          select: ['id', 'progressUpdateId'],
        })
      : [];
    const user = await m.findOne(User, { where: { employeeId: ec.employeeId }, select: ['id'] });
    const lib = await this.library.all();
    return {
      employeeCycle: ec,
      cycle,
      policy,
      tasks,
      updates,
      verifications,
      updatesWithEvidence: new Set(evidence.map((e) => e.progressUpdateId)),
      kpis: new Map(lib.kpis.map((k) => [k.id, k])),
      employeeUserId: user?.id ?? null,
    };
  }

  private async load(id: string): Promise<EmployeeCycle> {
    const ec = await this.employeeCycles.findOne({ where: { id } });
    if (!ec) throw new NotFoundException('Employee evaluation not found');
    return ec;
  }

  // ---- Queue and detail --------------------------------------------------

  /** HR audit queue: every employee evaluation in a cycle with its flags. */
  async queue(cycleId: string, departmentId?: string, auditStatus?: AuditStatus) {
    await this.cycles.get(cycleId);
    const rows = await this.employeeCycles.find({
      where: {
        cycleId,
        ...(departmentId ? { departmentId } : {}),
        ...(auditStatus ? { auditStatus } : {}),
      },
      order: { createdAt: 'ASC' },
    });
    const employees = new Map((await this.access.allEmployees()).map((e) => [e.id, e]));
    const current = rows.length
      ? await this.results.find({
          where: { employeeCycleId: In(rows.map((r) => r.id)), isCurrent: true },
          select: ['id', 'employeeCycleId', 'overallScore', 'status', 'runNumber'],
        })
      : [];
    const resultByEc = new Map(current.map((r) => [r.employeeCycleId, r]));
    return rows.map((ec) => ({
      ...ec,
      employee: employees.get(ec.employeeId),
      errorCount: ec.complianceIssues.filter((i) => i.severity === 'ERROR').length,
      warningCount: ec.complianceIssues.filter((i) => i.severity === 'WARNING').length,
      result: resultByEc.get(ec.id) ?? null,
    }));
  }

  /**
   * Everything behind one employee's evaluation: tasks, weekly updates,
   * verification decisions, evidence references, live compliance result, HR
   * audit actions, results and the full audit trail (FR-7.1, FR-7.7).
   */
  async detail(id: string) {
    const ec = await this.load(id);
    const m = this.dataSource.manager;
    const ctx = await this.context(m, ec);
    const taskIds = ctx.tasks.map((t) => t.id);
    const allUpdates = taskIds.length
      ? await m.find(ProgressUpdate, {
          where: { taskId: In(taskIds) },
          order: { weekStart: 'ASC', version: 'ASC' },
        })
      : [];
    const updateIds = allUpdates.map((u) => u.id);
    const evidence = updateIds.length
      ? await m.find(Evidence, { where: { progressUpdateId: In(updateIds) } })
      : [];
    const results = await this.results.find({
      where: { employeeCycleId: id },
      order: { runNumber: 'DESC' },
    });
    const trail = await this.auditLogs
      .createQueryBuilder('a')
      .where("(a.entityType = 'EmployeeCycle' AND a.entityId = :id)", { id })
      .orWhere(taskIds.length ? "(a.entityType = 'Task' AND a.entityId IN (:...taskIds))" : '1=0', { taskIds })
      .orWhere(updateIds.length ? "(a.entityType = 'ProgressUpdate' AND a.entityId IN (:...updateIds))" : '1=0', { updateIds })
      .orderBy('a.id', 'ASC')
      .take(2000)
      .getMany();

    return {
      employeeCycle: ec,
      employee: await this.access.getEmployee(ec.employeeId),
      cycle: ctx.cycle,
      policy: ctx.policy,
      // Finalised evaluations show the locked compliance result, not a new one.
      issues: ec.auditStatus === AuditStatus.FINALISED ? ec.complianceIssues : checkCompliance(ctx),
      tasks: ctx.tasks.map((task) => ({
        ...task,
        cutoffAchievement: cutoffUpdate(task.id, ctx.updates, ctx.cycle.endDate)?.verifiedPercent ?? null,
        updates: allUpdates
          .filter((u) => u.taskId === task.id)
          .map((u) => ({
            ...u,
            evidence: evidence.filter((e) => e.progressUpdateId === u.id),
            verifications: ctx.verifications.filter((v) => v.progressUpdateId === u.id),
          })),
      })),
      auditRecords: await this.records.find({ where: { employeeCycleId: id }, order: { createdAt: 'ASC' } }),
      results,
      trail,
    };
  }

  // ---- Automated flagging (FR-7.3) ---------------------------------------

  /**
   * Re-runs compliance checks for every unfinalised evaluation in a cycle and
   * stores the outcome. Flags records with blocking issues; a record returned
   * to the manager comes back to HR once its issues are resolved. Idempotent.
   */
  async refreshCompliance(cycleId: string): Promise<{ checked: number; flagged: number }> {
    const rows = await this.employeeCycles.find({ where: { cycleId } });
    let flagged = 0;
    let checked = 0;
    for (const ec of rows) {
      if (ec.auditStatus === AuditStatus.FINALISED) continue;
      checked++;
      const issues = checkCompliance(await this.context(this.dataSource.manager, ec));
      const blocking = hasErrors(issues);
      let status = ec.auditStatus;
      if (blocking && [AuditStatus.PENDING, AuditStatus.REOPENED].includes(status)) {
        status = AuditStatus.FLAGGED;
      } else if (!blocking && [AuditStatus.FLAGGED, AuditStatus.RETURNED].includes(status)) {
        status = AuditStatus.PENDING;
      }
      if (blocking) flagged++;
      await this.employeeCycles.update(ec.id, {
        complianceIssues: issues,
        complianceCheckedAt: new Date(),
        auditStatus: status,
      });
      if (status !== ec.auditStatus) {
        await this.audit.log({
          actor: null,
          action: 'AUDIT_STATUS_AUTO_UPDATED',
          entityType: 'EmployeeCycle',
          entityId: ec.id,
          oldValue: { auditStatus: ec.auditStatus },
          newValue: { auditStatus: status, errors: issues.filter((i) => i.severity === 'ERROR').map((i) => i.code) },
        });
      }
    }
    this.cache.invalidate(CACHE.reports.ns);
    return { checked, flagged };
  }

  // ---- HR actions --------------------------------------------------------

  private async assertAuditable(ec: EmployeeCycle, allowOpen = false) {
    const cycle = await this.cycles.get(ec.cycleId);
    const allowed = allowOpen
      ? [CycleStatus.OPEN, CycleStatus.UNDER_EVALUATION]
      : [CycleStatus.UNDER_EVALUATION];
    if (!allowed.includes(cycle.status)) {
      throw new ConflictException(
        `This action requires the cycle to be ${allowed.join(' or ')} (it is ${cycle.status}).`,
      );
    }
    if (ec.auditStatus === AuditStatus.FINALISED) {
      throw new ConflictException({
        code: 'FINALISED_LOCKED',
        message: 'This evaluation is finalised and locked. Reopen it first, with a reason.',
      });
    }
    return cycle;
  }

  /** Returns a non-compliant record to the manager's correction queue. */
  async returnToManager(actor: AuthUser, id: string, comment: string, taskId?: string) {
    const ec = await this.load(id);
    const cycle = await this.assertAuditable(ec, true);
    const issues = checkCompliance(await this.context(this.dataSource.manager, ec));
    await this.dataSource.transaction(async (m) => {
      await m.update(EmployeeCycle, id, {
        auditStatus: AuditStatus.RETURNED,
        complianceIssues: issues,
        complianceCheckedAt: new Date(),
        hrComment: comment,
        updatedBy: actor.id,
      });
      await m.insert(AuditRecord, {
        employeeCycleId: id,
        taskId: taskId ?? null,
        action: HrAuditAction.RETURNED,
        complianceIssues: issues,
        comment,
        auditedById: actor.id,
        createdBy: actor.id,
      });
      await this.audit.log({
        actor,
        action: 'AUDIT_RETURNED_TO_MANAGER',
        entityType: 'EmployeeCycle',
        entityId: id,
        oldValue: { auditStatus: ec.auditStatus },
        newValue: { auditStatus: AuditStatus.RETURNED, taskId },
        reason: comment,
        manager: m,
      });
    });
    this.cache.invalidate(CACHE.reports.ns);
    const employee = await this.access.getEmployee(ec.employeeId);
    await this.notifications.notify({
      userIds: await this.notifications.userIdsForEmployees(
        await this.access.reviewerEmployeeIds(employee),
      ),
      type: NotificationType.AUDIT_RETURNED,
      title: `HR returned ${employee.fullName}'s evaluation`,
      message: `${cycle.name}: ${comment}`,
      link: '/manager/team',
    });
    return this.detail(id);
  }

  /**
   * Finalises one employee's audited data set: locks the inputs, snapshots
   * each task at the cycle cut-off and calculates the weighted score.
   */
  async finalise(actor: AuthUser, id: string, dto: FinaliseDto) {
    const ec = await this.load(id);
    const cycle = await this.assertAuditable(ec);

    const resultId = await this.dataSource.transaction(async (m) => {
      const locked = await m.findOneOrFail(EmployeeCycle, {
        where: { id },
        lock: { mode: 'pessimistic_write' },
      });
      if (locked.auditStatus === AuditStatus.FINALISED) {
        throw new ConflictException('This evaluation has already been finalised.');
      }
      const ctx = await this.context(m, locked);
      const zeroRules = new Map((dto.zeroRules ?? []).map((z) => [z.taskId, z.reason.trim()]));
      if (zeroRules.size && ctx.policy.missingDataPolicy !== MissingDataPolicy.ZERO_WITH_REASON) {
        throw new ConflictException(
          'The HR scoring policy does not allow scoring missing data as zero. Mark the evaluation Incomplete or Not Evaluated, or change the policy.',
        );
      }
      const issues = checkCompliance(ctx);
      // An explicit, reasoned zero rule settles "no verified progress" (§5.5).
      const blocking = issues.filter(
        (i) =>
          i.severity === 'ERROR' &&
          !(i.code === 'NO_VERIFIED_PROGRESS' && i.taskId && zeroRules.has(i.taskId)),
      );
      if (blocking.length) {
        throw new ConflictException({
          code: 'NOT_COMPLIANT',
          message:
            'This evaluation has unresolved compliance issues and cannot be finalised. Return it to the manager, or mark it Incomplete / Not Evaluated.',
          details: blocking.map((i) => i.message),
        });
      }

      const scored = ctx.tasks.filter((t) => SCORED_TASK_STATUSES.includes(t.status));
      const inputs: ScoreInput[] = [];
      const sources = new Map<string, string | null>();
      for (const task of scored) {
        const source = cutoffUpdate(task.id, ctx.updates, cycle.endDate);
        sources.set(task.id, source?.id ?? null);
        inputs.push({
          taskId: task.id,
          weightage: task.weightage,
          // No verified progress + zero rule → the baseline (scores zero).
          achievement: source?.verifiedPercent ?? task.baselinePercent,
          baseline: task.baselinePercent,
        });
      }
      const calc = calculateScore(inputs, ctx.policy.roundingDecimals);
      const lineById = new Map(calc.lines.map((l) => [l.taskId, l]));
      const taskScores: TaskScore[] = scored.map((task) => {
        const input = inputs.find((i) => i.taskId === task.id)!;
        const line = lineById.get(task.id)!;
        return {
          taskId: task.id,
          title: task.title,
          kraName: task.kra?.name ?? null,
          kpiName: task.kpi?.name ?? task.exceptionCategory,
          kpiVersion: task.kpiVersion,
          marks: task.marks,
          weightage: task.weightage,
          achievement: input.achievement,
          baseline: task.baselinePercent,
          scoredAchievement: line.scoredAchievement,
          weightedScore: line.weightedScore,
          ...(sources.get(task.id) === null && zeroRules.has(task.id)
            ? { zeroRuleReason: zeroRules.get(task.id) }
            : {}),
        };
      });

      const result = await this.storeResult(m, locked, {
        status: EvaluationStatus.FINALISED,
        overallScore: calc.overallScore,
        taskScores,
        policyVersion: ctx.policy.version,
        inputsHash: inputsHash(inputs, FORMULA_VERSION, ctx.policy.version),
        reason: dto.comment?.trim() || null,
        actor,
      });
      for (const task of scored) {
        const input = inputs.find((i) => i.taskId === task.id)!;
        const { cycle: _c, employee: _e, employeeCycle: _ec, kra: _kra, kpi: _kpi, ...definition } = task;
        await m.insert(CycleSnapshot, {
          resultId: result.id,
          cycleId: cycle.id,
          employeeId: locked.employeeId,
          taskId: task.id,
          taskVersion: task.version,
          policyVersion: ctx.policy.version,
          cutoffDate: cycle.endDate,
          cutoffAchievement: input.achievement,
          baselinePercent: task.baselinePercent,
          sourceUpdateId: sources.get(task.id) ?? null,
          taskSnapshot: definition,
          createdBy: actor.id,
        });
      }

      await m.update(EmployeeCycle, id, {
        auditStatus: AuditStatus.FINALISED,
        evaluationStatus: EvaluationStatus.FINALISED,
        complianceIssues: issues,
        complianceCheckedAt: new Date(),
        finalisedAt: new Date(),
        finalisedById: actor.id,
        hrComment: dto.comment?.trim() || null,
        updatedBy: actor.id,
      });
      await m.insert(AuditRecord, {
        employeeCycleId: id,
        action: HrAuditAction.FINALISED,
        complianceIssues: issues,
        comment: dto.comment?.trim() || null,
        auditedById: actor.id,
        createdBy: actor.id,
      });
      await this.audit.log({
        actor,
        action: 'EVALUATION_FINALISED',
        entityType: 'EmployeeCycle',
        entityId: id,
        oldValue: { auditStatus: locked.auditStatus, evaluationStatus: locked.evaluationStatus },
        newValue: {
          auditStatus: AuditStatus.FINALISED,
          resultId: result.id,
          zeroRules: [...zeroRules].map(([taskId, reason]) => ({ taskId, reason })),
        },
        reason: dto.comment,
        manager: m,
      });
      // The calculation itself is an action of the System actor (UC-6).
      await this.audit.log({
        actor: null,
        action: result.runNumber > 1 ? 'KPI_RECALCULATED' : 'KPI_CALCULATED',
        entityType: 'EmployeeCycle',
        entityId: id,
        newValue: {
          resultId: result.id,
          runNumber: result.runNumber,
          overallScore: calc.overallScore,
          formulaVersion: FORMULA_VERSION,
          policyVersion: ctx.policy.version,
          inputsHash: result.inputsHash,
        },
        manager: m,
      });
      return result.id;
    });

    this.cache.invalidate(CACHE.reports.ns);
    return { resultId, ...(await this.detail(id)) };
  }

  private async storeResult(
    m: EntityManager,
    ec: EmployeeCycle,
    data: {
      status: EvaluationStatus;
      overallScore: number | null;
      taskScores: TaskScore[];
      policyVersion: number;
      inputsHash: string;
      reason: string | null;
      actor: AuthUser;
    },
  ): Promise<KpiResult> {
    const previous = await m.findOne(KpiResult, {
      where: { employeeCycleId: ec.id },
      order: { runNumber: 'DESC' },
    });
    await m.update(KpiResult, { employeeCycleId: ec.id, isCurrent: true }, { isCurrent: false });
    return m.save(
      m.create(KpiResult, {
        cycleId: ec.cycleId,
        employeeId: ec.employeeId,
        employeeCycleId: ec.id,
        departmentId: ec.departmentId,
        status: data.status,
        overallScore: data.overallScore,
        taskScores: data.taskScores,
        formulaVersion: FORMULA_VERSION,
        policyVersion: data.policyVersion,
        inputsHash: data.inputsHash,
        runNumber: (previous?.runNumber ?? 0) + 1,
        isCurrent: true,
        reason: data.reason,
        createdBy: data.actor.id,
      }),
    );
  }

  /**
   * Records that an employee cannot be fairly scored this cycle, instead of
   * producing a misleading zero (FR-7.6, §5.5).
   */
  async mark(actor: AuthUser, id: string, dto: MarkDto) {
    const ec = await this.load(id);
    await this.assertAuditable(ec);
    await this.dataSource.transaction(async (m) => {
      const locked = await m.findOneOrFail(EmployeeCycle, {
        where: { id },
        lock: { mode: 'pessimistic_write' },
      });
      const ctx = await this.context(m, locked);
      const issues = checkCompliance(ctx);
      const result = await this.storeResult(m, locked, {
        status: dto.status,
        overallScore: null,
        taskScores: [],
        policyVersion: ctx.policy.version,
        inputsHash: inputsHash([], FORMULA_VERSION, ctx.policy.version),
        reason: dto.reason.trim(),
        actor,
      });
      await m.update(EmployeeCycle, id, {
        auditStatus: AuditStatus.FINALISED,
        evaluationStatus: dto.status,
        complianceIssues: issues,
        complianceCheckedAt: new Date(),
        finalisedAt: new Date(),
        finalisedById: actor.id,
        hrComment: dto.reason.trim(),
        updatedBy: actor.id,
      });
      await m.insert(AuditRecord, {
        employeeCycleId: id,
        action:
          dto.status === EvaluationStatus.INCOMPLETE
            ? HrAuditAction.MARKED_INCOMPLETE
            : HrAuditAction.MARKED_NOT_EVALUATED,
        complianceIssues: issues,
        comment: dto.reason.trim(),
        auditedById: actor.id,
        createdBy: actor.id,
      });
      await this.audit.log({
        actor,
        action: `EVALUATION_MARKED_${dto.status}`,
        entityType: 'EmployeeCycle',
        entityId: id,
        oldValue: { evaluationStatus: locked.evaluationStatus },
        newValue: { evaluationStatus: dto.status, resultId: result.id },
        reason: dto.reason,
        manager: m,
      });
    });
    this.cache.invalidate(CACHE.reports.ns);
    return this.detail(id);
  }

  /**
   * Reopens finalised data for correction (FR-7.5, AC-7). The previous result
   * is kept as a superseded run; re-finalising calculates a new run.
   */
  async reopen(actor: AuthUser, id: string, reason: string) {
    const ec = await this.load(id);
    if (ec.auditStatus !== AuditStatus.FINALISED) {
      throw new ConflictException('Only a finalised evaluation can be reopened.');
    }
    const cycle = await this.cycles.get(ec.cycleId);
    if (cycle.status !== CycleStatus.UNDER_EVALUATION) {
      throw new ConflictException(
        cycle.status === CycleStatus.FINALISED
          ? 'The cycle itself is finalised. Move the cycle back to Under Evaluation (with a reason) before reopening an evaluation.'
          : `Evaluations cannot be reopened while the cycle is ${cycle.status}.`,
      );
    }
    await this.dataSource.transaction(async (m) => {
      const current = await m.findOne(KpiResult, { where: { employeeCycleId: id, isCurrent: true } });
      await m.update(KpiResult, { employeeCycleId: id, isCurrent: true }, { isCurrent: false });
      await m.update(EmployeeCycle, id, {
        auditStatus: AuditStatus.REOPENED,
        evaluationStatus: EvaluationStatus.PENDING_EVALUATION,
        finalisedAt: null,
        finalisedById: null,
        updatedBy: actor.id,
      });
      await m.insert(AuditRecord, {
        employeeCycleId: id,
        action: HrAuditAction.REOPENED,
        comment: reason,
        auditedById: actor.id,
        createdBy: actor.id,
      });
      await this.audit.log({
        actor,
        action: 'EVALUATION_REOPENED',
        entityType: 'EmployeeCycle',
        entityId: id,
        oldValue: {
          auditStatus: AuditStatus.FINALISED,
          evaluationStatus: ec.evaluationStatus,
          resultId: current?.id ?? null,
          overallScore: current?.overallScore ?? null,
        },
        newValue: { auditStatus: AuditStatus.REOPENED, evaluationStatus: EvaluationStatus.PENDING_EVALUATION },
        reason,
        manager: m,
      });
    });
    this.cache.invalidate(CACHE.reports.ns);
    return this.detail(id);
  }

  /** Daily job: keep flags current for every cycle under evaluation. */
  async refreshAllUnderEvaluation(): Promise<number> {
    let flagged = 0;
    for (const cycle of await this.cycles.activeCycles()) {
      if (cycle.status !== CycleStatus.UNDER_EVALUATION) continue;
      flagged += (await this.refreshCompliance(cycle.id)).flagged;
    }
    return flagged;
  }

  /** Count of evaluations awaiting HR action, for dashboards and reminders. */
  pendingCount(cycleId: string): Promise<number> {
    return this.employeeCycles.count({
      where: {
        cycleId,
        taskSetStatus: TaskSetStatus.ACTIVE,
        evaluationStatus: EvaluationStatus.PENDING_EVALUATION,
      },
    });
  }
}

export type { ComplianceIssue };
