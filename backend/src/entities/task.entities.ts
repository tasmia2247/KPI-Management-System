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
  EvidenceType,
  RequestStatus,
  TaskOrigin,
  TaskStatus,
  UpdateStatus,
  VerificationDecision,
} from '../common/enums.js';
import { BaseEntity, numeric } from './base.js';
import { EmployeeCycle, EvaluationCycle } from './cycle.entities.js';
import { Kpi, Kra } from './library.entities.js';
import { Employee } from './org.entities.js';

const pct = {
  type: 'numeric',
  precision: 5,
  scale: 2,
  transformer: numeric,
} as const;

@Check('chk_task_weightage', 'weightage > 0 AND weightage <= 100')
@Check('chk_task_marks', 'marks > 0')
@Check('chk_task_baseline', 'baseline_percent BETWEEN 0 AND 100')
@Check('chk_task_verified', 'latest_verified_percent IS NULL OR latest_verified_percent BETWEEN 0 AND 100')
@Check('chk_task_dates', 'start_date <= due_date')
@Entity('tasks')
export class Task extends BaseEntity {
  @Index()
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

  @Index()
  @Column({ type: 'uuid' })
  employeeCycleId: string;

  @ManyToOne(() => EmployeeCycle, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'employee_cycle_id' })
  employeeCycle: Relation<EmployeeCycle>;

  @Column({ type: 'uuid' })
  departmentId: string;

  @Column({ type: 'uuid', nullable: true })
  kraId: string | null;

  @ManyToOne(() => Kra, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'kra_id' })
  kra: Relation<Kra> | null;

  @Column({ type: 'uuid', nullable: true })
  kpiId: string | null;

  @ManyToOne(() => Kpi, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'kpi_id' })
  kpi: Relation<Kpi> | null;

  /** Exact library version the task was assigned against (FR-2.8). */
  @Column({ type: 'int', nullable: true })
  kpiVersion: number | null;

  /** HR-approved exception category when no KPI is linked (FR-4.4). */
  @Column({ type: 'varchar', length: 80, nullable: true })
  exceptionCategory: string | null;

  @Column({ type: 'varchar', length: 200 })
  title: string;

  @Column({ type: 'text', default: '' })
  description: string;

  @Column({ type: 'date' })
  startDate: string;

  /** May fall after the cycle end date: cross-cycle tasks (SRS §5.4). */
  @Column({ type: 'date' })
  dueDate: string;

  @Column({ type: 'numeric', precision: 8, scale: 2, transformer: numeric })
  marks: number;

  @Column(pct)
  weightage: number;

  @Column({ type: 'text', default: '' })
  expectedOutcome: string;

  @Column({ type: 'boolean', default: false })
  evidenceRequired: boolean;

  @Index()
  @Column({ type: 'varchar', length: 30, default: TaskStatus.DRAFT })
  status: TaskStatus;

  /**
   * ASSIGNED = planned by the employee's manager; OTHER = self-added by the
   * employee under the HR-reserved "other tasks" share of the 100% pool.
   */
  @Index()
  @Column({ type: 'varchar', length: 20, default: TaskOrigin.ASSIGNED })
  origin: TaskOrigin;

  @Column({ type: 'int', default: 1 })
  version: number;

  @Column({ type: 'uuid' })
  assignedById: string;

  /** Latest manager-verified cumulative percentage (denormalised). */
  @Column({ ...pct, nullable: true })
  latestVerifiedPercent: number | null;

  /**
   * Cumulative percentage already scored in a previous cycle. Only progress
   * beyond this baseline is scored here, preventing double counting (§5.4).
   */
  @Column({ ...pct, default: 0 })
  baselinePercent: number;

  @Column({ type: 'uuid', nullable: true })
  carriedFromTaskId: string | null;

  @Column({ type: 'text', nullable: true })
  cancelReason: string | null;
}

/** Snapshot of a task definition each time it changes (FR-4.8, FR-4.9). */
@Entity('task_versions')
@Index(['taskId', 'version'], { unique: true })
export class TaskVersion extends BaseEntity {
  @Column({ type: 'uuid' })
  taskId: string;

  @ManyToOne(() => Task, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'task_id' })
  task: Relation<Task>;

  @Column({ type: 'int' })
  version: number;

  @Column({ type: 'jsonb' })
  snapshot: object;

  @Column({ type: 'text', nullable: true })
  reason: string | null;

  @Column({ type: 'date', nullable: true })
  effectiveDate: string | null;
}

/** A revision of an active task set awaiting HR approval (OI-16). */
@Entity('task_change_requests')
export class TaskChangeRequest extends BaseEntity {
  @Index()
  @Column({ type: 'uuid' })
  employeeCycleId: string;

  @ManyToOne(() => EmployeeCycle, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'employee_cycle_id' })
  employeeCycle: Relation<EmployeeCycle>;

  /** The full proposed task list (same shape as a task-set revision). */
  @Column({ type: 'jsonb' })
  payload: Record<string, unknown>[];

  @Column({ type: 'text' })
  reason: string;

  @Column({ type: 'date' })
  effectiveDate: string;

  @Index()
  @Column({ type: 'varchar', length: 20, default: RequestStatus.PENDING })
  status: RequestStatus;

  @Column({ type: 'uuid' })
  requestedById: string;

  @Column({ type: 'uuid', nullable: true })
  reviewedById: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  reviewedAt: Date | null;

  @Column({ type: 'text', nullable: true })
  reviewComment: string | null;
}

/**
 * Weekly cumulative progress. Every resubmission is a new row (version + 1);
 * exactly one row per task and week is current (FR-5.4, §6.1).
 */
@Check('chk_progress_reported_percent', 'reported_percent IS NULL OR reported_percent BETWEEN 0 AND 100')
@Check('chk_progress_verified_percent', 'verified_percent IS NULL OR verified_percent BETWEEN 0 AND 100')
@Entity('progress_updates')
@Index(['taskId', 'weekStart'], { unique: true, where: 'is_current' })
@Index(['taskId', 'weekStart', 'version'], { unique: true })
export class ProgressUpdate extends BaseEntity {
  @Column({ type: 'uuid' })
  taskId: string;

  @ManyToOne(() => Task, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'task_id' })
  task: Relation<Task>;

  @Index()
  @Column({ type: 'uuid' })
  employeeId: string;

  @Index()
  @Column({ type: 'uuid' })
  cycleId: string;

  /** Monday of the reporting week. */
  @Column({ type: 'date' })
  weekStart: string;

  @Column({ type: 'int', default: 1 })
  version: number;

  @Column({ type: 'boolean', default: true })
  isCurrent: boolean;

  /** Employee-reported cumulative completion, 0–100. */
  @Column({ ...pct, nullable: true })
  reportedPercent: number | null;

  @Column({ type: 'text', default: '' })
  remarks: string;

  /** Required when reporting less than the previous verified value (FR-5.5). */
  @Column({ type: 'text', nullable: true })
  decreaseExplanation: string | null;

  @Index()
  @Column({ type: 'varchar', length: 20, default: UpdateStatus.DRAFT })
  status: UpdateStatus;

  @Column({ type: 'timestamptz', nullable: true })
  submittedAt: Date | null;

  @Column({ type: 'boolean', default: false })
  isLate: boolean;

  /** Outcome of the manager's verification (denormalised for listings). */
  @Column({ ...pct, nullable: true })
  verifiedPercent: number | null;

  @Column({ type: 'text', nullable: true })
  managerFeedback: string | null;

  @Column({ type: 'uuid', nullable: true })
  reviewStartedById: string | null;
}

@Entity('evidence')
export class Evidence extends BaseEntity {
  @Index()
  @Column({ type: 'uuid' })
  progressUpdateId: string;

  @ManyToOne(() => ProgressUpdate, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'progress_update_id' })
  progressUpdate: Relation<ProgressUpdate>;

  @Column({ type: 'varchar', length: 10 })
  type: EvidenceType;

  /** Original file name, or a label for a link. */
  @Column({ type: 'varchar', length: 255 })
  name: string;

  @Column({ type: 'varchar', length: 2000, nullable: true })
  url: string | null;

  /** Opaque key in protected storage — never a public URL (§12.2). */
  @Column({ type: 'varchar', length: 300, nullable: true })
  storageKey: string | null;

  @Column({ type: 'varchar', length: 150, nullable: true })
  mimeType: string | null;

  @Column({ type: 'int', nullable: true })
  sizeBytes: number | null;

  @Column({ type: 'varchar', length: 64, nullable: true })
  checksum: string | null;
}

/** Append-only record of each verification decision (FR-6.7). */
@Check('chk_verification_percent', 'verified_percent IS NULL OR verified_percent BETWEEN 0 AND 100')
@Entity('verifications')
export class Verification extends BaseEntity {
  @Index()
  @Column({ type: 'uuid' })
  progressUpdateId: string;

  @ManyToOne(() => ProgressUpdate, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'progress_update_id' })
  progressUpdate: Relation<ProgressUpdate>;

  @Index()
  @Column({ type: 'uuid' })
  taskId: string;

  @Column({ type: 'varchar', length: 20 })
  decision: VerificationDecision;

  @Column({ ...pct, nullable: true })
  reportedPercent: number | null;

  @Column({ ...pct, nullable: true })
  verifiedPercent: number | null;

  @Column({ type: 'text', nullable: true })
  remarks: string | null;

  /** Why the verified value differs from the reported one (FR-6.4). */
  @Column({ type: 'text', nullable: true })
  reason: string | null;

  @Column({ type: 'uuid' })
  verifiedById: string;

  @Column({ type: 'timestamptz', default: () => 'now()' })
  verifiedAt: Date;
}
