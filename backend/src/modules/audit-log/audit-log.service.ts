import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Between, type EntityManager, type FindOptionsWhere, Repository } from 'typeorm';
import type { AuthUser } from '../../common/auth.js';
import { Role } from '../../common/enums.js';
import { Page, pageParams } from '../../common/http.js';
import { AuditLog } from '../../entities/index.js';

export interface AuditEntry {
  /** Null = the automated System actor. */
  actor: Pick<AuthUser, 'id' | 'email' | 'role' | 'ip' | 'userAgent'> | null;
  action: string;
  entityType: string;
  entityId?: string | null;
  oldValue?: unknown;
  newValue?: unknown;
  reason?: string | null;
  /** Pass the transaction's manager so the log commits with the change. */
  manager?: EntityManager;
}

export interface AuditLogQuery {
  page?: number;
  pageSize?: number;
  action?: string;
  entityType?: string;
  entityId?: string;
  actorId?: string;
  from?: string;
  to?: string;
}

@Injectable()
export class AuditLogService {
  constructor(
    @InjectRepository(AuditLog) private readonly repo: Repository<AuditLog>,
  ) {}

  /** Appends one entry. The table is insert-only at the database level. */
  async log(entry: AuditEntry): Promise<void> {
    const repo = entry.manager
      ? entry.manager.getRepository(AuditLog)
      : this.repo;
    await repo.insert({
      actorId: entry.actor?.id ?? null,
      actorEmail: entry.actor?.email ?? null,
      actorRole: entry.actor?.role ?? 'SYSTEM',
      action: entry.action,
      entityType: entry.entityType,
      entityId: entry.entityId ?? null,
      oldValue: (entry.oldValue ?? null) as object,
      newValue: (entry.newValue ?? null) as object,
      reason: entry.reason ?? null,
      ip: entry.actor?.ip ?? null,
      userAgent: entry.actor?.userAgent?.slice(0, 400) ?? null,
    });
  }

  /**
   * HR and Super Admin read the full trail; Managers and Employees see only
   * their own action history (SRS §4 permission matrix).
   */
  async search(user: AuthUser, q: AuditLogQuery): Promise<Page<AuditLog>> {
    const { page, pageSize, skip, take } = pageParams(q);
    const where: FindOptionsWhere<AuditLog> = {};
    const fullAccess = [Role.HR_ADMIN, Role.SUPER_ADMIN].includes(user.role);
    if (!fullAccess) where.actorId = user.id;
    else if (q.actorId) where.actorId = q.actorId;
    if (q.action) where.action = q.action;
    if (q.entityType) where.entityType = q.entityType;
    if (q.entityId) where.entityId = q.entityId;
    if (q.from || q.to) {
      where.createdAt = Between(
        new Date(q.from ?? '2000-01-01'),
        q.to ? new Date(`${q.to}T23:59:59.999Z`) : new Date(),
      );
    }
    const [items, total] = await this.repo.findAndCount({
      where,
      order: { id: 'DESC' },
      skip,
      take,
    });
    return new Page(items, total, page, pageSize);
  }

  /** Full trail for one entity (e.g. everything behind a finalised score). */
  forEntity(entityType: string, entityId: string): Promise<AuditLog[]> {
    return this.repo.find({
      where: { entityType, entityId },
      order: { id: 'ASC' },
    });
  }
}

/** Shallow diff used to log only the fields that actually changed. */
export function diff<T extends object>(
  before: T,
  after: Partial<T>,
): { old: Partial<T>; new: Partial<T> } | null {
  const oldV: Partial<T> = {};
  const newV: Partial<T> = {};
  for (const key of Object.keys(after) as (keyof T)[]) {
    if (after[key] === undefined) continue;
    if (JSON.stringify(before[key]) !== JSON.stringify(after[key])) {
      oldV[key] = before[key];
      newV[key] = after[key] as T[keyof T];
    }
  }
  return Object.keys(newV).length ? { old: oldV, new: newV } : null;
}
