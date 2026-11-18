import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { type FindOptionsWhere, In, Repository } from 'typeorm';
import { AccessService } from '../../common/access.service.js';
import type { AuthUser } from '../../common/auth.js';
import {
  CycleStatus,
  type DecisionType,
  EvaluationStatus,
  Role,
} from '../../common/enums.js';
import {
  CycleSnapshot,
  type EvaluationCycle,
  KpiResult,
  ManagementDecision,
  User,
} from '../../entities/index.js';
import { AuditLogService } from '../audit-log/audit-log.service.js';
import { CyclesService } from '../cycles/cycles.service.js';

export interface ResultRow {
  id: string;
  cycleId: string;
  cycleName: string;
  cycleType: string;
  cycleStartDate: string;
  employeeId: string;
  employeeCode: string;
  employeeName: string;
  designation: string;
  departmentId: string;
  departmentName: string;
  status: EvaluationStatus;
  overallScore: number | null;
  runNumber: number;
  formulaVersion: string;
  policyVersion: number;
  calculatedAt: Date;
  reason: string | null;
  taskScores: KpiResult['taskScores'];
}

export interface ResultFilter {
  cycleId?: string;
  departmentId?: string;
  employeeId?: string;
}

/**
 * Read access to calculated KPI results, with the visibility rules of OI-5:
 *  - HR sees every result as soon as it is calculated;
 *  - Management and Managers see results only for finalised cycles
 *    (a non-finalised cycle never shows a final score — UC-7);
 *  - Employees see only their own, after HR publishes them.
 */
@Injectable()
export class ResultsService {
  constructor(
    @InjectRepository(KpiResult) private readonly results: Repository<KpiResult>,
    @InjectRepository(CycleSnapshot)
    private readonly snapshots: Repository<CycleSnapshot>,
    @InjectRepository(ManagementDecision)
    private readonly decisions: Repository<ManagementDecision>,
    @InjectRepository(User) private readonly users: Repository<User>,
    private readonly access: AccessService,
    private readonly cycles: CyclesService,
    private readonly audit: AuditLogService,
  ) {}

  private async canSee(
    user: AuthUser,
    cycle: EvaluationCycle,
    employeeId: string,
  ): Promise<boolean> {
    if (user.role === Role.HR_ADMIN) return true;
    if (user.role === Role.SUPER_ADMIN) return false;
    if (![CycleStatus.FINALISED, CycleStatus.CLOSED].includes(cycle.status)) {
      return false;
    }
    if (user.employeeId === employeeId) {
      // Own result (employees and managers alike): only once released.
      const policy = await this.cycles.policyFor(cycle);
      return cycle.resultsPublished && policy.employeeCanViewResults;
    }
    return user.role === Role.MANAGEMENT || user.role === Role.MANAGER;
  }

  async list(user: AuthUser, filter: ResultFilter = {}): Promise<ResultRow[]> {
    const scope = await this.access.reportScope(user);
    if (!scope.all && !scope.employeeIds.length) return [];

    const where: FindOptionsWhere<KpiResult> = { isCurrent: true };
    if (filter.cycleId) where.cycleId = filter.cycleId;
    if (filter.departmentId) where.departmentId = filter.departmentId;
    if (filter.employeeId) {
      if (!scope.all && !scope.employeeIds.includes(filter.employeeId)) return [];
      where.employeeId = filter.employeeId;
    } else if (!scope.all) {
      where.employeeId = In(scope.employeeIds);
    }
    const rows = await this.results.find({ where });

    const cycles = new Map((await this.cycles.list()).map((c) => [c.id, c]));
    const employees = new Map((await this.access.allEmployees()).map((e) => [e.id, e]));
    const departments = await this.access.departmentNames();
    const out: ResultRow[] = [];
    for (const r of rows) {
      const cycle = cycles.get(r.cycleId);
      const employee = employees.get(r.employeeId);
      if (!cycle || !employee || !(await this.canSee(user, cycle, r.employeeId))) continue;
      out.push({
        id: r.id,
        cycleId: r.cycleId,
        cycleName: cycle.name,
        cycleType: cycle.type,
        cycleStartDate: cycle.startDate,
        employeeId: r.employeeId,
        employeeCode: employee.employeeCode,
        employeeName: employee.fullName,
        designation: employee.designation?.title ?? '',
        departmentId: r.departmentId,
        // Department at evaluation time, which may differ from today's.
        departmentName: departments.get(r.departmentId) ?? '',
        status: r.status,
        overallScore: r.overallScore,
        runNumber: r.runNumber,
        formulaVersion: r.formulaVersion,
        policyVersion: r.policyVersion,
        calculatedAt: r.calculatedAt,
        reason: r.reason,
        taskScores: r.taskScores,
      });
    }
    return out.sort(
      (a, b) =>
        b.cycleStartDate.localeCompare(a.cycleStartDate) ||
        a.employeeName.localeCompare(b.employeeName),
    );
  }

  /** The caller's own results across cycles (released ones only). */
  async mine(user: AuthUser): Promise<ResultRow[]> {
    if (!user.employeeId) return [];
    const all = await this.list(user, { employeeId: user.employeeId });
    return all.filter((r) => r.employeeId === user.employeeId);
  }

  async detail(user: AuthUser, id: string) {
    const result = await this.results.findOne({ where: { id } });
    if (!result) throw new NotFoundException('Result not found');
    const cycle = await this.cycles.get(result.cycleId);
    const scope = await this.access.reportScope(user);
    const inScope = scope.all || scope.employeeIds.includes(result.employeeId);
    // Superseded runs are part of the HR audit record only.
    const allowed =
      inScope &&
      (result.isCurrent || user.role === Role.HR_ADMIN) &&
      (await this.canSee(user, cycle, result.employeeId));
    if (!allowed) throw new NotFoundException('Result not found');

    const privileged = [Role.HR_ADMIN, Role.MANAGEMENT].includes(user.role);
    const decisions = privileged
      ? await this.decisions.find({ where: { resultId: id }, order: { decidedAt: 'DESC' } })
      : [];
    const deciders = decisions.length
      ? await this.users.find({
          where: { id: In(decisions.map((d) => d.decidedById)) },
          select: ['id', 'displayName'],
        })
      : [];
    const policy = await this.cycles.policyFor(cycle);
    return {
      result,
      cycle,
      employee: await this.access.getEmployee(result.employeeId),
      method: {
        formulaVersion: result.formulaVersion,
        policyVersion: result.policyVersion,
        description:
          'Task score = weightage × verified achievement ÷ 100; overall score = sum of task scores, rounded to 1 decimal place. Marks are informational.',
        departmentAggregation: policy.departmentAggregation,
      },
      snapshots:
        user.role === Role.HR_ADMIN
          ? await this.snapshots.find({ where: { resultId: id } })
          : [],
      history:
        user.role === Role.HR_ADMIN
          ? await this.results.find({
              where: { employeeCycleId: result.employeeCycleId },
              order: { runNumber: 'DESC' },
              select: ['id', 'runNumber', 'status', 'overallScore', 'isCurrent', 'calculatedAt', 'reason'],
            })
          : [],
      decisions: decisions.map((d) => ({
        ...d,
        decidedByName: deciders.find((u) => u.id === d.decidedById)?.displayName ?? '',
      })),
    };
  }

  /**
   * Management records a decision against a result. Decisions are stored
   * separately and never change the score or its inputs (BR-7, FR-9.4).
   */
  async addDecision(
    user: AuthUser,
    resultId: string,
    decisionType: DecisionType,
    note: string,
  ) {
    if (user.role !== Role.MANAGEMENT) throw new ForbiddenException();
    const result = await this.results.findOne({ where: { id: resultId } });
    if (!result?.isCurrent) throw new NotFoundException('Result not found');
    const cycle = await this.cycles.get(result.cycleId);
    if (![CycleStatus.FINALISED, CycleStatus.CLOSED].includes(cycle.status)) {
      throw new ConflictException('Decisions can be recorded only against finalised results.');
    }
    const row = await this.decisions.save(
      this.decisions.create({
        resultId,
        decisionType,
        note: note.trim(),
        decidedById: user.id,
        createdBy: user.id,
        updatedBy: user.id,
      }),
    );
    await this.audit.log({
      actor: user,
      action: 'MANAGEMENT_DECISION_RECORDED',
      entityType: 'KpiResult',
      entityId: resultId,
      newValue: { decisionId: row.id, decisionType, note: note.trim() },
    });
    return row;
  }

  /** Decision log across results, for Management and HR. */
  async listDecisions(user: AuthUser, cycleId?: string) {
    const visible = await this.list(user, { cycleId });
    if (!visible.length) return [];
    const byId = new Map(visible.map((r) => [r.id, r]));
    const rows = await this.decisions.find({
      where: { resultId: In([...byId.keys()]) },
      order: { decidedAt: 'DESC' },
    });
    const deciders = rows.length
      ? await this.users.find({
          where: { id: In(rows.map((d) => d.decidedById)) },
          select: ['id', 'displayName'],
        })
      : [];
    return rows.map((d) => {
      const r = byId.get(d.resultId)!;
      return {
        ...d,
        decidedByName: deciders.find((u) => u.id === d.decidedById)?.displayName ?? '',
        employeeName: r.employeeName,
        departmentName: r.departmentName,
        cycleName: r.cycleName,
        overallScore: r.overallScore,
      };
    });
  }
}
