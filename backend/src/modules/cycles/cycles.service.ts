import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, In, Not, Repository } from 'typeorm';
import type { AuthUser } from '../../common/auth.js';
import { CACHE, CacheService } from '../../common/cache.service.js';
import {
  addDays,
  addMonths,
  diffDays,
  isIsoDate,
  submissionDeadline,
  today,
  weekEndOf,
  weekStartOf,
} from '../../common/dates.js';
import {
  CycleStatus,
  CycleType,
  EvaluationStatus,
  ExtensionType,
  NotificationType,
  Role,
  TaskSetStatus,
} from '../../common/enums.js';
import {
  CycleExtension,
  EmployeeCycle,
  EvaluationCycle,
  ScoringPolicy,
} from '../../entities/index.js';
import { AuditLogService, diff } from '../audit-log/audit-log.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import type {
  CopyCycleDto,
  CycleDto,
  ExtensionDto,
  PolicyDto,
  UpdateCycleDto,
} from './cycles.dto.js';

/** Validated lifecycle transitions (FR-3.3). */
const TRANSITIONS: Record<CycleStatus, CycleStatus[]> = {
  [CycleStatus.DRAFT]: [CycleStatus.OPEN],
  [CycleStatus.OPEN]: [CycleStatus.UNDER_EVALUATION],
  [CycleStatus.UNDER_EVALUATION]: [CycleStatus.FINALISED, CycleStatus.OPEN],
  [CycleStatus.FINALISED]: [CycleStatus.CLOSED, CycleStatus.UNDER_EVALUATION],
  [CycleStatus.CLOSED]: [],
};
/** Backward moves need a recorded reason. */
const NEEDS_REASON = new Set([
  `${CycleStatus.UNDER_EVALUATION}>${CycleStatus.OPEN}`,
  `${CycleStatus.FINALISED}>${CycleStatus.UNDER_EVALUATION}`,
]);

const DATE_FIELDS = [
  'startDate', 'endDate', 'assignmentDeadline', 'verificationDeadline',
  'auditDeadline', 'finalisationDate',
] as const;

export interface WeekWindow {
  open: boolean;
  late: boolean;
  deadline: string;
  reason?: string;
}

@Injectable()
export class CyclesService {
  constructor(
    @InjectRepository(EvaluationCycle)
    private readonly cycles: Repository<EvaluationCycle>,
    @InjectRepository(ScoringPolicy)
    private readonly policies: Repository<ScoringPolicy>,
    @InjectRepository(CycleExtension)
    private readonly extensions: Repository<CycleExtension>,
    @InjectRepository(EmployeeCycle)
    private readonly employeeCycles: Repository<EmployeeCycle>,
    private readonly dataSource: DataSource,
    private readonly cache: CacheService,
    private readonly audit: AuditLogService,
    private readonly notifications: NotificationsService,
  ) {}

  private invalidate() {
    this.cache.invalidate(CACHE.cycles.ns, CACHE.policy.ns, CACHE.reports.ns);
  }

  // ---- Scoring policy (HR-owned, versioned) ------------------------------

  listPolicies(): Promise<ScoringPolicy[]> {
    return this.cache.wrap(`${CACHE.policy.ns}:all`, CACHE.policy.ttl, () =>
      this.policies.find({ order: { version: 'DESC' } }),
    );
  }

  async currentPolicy(): Promise<ScoringPolicy> {
    const current = (await this.listPolicies()).find((p) => p.isCurrent);
    if (!current) {
      throw new ConflictException(
        'No scoring policy is configured. HR must define the scoring policy first.',
      );
    }
    return current;
  }

  async policyById(id: string): Promise<ScoringPolicy> {
    const policy = (await this.listPolicies()).find((p) => p.id === id);
    if (!policy) throw new NotFoundException('Scoring policy not found');
    return policy;
  }

  /** Publishes a new policy version; earlier versions are never modified. */
  async publishPolicy(actor: AuthUser, dto: PolicyDto): Promise<ScoringPolicy> {
    if (dto.minTaskWeightage > dto.maxTaskWeightage) {
      throw new BadRequestException(
        'Minimum task weightage cannot be greater than the maximum.',
      );
    }
    const previous = (await this.listPolicies()).find((p) => p.isCurrent);
    const policy = await this.dataSource.transaction(async (m) => {
      await m.update(ScoringPolicy, { isCurrent: true }, { isCurrent: false });
      const row = await m.save(
        m.create(ScoringPolicy, {
          ...dto,
          exceptionCategories: [...new Set(dto.exceptionCategories.map((c) => c.trim()).filter(Boolean))],
          maxMarksPerTask: dto.maxMarksPerTask ?? null,
          version: (previous?.version ?? 0) + 1,
          isCurrent: true,
          formulaVersion: 'WA-1.0',
          marksAffectScore: false,
          roundingDecimals: 1,
          createdBy: actor.id,
          updatedBy: actor.id,
        }),
      );
      await this.audit.log({
        actor,
        action: 'SCORING_POLICY_PUBLISHED',
        entityType: 'ScoringPolicy',
        entityId: row.id,
        oldValue: previous ?? null,
        newValue: row,
        reason: dto.changeReason,
        manager: m,
      });
      return row;
    });
    this.invalidate();
    return policy;
  }

  // ---- Cycles ------------------------------------------------------------

  list(): Promise<EvaluationCycle[]> {
    return this.cache.wrap(`${CACHE.cycles.ns}:all`, CACHE.cycles.ttl, () =>
      this.cycles.find({ order: { startDate: 'DESC' } }),
    );
  }

  /** Cycles visible to a role: drafts are an HR working area only. */
  async listFor(user: AuthUser): Promise<EvaluationCycle[]> {
    const all = await this.list();
    return user.role === Role.HR_ADMIN
      ? all
      : all.filter((c) => c.status !== CycleStatus.DRAFT);
  }

  async get(id: string): Promise<EvaluationCycle> {
    const cycle = (await this.list()).find((c) => c.id === id);
    if (!cycle) throw new NotFoundException('Evaluation cycle not found');
    return cycle;
  }

  async policyFor(cycle: EvaluationCycle): Promise<ScoringPolicy> {
    return this.policyById(cycle.policyId);
  }

  private validateDates(c: Pick<EvaluationCycle, (typeof DATE_FIELDS)[number] | 'type'>) {
    for (const f of DATE_FIELDS) {
      if (!isIsoDate(c[f])) throw new BadRequestException(`${f} is not a valid date.`);
    }
    if (c.startDate >= c.endDate) {
      throw new BadRequestException('The end date must be after the start date.');
    }
    const months = c.type === CycleType.THREE_MONTH ? 3 : 6;
    const expectedEnd = addDays(addMonths(c.startDate, months), -1);
    if (Math.abs(diffDays(expectedEnd, c.endDate)) > 10) {
      throw new BadRequestException(
        `A ${months}-month cycle starting ${c.startDate} should end around ${expectedEnd}. Adjust the dates or the cycle type.`,
      );
    }
    if (c.assignmentDeadline < c.startDate || c.assignmentDeadline > c.endDate) {
      throw new BadRequestException(
        'The task assignment deadline must fall within the cycle dates.',
      );
    }
    if (c.verificationDeadline < c.endDate) {
      throw new BadRequestException(
        'The manager verification deadline cannot be before the cycle end date.',
      );
    }
    if (c.auditDeadline < c.verificationDeadline) {
      throw new BadRequestException(
        'The HR audit deadline cannot be before the verification deadline.',
      );
    }
    if (c.finalisationDate < c.auditDeadline) {
      throw new BadRequestException(
        'The finalisation date cannot be before the HR audit deadline.',
      );
    }
  }

  async create(actor: AuthUser, dto: CycleDto, copiedFromId?: string) {
    this.validateDates(dto);
    const policy = await this.currentPolicy();
    const cycle = await this.cycles.save(
      this.cycles.create({
        ...dto,
        name: dto.name.trim(),
        status: CycleStatus.DRAFT,
        policyId: policy.id,
        copiedFromId: copiedFromId ?? null,
        createdBy: actor.id,
        updatedBy: actor.id,
      }),
    );
    this.invalidate();
    await this.audit.log({
      actor,
      action: copiedFromId ? 'CYCLE_COPIED' : 'CYCLE_CREATED',
      entityType: 'EvaluationCycle',
      entityId: cycle.id,
      newValue: { ...dto, policyVersion: policy.version, copiedFromId },
    });
    return cycle;
  }

  /**
   * Creates a new, independent cycle record from a prior cycle's settings
   * (FR-3.4). Deadlines keep their offsets from the cycle start/end dates.
   */
  async copy(actor: AuthUser, sourceId: string, dto: CopyCycleDto) {
    const src = await this.get(sourceId);
    return this.create(
      actor,
      {
        name: dto.name,
        type: src.type,
        startDate: dto.startDate,
        endDate: dto.endDate,
        weeklySubmissionDay: src.weeklySubmissionDay,
        assignmentDeadline: addDays(dto.startDate, diffDays(src.startDate, src.assignmentDeadline)),
        verificationDeadline: addDays(dto.endDate, diffDays(src.endDate, src.verificationDeadline)),
        auditDeadline: addDays(dto.endDate, diffDays(src.endDate, src.auditDeadline)),
        finalisationDate: addDays(dto.endDate, diffDays(src.endDate, src.finalisationDate)),
      },
      src.id,
    );
  }

  async update(actor: AuthUser, id: string, dto: UpdateCycleDto) {
    const cycle = await this.cycles.findOne({ where: { id } });
    if (!cycle) throw new NotFoundException('Evaluation cycle not found');
    if ([CycleStatus.FINALISED, CycleStatus.CLOSED].includes(cycle.status)) {
      throw new ConflictException(
        'A finalised or closed cycle is immutable. Create a new cycle instead.',
      );
    }
    const { reason, ...fields } = dto;
    const changes = diff(cycle, fields);
    if (!changes) return cycle;
    if (cycle.status !== CycleStatus.DRAFT) {
      if (!reason?.trim()) {
        throw new BadRequestException(
          'This cycle is already open: give a reason for changing its dates or deadlines.',
        );
      }
      if ('type' in changes.new || 'startDate' in changes.new) {
        throw new ConflictException(
          'The type and start date cannot change once a cycle has been opened.',
        );
      }
    }
    this.validateDates({ ...cycle, ...changes.new });
    await this.cycles.update(id, { ...changes.new, updatedBy: actor.id });
    this.invalidate();
    await this.audit.log({
      actor,
      action: 'CYCLE_UPDATED',
      entityType: 'EvaluationCycle',
      entityId: id,
      oldValue: changes.old,
      newValue: changes.new,
      reason,
    });
    return this.get(id);
  }

  /** Re-points an unfinalised cycle at the current scoring policy (FR-3.8). */
  async applyCurrentPolicy(actor: AuthUser, id: string, reason: string) {
    const cycle = await this.get(id);
    if ([CycleStatus.FINALISED, CycleStatus.CLOSED].includes(cycle.status)) {
      throw new ConflictException(
        'The scoring policy of a finalised or closed cycle cannot change.',
      );
    }
    const [from, to] = [await this.policyFor(cycle), await this.currentPolicy()];
    if (from.id === to.id) return cycle;
    await this.cycles.update(id, { policyId: to.id, updatedBy: actor.id });
    this.invalidate();
    await this.audit.log({
      actor,
      action: 'CYCLE_POLICY_CHANGED',
      entityType: 'EvaluationCycle',
      entityId: id,
      oldValue: { policyVersion: from.version },
      newValue: { policyVersion: to.version },
      reason,
    });
    return this.get(id);
  }

  async transition(actor: AuthUser, id: string, to: CycleStatus, reason?: string) {
    const cycle = await this.cycles.findOne({ where: { id } });
    if (!cycle) throw new NotFoundException('Evaluation cycle not found');
    const from = cycle.status;
    if (!TRANSITIONS[from].includes(to)) {
      throw new ConflictException(
        `A cycle cannot move from ${from} to ${to}. Allowed next states: ${TRANSITIONS[from].join(', ') || 'none'}.`,
      );
    }
    if (NEEDS_REASON.has(`${from}>${to}`) && !reason?.trim()) {
      throw new BadRequestException('Give a reason for moving this cycle back.');
    }

    if (to === CycleStatus.OPEN && from === CycleStatus.DRAFT) {
      const overlapping = (await this.list()).find(
        (c) =>
          c.id !== id &&
          c.type === cycle.type &&
          [CycleStatus.OPEN, CycleStatus.UNDER_EVALUATION].includes(c.status) &&
          c.startDate <= cycle.endDate &&
          c.endDate >= cycle.startDate,
      );
      if (overlapping) {
        throw new ConflictException(
          `This cycle overlaps "${overlapping.name}", which is still ${overlapping.status}. Finalise that cycle or change the dates.`,
        );
      }
    }

    if (to === CycleStatus.FINALISED) {
      const pending = await this.employeeCycles.count({
        where: {
          cycleId: id,
          taskSetStatus: TaskSetStatus.ACTIVE,
          evaluationStatus: EvaluationStatus.PENDING_EVALUATION,
        },
      });
      if (pending > 0) {
        throw new ConflictException(
          `${pending} employee evaluation(s) are still pending. Finalise them, or mark them Incomplete / Not Evaluated, before finalising the cycle.`,
        );
      }
    }

    await this.cycles.update(id, { status: to, updatedBy: actor.id });
    this.invalidate();
    await this.audit.log({
      actor,
      action: 'CYCLE_STATUS_CHANGED',
      entityType: 'EvaluationCycle',
      entityId: id,
      oldValue: { status: from },
      newValue: { status: to },
      reason,
    });

    if (to === CycleStatus.OPEN && from === CycleStatus.DRAFT) {
      await this.notifications.notify({
        userIds: await this.notifications.userIdsByRole(Role.MANAGER, Role.EMPLOYEE, Role.HR_ADMIN),
        type: NotificationType.CYCLE_OPENED,
        title: `Evaluation cycle opened: ${cycle.name}`,
        message: `The cycle runs ${cycle.startDate} to ${cycle.endDate}. Task assignment closes on ${cycle.assignmentDeadline}.`,
        link: '/dashboard',
      });
    }
    if (to === CycleStatus.UNDER_EVALUATION) {
      await this.notifications.notify({
        userIds: await this.notifications.userIdsByRole(Role.MANAGER, Role.HR_ADMIN),
        type: NotificationType.CYCLE_DEADLINE,
        title: `${cycle.name} is under evaluation`,
        message: `Managers: complete verification by ${cycle.verificationDeadline}. HR audit closes on ${cycle.auditDeadline}.`,
        link: '/dashboard',
      });
    }
    if (to === CycleStatus.FINALISED) {
      await this.notifications.notify({
        userIds: await this.notifications.userIdsByRole(Role.MANAGEMENT, Role.MANAGER, Role.HR_ADMIN),
        type: NotificationType.CYCLE_FINALISED,
        title: `${cycle.name} has been finalised`,
        message: 'Finalised KPI results are available in reports and dashboards.',
        link: '/reports',
      });
    }
    return this.get(id);
  }

  /** Releases finalised results to employees (OI-5). */
  async publishResults(actor: AuthUser, id: string) {
    const cycle = await this.get(id);
    if (![CycleStatus.FINALISED, CycleStatus.CLOSED].includes(cycle.status)) {
      throw new ConflictException('Only a finalised cycle can have its results published.');
    }
    if (cycle.resultsPublished) return cycle;
    await this.cycles.update(id, {
      resultsPublished: true,
      resultsPublishedAt: new Date(),
      updatedBy: actor.id,
    });
    this.invalidate();
    await this.audit.log({
      actor,
      action: 'RESULTS_PUBLISHED',
      entityType: 'EvaluationCycle',
      entityId: id,
    });
    const participants = await this.employeeCycles.find({
      where: { cycleId: id, evaluationStatus: Not(EvaluationStatus.PENDING_EVALUATION) },
      select: ['employeeId'],
    });
    await this.notifications.notify({
      userIds: await this.notifications.userIdsForEmployees(participants.map((p) => p.employeeId)),
      type: NotificationType.RESULT_PUBLISHED,
      title: `Your ${cycle.name} result is available`,
      message: 'HR has published the KPI results for this cycle.',
      link: '/my/results',
    });
    return this.get(id);
  }

  // ---- Extensions and windows (FR-3.5) -----------------------------------

  listExtensions(cycleId: string) {
    return this.extensions.find({ where: { cycleId }, order: { createdAt: 'DESC' } });
  }

  async createExtension(actor: AuthUser, cycleId: string, dto: ExtensionDto) {
    const cycle = await this.get(cycleId);
    if (![CycleStatus.OPEN, CycleStatus.UNDER_EVALUATION].includes(cycle.status)) {
      throw new ConflictException('Extensions apply only to an open or under-evaluation cycle.');
    }
    if (dto.validUntil < today()) {
      throw new BadRequestException('The extension must be valid until today or later.');
    }
    if (dto.weekStart && weekStartOf(dto.weekStart) !== dto.weekStart) {
      throw new BadRequestException('The reporting week must be given as its Monday date.');
    }
    const row = await this.extensions.save(
      this.extensions.create({
        cycleId,
        type: dto.type,
        employeeId: dto.employeeId ?? null,
        weekStart: dto.type === ExtensionType.SUBMISSION ? (dto.weekStart ?? null) : null,
        validUntil: dto.validUntil,
        reason: dto.reason.trim(),
        createdBy: actor.id,
        updatedBy: actor.id,
      }),
    );
    await this.audit.log({
      actor,
      action: 'CYCLE_EXTENSION_GRANTED',
      entityType: 'EvaluationCycle',
      entityId: cycleId,
      newValue: dto,
      reason: dto.reason,
    });
    return row;
  }

  private async hasExtension(
    cycleId: string,
    type: ExtensionType,
    employeeId: string,
    weekStart?: string,
  ): Promise<boolean> {
    const rows = await this.extensions.find({ where: { cycleId, type } });
    const now = today();
    return rows.some(
      (x) =>
        x.validUntil >= now &&
        (!x.employeeId || x.employeeId === employeeId) &&
        (!x.weekStart || !weekStart || x.weekStart === weekStart),
    );
  }

  /** New task assignments are allowed only inside the assignment window. */
  async assertAssignmentWindow(cycle: EvaluationCycle, employeeId: string) {
    if (cycle.status !== CycleStatus.OPEN) {
      throw new ConflictException(
        `Tasks can be assigned only while the cycle is OPEN (it is ${cycle.status}).`,
      );
    }
    if (today() <= cycle.assignmentDeadline) return;
    if (await this.hasExtension(cycle.id, ExtensionType.ASSIGNMENT, employeeId)) return;
    throw new ConflictException(
      `The task assignment deadline (${cycle.assignmentDeadline}) has passed. Ask HR for an extension.`,
    );
  }

  /**
   * Whether an employee may still submit the update for a reporting week:
   * on time until the weekly deadline, late within the grace period, and
   * afterwards only with an HR-authorised extension.
   */
  async weekWindow(
    cycle: EvaluationCycle,
    policy: ScoringPolicy,
    employeeId: string,
    weekStart: string,
  ): Promise<WeekWindow> {
    const deadline = submissionDeadline(weekStart, cycle.weeklySubmissionDay);
    const now = today();
    const closed = (reason: string): WeekWindow => ({ open: false, late: false, deadline, reason });

    if (cycle.status !== CycleStatus.OPEN) {
      return closed(`The cycle is ${cycle.status}; weekly submissions are closed.`);
    }
    if (weekStart > now) return closed('This reporting week has not started yet.');
    if (weekEndOf(weekStart) < cycle.startDate || weekStart > cycle.endDate) {
      return closed('This week is outside the evaluation cycle.');
    }
    if (now <= deadline) return { open: true, late: false, deadline };
    if (now <= addDays(deadline, policy.lateSubmissionGraceDays)) {
      return { open: true, late: true, deadline };
    }
    if (await this.hasExtension(cycle.id, ExtensionType.SUBMISSION, employeeId, weekStart)) {
      return { open: true, late: true, deadline };
    }
    return closed(
      `The submission deadline for this week (${deadline}) has passed. Ask HR for an extension.`,
    );
  }

  /** Cycles currently accepting work, newest first. */
  async activeCycles(): Promise<EvaluationCycle[]> {
    return (await this.list()).filter((c) =>
      [CycleStatus.OPEN, CycleStatus.UNDER_EVALUATION].includes(c.status),
    );
  }

  async openCycles(): Promise<EvaluationCycle[]> {
    return this.cycles.find({ where: { status: In([CycleStatus.OPEN]) } });
  }
}
