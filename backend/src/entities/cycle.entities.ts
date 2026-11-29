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
  AuditStatus,
  CarryForwardPolicy,
  CycleStatus,
  CycleType,
  DepartmentAggregation,
  EvaluationStatus,
  ExtensionType,
  MissingDataPolicy,
  TaskSetStatus,
} from '../common/enums.js';
import { BaseEntity, numeric } from './base.js';
import { Employee } from './org.entities.js';

/**
 * Versioned HR scoring policy. Rows are never edited in place: each change
 * inserts a new version, and cycles keep the version they were opened with,
 * so historical scores stay reproducible (SRS §5, NFR-10, NFR-13).
 */
@Check('chk_policy_weightage', 'min_task_weightage > 0 AND min_task_weightage <= max_task_weightage AND max_task_weightage <= 100')
@Entity('scoring_policies')
export class ScoringPolicy extends BaseEntity {
  @Index({ unique: true })
  @Column({ type: 'int' })
  version: number;

  @Column({ type: 'boolean', default: false })
  isCurrent: boolean;

  @Column({ type: 'varchar', length: 20, default: 'WA-1.0' })
  formulaVersion: string;

  @Column({ type: 'numeric', precision: 5, scale: 2, transformer: numeric })
  minTaskWeightage: number;

  @Column({ type: 'numeric', precision: 5, scale: 2, transformer: numeric })
  maxTaskWeightage: number;

  /** OI-1: marks are informational unless HR approves another formula. */
  @Column({ type: 'boolean', default: false })
  marksAffectScore: boolean;

  @Column({
    type: 'numeric',
    precision: 8,
    scale: 2,
    transformer: numeric,
    nullable: true,
  })
  maxMarksPerTask: number | null;

  /** FR-4.4: tasks must link to an approved KPI unless an exception applies. */
  @Column({ type: 'boolean', default: true })
  requireKpiLink: boolean;

  /**
   * Share of the 100% weightage pool that is reserved for the employee's
   * self-added "other" tasks. Managers assign up to (100 - share)%; the
   * reserved share is split evenly across the employee's OTHER tasks. 0
   * disables the feature.
   */
  @Column({
    type: 'numeric',
    precision: 5,
    scale: 2,
    transformer: numeric,
    default: 0,
  })
  otherTasksShare: number;

  @Column({ type: 'varchar', array: true, default: '{}' })
  exceptionCategories: string[];

  @Column({ type: 'varchar', length: 30, default: MissingDataPolicy.FLAG_ONLY })
  missingDataPolicy: MissingDataPolicy;

  @Column({
    type: 'varchar',
    length: 30,
    default: DepartmentAggregation.SIMPLE_AVERAGE,
  })
  departmentAggregation: DepartmentAggregation;

  @Column({
    type: 'varchar',
    length: 30,
    default: CarryForwardPolicy.REASSIGN_WEIGHTAGE,
  })
  carryForwardPolicy: CarryForwardPolicy;

  /** OI-16: HR approves weightage/target changes once progress has begun. */
  @Column({ type: 'boolean', default: true })
  taskChangeNeedsHrApproval: boolean;

  /** OI-5: employees see their own result after HR publishes it. */
  @Column({ type: 'boolean', default: true })
  employeeCanViewResults: boolean;

  /** Days after the weekly deadline during which a late update is accepted. */
  @Column({ type: 'int', default: 2 })
  lateSubmissionGraceDays: number;

  @Column({ type: 'int', default: 1 })
  roundingDecimals: number;

  @Column({ type: 'text', nullable: true })
  changeReason: string | null;
}

@Check('chk_cycle_dates', 'start_date < end_date')
@Check('chk_cycle_submission_day', 'weekly_submission_day BETWEEN 0 AND 6')
@Entity('evaluation_cycles')
export class EvaluationCycle extends BaseEntity {
  @Index({ unique: true })
  @Column({ type: 'varchar', length: 120 })
  name: string;

  @Column({ type: 'varchar', length: 20 })
  type: CycleType;

  @Column({ type: 'date' })
  startDate: string;

  @Column({ type: 'date' })
  endDate: string;

  @Column({ type: 'date' })
  assignmentDeadline: string;

  /** 0 = Sunday … 6 = Saturday. */
  @Column({ type: 'smallint' })
  weeklySubmissionDay: number;

  @Column({ type: 'date' })
  verificationDeadline: string;

  @Column({ type: 'date' })
  auditDeadline: string;

  @Column({ type: 'date' })
  finalisationDate: string;

  @Index()
  @Column({ type: 'varchar', length: 20, default: CycleStatus.DRAFT })
  status: CycleStatus;

  @Column({ type: 'uuid' })
  policyId: string;

  @ManyToOne(() => ScoringPolicy, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'policy_id' })
  policy: Relation<ScoringPolicy>;

  @Column({ type: 'uuid', nullable: true })
  copiedFromId: string | null;

  @Column({ type: 'boolean', default: false })
  resultsPublished: boolean;

  @Column({ type: 'timestamptz', nullable: true })
  resultsPublishedAt: Date | null;
}

/** HR-authorised extension of an assignment or submission window (FR-3.5). */
@Entity('cycle_extensions')
export class CycleExtension extends BaseEntity {
  @Index()
  @Column({ type: 'uuid' })
  cycleId: string;

  @ManyToOne(() => EvaluationCycle, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'cycle_id' })
  cycle: Relation<EvaluationCycle>;

  @Column({ type: 'varchar', length: 20 })
  type: ExtensionType;

  /** Null = applies to every employee in the cycle. */
  @Column({ type: 'uuid', nullable: true })
  employeeId: string | null;

  /** For SUBMISSION extensions: the reporting week being reopened. */
  @Column({ type: 'date', nullable: true })
  weekStart: string | null;

  @Column({ type: 'date' })
  validUntil: string;

  @Column({ type: 'text' })
  reason: string;
}

/**
 * One employee's participation in one cycle: the task set, its audit state and
 * its evaluation outcome. All per-employee locking hangs off this row.
 */
@Entity('employee_cycles')
@Index(['cycleId', 'employeeId'], { unique: true })
export class EmployeeCycle extends BaseEntity {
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

  /** Department and designation as they were when the set was created. */
  @Index()
  @Column({ type: 'uuid' })
  departmentId: string;

  @Column({ type: 'uuid' })
  designationId: string;

  @Column({ type: 'varchar', length: 20, default: TaskSetStatus.DRAFT })
  taskSetStatus: TaskSetStatus;

  @Column({ type: 'timestamptz', nullable: true })
  activatedAt: Date | null;

  @Column({ type: 'uuid', nullable: true })
  activatedById: string | null;

  @Column({ type: 'varchar', length: 20, default: AuditStatus.PENDING })
  auditStatus: AuditStatus;

  @Column({
    type: 'varchar',
    length: 30,
    default: EvaluationStatus.PENDING_EVALUATION,
  })
  evaluationStatus: EvaluationStatus;

  /** Result of the latest automated compliance check (FR-7.3). */
  @Column({ type: 'jsonb', default: '[]' })
  complianceIssues: ComplianceIssue[];

  @Column({ type: 'timestamptz', nullable: true })
  complianceCheckedAt: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  finalisedAt: Date | null;

  @Column({ type: 'uuid', nullable: true })
  finalisedById: string | null;

  @Column({ type: 'text', nullable: true })
  hrComment: string | null;
}

export interface ComplianceIssue {
  code: string;
  severity: 'ERROR' | 'WARNING';
  message: string;
  taskId?: string;
}
