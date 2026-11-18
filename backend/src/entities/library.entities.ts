import {
  Column,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  type Relation,
} from 'typeorm';
import {
  ChangeRequestType,
  MeasurementType,
  RequestStatus,
} from '../common/enums.js';
import { BaseEntity } from './base.js';

@Entity('kras')
export class Kra extends BaseEntity {
  @Index({ unique: true })
  @Column({ type: 'varchar', length: 30 })
  code: string;

  @Column({ type: 'varchar', length: 200 })
  name: string;

  @Column({ type: 'text', default: '' })
  description: string;

  /** Advisory department tags that help Managers search (FR-2.2). */
  @Column({ type: 'uuid', array: true, default: '{}' })
  departmentIds: string[];

  @Column({ type: 'int', default: 1 })
  version: number;

  @Column({ type: 'boolean', default: true })
  isActive: boolean;
}

@Entity('kpis')
export class Kpi extends BaseEntity {
  @Index({ unique: true })
  @Column({ type: 'varchar', length: 30 })
  code: string;

  @Index()
  @Column({ type: 'uuid' })
  kraId: string;

  @ManyToOne(() => Kra, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'kra_id' })
  kra: Relation<Kra>;

  @Column({ type: 'varchar', length: 200 })
  name: string;

  @Column({ type: 'text', default: '' })
  description: string;

  @Column({ type: 'text', default: '' })
  measurementDefinition: string;

  @Column({ type: 'varchar', length: 40, default: '%' })
  unit: string;

  /** Target or expected outcome, as worded by HR. */
  @Column({ type: 'varchar', length: 300, default: '' })
  target: string;

  @Column({
    type: 'varchar',
    length: 40,
    default: MeasurementType.PERCENTAGE_HIGHER_BETTER,
  })
  measurementType: MeasurementType;

  @Column({ type: 'boolean', default: false })
  evidenceRequired: boolean;

  /** Advisory tags only — never forces identical KPIs per designation (FR-2.3). */
  @Column({ type: 'uuid', array: true, default: '{}' })
  departmentIds: string[];

  @Column({ type: 'uuid', array: true, default: '{}' })
  designationIds: string[];

  @Column({ type: 'int', default: 1 })
  version: number;

  @Column({ type: 'boolean', default: true })
  isActive: boolean;
}

/** Immutable snapshot of every published KRA/KPI version (FR-2.8). */
@Entity('library_versions')
@Index(['entityType', 'entityId', 'version'], { unique: true })
export class LibraryVersion extends BaseEntity {
  @Column({ type: 'varchar', length: 10 })
  entityType: 'KRA' | 'KPI';

  @Column({ type: 'uuid' })
  entityId: string;

  @Column({ type: 'int' })
  version: number;

  @Column({ type: 'jsonb' })
  snapshot: object;

  @Column({ type: 'varchar', length: 500, nullable: true })
  changeNote: string | null;
}

/** Manager proposal for a new or changed KRA/KPI, decided by HR (FR-2.5). */
@Entity('kpi_change_requests')
export class KpiChangeRequest extends BaseEntity {
  @Column({ type: 'varchar', length: 20 })
  type: ChangeRequestType;

  /** Target KRA/KPI for change requests; parent KRA for NEW_KPI. */
  @Column({ type: 'uuid', nullable: true })
  targetId: string | null;

  @Column({ type: 'jsonb' })
  payload: Record<string, unknown>;

  @Column({ type: 'text' })
  justification: string;

  @Index()
  @Column({ type: 'varchar', length: 20, default: RequestStatus.PENDING })
  status: RequestStatus;

  @Column({ type: 'uuid' })
  requestedById: string;

  @Column({ type: 'uuid', nullable: true })
  requestedDepartmentId: string | null;

  @Column({ type: 'uuid', nullable: true })
  reviewedById: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  reviewedAt: Date | null;

  @Column({ type: 'text', nullable: true })
  reviewComment: string | null;
}
