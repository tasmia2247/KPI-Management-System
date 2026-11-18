import {
  Check,
  Column,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  type Relation,
} from 'typeorm';
import {
  DecisionType,
  EvaluationStatus,
  HrAuditAction,
} from '../common/enums.js';
import { BaseEntity, numeric } from './base.js';
import {
  type ComplianceIssue,
  EmployeeCycle,
  EvaluationCycle,
} from './cycle.entities.js';
import { Employee } from './org.entities.js';

/** HR audit actions on an employee's cycle (FR-7.x). Append-only. */
@Entity('audit_records')
export class AuditRecord extends BaseEntity {
  @Index()
  @Column({ type: 'uuid' })
  employeeCycleId: string;

  @ManyToOne(() => EmployeeCycle, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'employee_cycle_id' })
  employeeCycle: Relation<EmployeeCycle>;

  @Column({ type: 'uuid', nullable: true })
  taskId: string | null;

  @Column({ type: 'varchar', length: 30 })
  action: HrAuditAction;

  @Column({ type: 'jsonb', default: '[]' })
  complianceIssues: ComplianceIssue[];

  @Column({ type: 'text', nullable: true })
  comment: string | null;

  @Column({ type: 'uuid' })
  auditedById: string;
}

export interface TaskScore {
  taskId: string;
  title: string;
  kraName: string | null;
  kpiName: string | null;
  kpiVersion: number | null;
  marks: number;
  weightage: number;
  /** Latest verified cumulative achievement at the cycle cut-off. */
  achievement: number;
  /** Achievement already scored in an earlier cycle (cross-cycle tasks). */
  baseline: number;
  /** Achievement attributable to this cycle, used in the formula. */
  scoredAchievement: number;
  weightedScore: number;
  /** Set when HR explicitly applied the zero-achievement rule (§5.5). */
  zeroRuleReason?: string;
}

/**
 * Locked inputs of a finalised evaluation: one row per task, taken at the
 * cycle cut-off. Later progress never rewrites these rows (§5.4, AC-12).
 */
@Check('chk_snapshot_achievement', 'cutoff_achievement BETWEEN 0 AND 100')
@Entity('cycle_snapshots')
export class CycleSnapshot extends BaseEntity {
  @Index()
  @Column({ type: 'uuid' })
  resultId: string;

  @Column({ type: 'uuid' })
  cycleId: string;

  @Column({ type: 'uuid' })
  employeeId: string;

  @Index()
  @Column({ type: 'uuid' })
  taskId: string;

  @Column({ type: 'int' })
  taskVersion: number;

  @Column({ type: 'int' })
  policyVersion: number;

  @Column({ type: 'date' })
  cutoffDate: string;

  @Column({ type: 'numeric', precision: 5, scale: 2, transformer: numeric })
  cutoffAchievement: number;

  @Column({ type: 'numeric', precision: 5, scale: 2, transformer: numeric })
  baselinePercent: number;

  /** Id of the progress update the achievement was taken from, if any. */
  @Column({ type: 'uuid', nullable: true })
  sourceUpdateId: string | null;

  @Column({ type: 'jsonb' })
  taskSnapshot: object;
}

/**
 * A calculated KPI result. Recalculation after an HR reopen inserts a new run
 * and supersedes the previous one, so every past score stays on record.
 */
@Check('chk_result_score', 'overall_score IS NULL OR overall_score BETWEEN 0 AND 100')
@Check('chk_result_score_status', "(status = 'FINALISED') = (overall_score IS NOT NULL)")
@Entity('kpi_results')
@Index(['cycleId', 'employeeId'], { unique: true, where: 'is_current' })
export class KpiResult extends BaseEntity {
  @Column({ type: 'uuid' })
  cycleId: string;

  @ManyToOne(() => EvaluationCycle, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'cycle_id' })
  cycle: Relation<EvaluationCycle>;

  @Index()
  @Column({ type: 'uuid' })
  employeeId: string;

  @ManyToOne(() => Employee, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'employee_id' })
  employee: Relation<Employee>;

  @Column({ type: 'uuid' })
  employeeCycleId: string;

  @Index()
  @Column({ type: 'uuid' })
  departmentId: string;

  /** FINALISED, INCOMPLETE or NOT_EVALUATED (FR-8.6). */
  @Column({ type: 'varchar', length: 30 })
  status: EvaluationStatus;

  /** Null unless status is FINALISED — never a misleading zero (FR-7.6). */
  @Column({
    type: 'numeric',
    precision: 5,
    scale: 1,
    transformer: numeric,
    nullable: true,
  })
  overallScore: number | null;

  @Column({ type: 'jsonb', default: '[]' })
  taskScores: TaskScore[];

  @Column({ type: 'varchar', length: 20 })
  formulaVersion: string;

  @Column({ type: 'int' })
  policyVersion: number;

  /** SHA-256 of the canonical inputs, for reproducibility checks (NFR-13). */
  @Column({ type: 'varchar', length: 64 })
  inputsHash: string;

  @Column({ type: 'int', default: 1 })
  runNumber: number;

  @Column({ type: 'boolean', default: true })
  isCurrent: boolean;

  @Column({ type: 'timestamptz', default: () => 'now()' })
  calculatedAt: Date;

  @Column({ type: 'text', nullable: true })
  reason: string | null;
}

/** Management decision recorded against a result; never alters it (BR-7). */
@Entity('management_decisions')
export class ManagementDecision extends BaseEntity {
  @Index()
  @Column({ type: 'uuid' })
  resultId: string;

  @ManyToOne(() => KpiResult, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'result_id' })
  result: Relation<KpiResult>;

  @Column({ type: 'varchar', length: 30 })
  decisionType: DecisionType;

  @Column({ type: 'text' })
  note: string;

  @Column({ type: 'uuid' })
  decidedById: string;

  @Column({ type: 'timestamptz', default: () => 'now()' })
  decidedAt: Date;
}
