import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { NotificationType } from '../common/enums.js';

@Entity('notifications')
export class Notification {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index()
  @Column({ type: 'uuid' })
  userId: string;

  @Column({ type: 'varchar', length: 40 })
  type: NotificationType;

  @Column({ type: 'varchar', length: 200 })
  title: string;

  @Column({ type: 'text' })
  message: string;

  /** In-app route the notification links to. */
  @Column({ type: 'varchar', length: 300, nullable: true })
  link: string | null;

  /** Makes scheduled reminders idempotent: one row per user and key. */
  @Index({ unique: true, where: 'dedup_key IS NOT NULL' })
  @Column({ type: 'varchar', length: 200, nullable: true })
  dedupKey: string | null;

  @Column({ type: 'boolean', default: false })
  isRead: boolean;

  @Column({ type: 'timestamptz', nullable: true })
  readAt: Date | null;

  @Column({ type: 'varchar', length: 20, nullable: true })
  emailStatus: 'SENT' | 'FAILED' | 'SKIPPED' | null;

  @Index()
  @Column({ type: 'timestamptz', default: () => 'now()' })
  createdAt: Date;
}

/**
 * Append-only audit trail (FR-10.3/10.4, NFR-11). A database trigger rejects
 * UPDATE and DELETE on this table, including for administrators.
 */
@Entity('audit_logs')
@Index(['entityType', 'entityId'])
export class AuditLog {
  @PrimaryGeneratedColumn({ type: 'bigint' })
  id: string;

  @Index()
  @Column({ type: 'uuid', nullable: true })
  actorId: string | null;

  @Column({ type: 'varchar', length: 255, nullable: true })
  actorEmail: string | null;

  /** A human role, or SYSTEM for the automated actor. */
  @Column({ type: 'varchar', length: 20 })
  actorRole: string;

  @Index()
  @Column({ type: 'varchar', length: 60 })
  action: string;

  @Column({ type: 'varchar', length: 60 })
  entityType: string;

  @Column({ type: 'varchar', length: 64, nullable: true })
  entityId: string | null;

  @Column({ type: 'jsonb', nullable: true })
  oldValue: unknown;

  @Column({ type: 'jsonb', nullable: true })
  newValue: unknown;

  @Column({ type: 'text', nullable: true })
  reason: string | null;

  @Column({ type: 'varchar', length: 64, nullable: true })
  ip: string | null;

  @Column({ type: 'varchar', length: 400, nullable: true })
  userAgent: string | null;

  @Index()
  @Column({ type: 'timestamptz', default: () => 'now()' })
  createdAt: Date;
}

@Entity('system_settings')
export class SystemSetting {
  @Column({ type: 'varchar', length: 80, primary: true })
  key: string;

  @Column({ type: 'jsonb' })
  value: unknown;

  @Column({ type: 'timestamptz', default: () => 'now()' })
  updatedAt: Date;

  @Column({ type: 'uuid', nullable: true })
  updatedBy: string | null;
}

/** Execution history of background jobs, for ICT monitoring (NFR-16). */
@Entity('job_runs')
export class JobRun {
  @PrimaryGeneratedColumn({ type: 'bigint' })
  id: string;

  @Index()
  @Column({ type: 'varchar', length: 60 })
  name: string;

  @Column({ type: 'timestamptz', default: () => 'now()' })
  startedAt: Date;

  @Column({ type: 'timestamptz', nullable: true })
  finishedAt: Date | null;

  @Column({ type: 'varchar', length: 20 })
  status: 'RUNNING' | 'SUCCESS' | 'FAILED';

  @Column({ type: 'text', nullable: true })
  details: string | null;
}
