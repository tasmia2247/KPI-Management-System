import {
  Column,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  type Relation,
} from 'typeorm';
import { EmploymentStatus } from '../common/enums.js';
import { BaseEntity } from './base.js';

@Entity('departments')
export class Department extends BaseEntity {
  @Index({ unique: true })
  @Column({ type: 'varchar', length: 20 })
  code: string;

  @Index({ unique: true })
  @Column({ type: 'varchar', length: 120 })
  name: string;

  @Column({ type: 'uuid', nullable: true })
  headEmployeeId: string | null;

  @Column({ type: 'boolean', default: true })
  isActive: boolean;
}

@Entity('designations')
@Index(['title', 'departmentId'], { unique: true })
export class Designation extends BaseEntity {
  @Column({ type: 'varchar', length: 120 })
  title: string;

  @Column({ type: 'uuid', nullable: true })
  departmentId: string | null;

  @ManyToOne(() => Department, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'department_id' })
  department: Relation<Department> | null;

  @Column({ type: 'boolean', default: true })
  isActive: boolean;
}

@Entity('employees')
export class Employee extends BaseEntity {
  @Index({ unique: true })
  @Column({ type: 'varchar', length: 30 })
  employeeCode: string;

  @Column({ type: 'varchar', length: 150 })
  fullName: string;

  @Index({ unique: true })
  @Column({ type: 'varchar', length: 255 })
  email: string;

  @Index()
  @Column({ type: 'uuid' })
  departmentId: string;

  @ManyToOne(() => Department, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'department_id' })
  department: Relation<Department>;

  @Column({ type: 'uuid' })
  designationId: string;

  @ManyToOne(() => Designation, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'designation_id' })
  designation: Relation<Designation>;

  /** Reporting (line) manager — the next-level reviewer for this employee. */
  @Index()
  @Column({ type: 'uuid', nullable: true })
  lineManagerId: string | null;

  @ManyToOne(() => Employee, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'line_manager_id' })
  lineManager: Relation<Employee> | null;

  /** HR-designated alternate reviewer (used when the manager cannot verify). */
  @Column({ type: 'uuid', nullable: true })
  alternateReviewerId: string | null;

  @ManyToOne(() => Employee, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'alternate_reviewer_id' })
  alternateReviewer: Relation<Employee> | null;

  @Column({ type: 'varchar', length: 20, default: EmploymentStatus.ACTIVE })
  employmentStatus: EmploymentStatus;

  @Column({ type: 'date', nullable: true })
  joinedOn: string | null;

  @Column({ type: 'boolean', default: true })
  isActive: boolean;
}

/** Effective-dated history of department / designation / manager (OI-6). */
@Entity('employee_history')
export class EmployeeHistory extends BaseEntity {
  @Index()
  @Column({ type: 'uuid' })
  employeeId: string;

  @ManyToOne(() => Employee, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'employee_id' })
  employee: Relation<Employee>;

  @Column({ type: 'uuid' })
  departmentId: string;

  @Column({ type: 'uuid' })
  designationId: string;

  @Column({ type: 'uuid', nullable: true })
  lineManagerId: string | null;

  @Column({ type: 'date' })
  effectiveFrom: string;

  @Column({ type: 'date', nullable: true })
  effectiveTo: string | null;
}

@Entity('responsibilities')
export class Responsibility extends BaseEntity {
  @Index()
  @Column({ type: 'uuid' })
  employeeId: string;

  @ManyToOne(() => Employee, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'employee_id' })
  employee: Relation<Employee>;

  @Column({ type: 'text' })
  description: string;

  @Column({ type: 'date' })
  effectiveFrom: string;

  @Column({ type: 'date', nullable: true })
  effectiveTo: string | null;

  @Column({ type: 'boolean', default: true })
  isActive: boolean;
}
