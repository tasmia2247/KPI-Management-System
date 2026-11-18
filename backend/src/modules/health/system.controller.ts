import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import { IsObject } from 'class-validator';
import { DataSource } from 'typeorm';
import { type AuthUser, CurrentUser, Public, Roles } from '../../common/auth.js';
import { CacheService } from '../../common/cache.service.js';
import { Role } from '../../common/enums.js';
import { env } from '../../config/env.js';
import { type AuditLogQuery, AuditLogService } from '../audit-log/audit-log.service.js';
import { JobsService } from '../jobs/jobs.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { StorageService } from '../progress/storage.service.js';
import { SettingsService } from '../settings/settings.service.js';

class SettingsDto {
  @IsObject()
  settings: Record<string, unknown>;
}

/** Notifications, audit trail, technical settings, health and job control. */
@ApiTags('System')
@Controller()
export class SystemController {
  private readonly startedAt = Date.now();

  constructor(
    private readonly dataSource: DataSource,
    private readonly notifications: NotificationsService,
    private readonly auditLogs: AuditLogService,
    private readonly settings: SettingsService,
    private readonly jobs: JobsService,
    private readonly storage: StorageService,
    private readonly cache: CacheService,
  ) {}

  // ---- Health (NFR-16) ---------------------------------------------------

  /** Liveness/readiness probe for the load balancer. No sensitive detail. */
  @Public()
  @SkipThrottle()
  @Get('health')
  async health() {
    try {
      await this.dataSource.query('SELECT 1');
    } catch {
      throw new ServiceUnavailableException({ code: 'DB_UNAVAILABLE', message: 'Database is not reachable.' });
    }
    return { status: 'ok', uptimeSeconds: Math.round((Date.now() - this.startedAt) / 1000) };
  }

  /** Detailed technical health for the Super Admin. */
  @Roles(Role.SUPER_ADMIN)
  @Get('admin/health')
  async adminHealth() {
    const started = performance.now();
    let database = 'ok';
    let pendingMigrations = false;
    try {
      await this.dataSource.query('SELECT 1');
      pendingMigrations = await this.dataSource.showMigrations();
    } catch (err) {
      database = `error: ${(err as Error).message}`;
    }
    return {
      status: database === 'ok' ? 'ok' : 'degraded',
      environment: env.nodeEnv,
      timezone: env.timezone,
      uptimeSeconds: Math.round((Date.now() - this.startedAt) / 1000),
      database: { status: database, latencyMs: Math.round(performance.now() - started), pendingMigrations },
      evidenceStorage: { writable: await this.storage.check() },
      email: { enabled: this.notifications.emailEnabled, failedDeliveries: await this.notifications.failedEmailCount() },
      cache: this.cache.stats(),
      memoryMb: Math.round(process.memoryUsage().rss / 1024 / 1024),
      jobsEnabled: env.jobsEnabled,
      jobs: await this.jobs.status(),
    };
  }

  /** Manually triggers a background job (idempotent). */
  @Roles(Role.SUPER_ADMIN)
  @Post('admin/jobs/:name/run')
  @HttpCode(200)
  async runJob(@CurrentUser() user: AuthUser, @Param('name') name: string) {
    if (!(name in this.jobs.jobs)) throw new BadRequestException(`Unknown job "${name}"`);
    const run = await this.jobs.run(name);
    await this.auditLogs.log({
      actor: user,
      action: 'JOB_RUN_MANUALLY',
      entityType: 'Job',
      entityId: name,
      newValue: { status: run?.status ?? 'SKIPPED_LOCKED' },
    });
    return run ?? { name, status: 'SKIPPED', details: 'The job is already running.' };
  }

  // ---- Technical settings (Super Admin) ---------------------------------

  @Roles(Role.SUPER_ADMIN)
  @Get('admin/settings')
  getSettings() {
    return this.settings.all();
  }

  @Roles(Role.SUPER_ADMIN)
  @Patch('admin/settings')
  updateSettings(@CurrentUser() user: AuthUser, @Body() dto: SettingsDto) {
    return this.settings.update(user, dto.settings);
  }

  // ---- Audit trail (FR-10.4) --------------------------------------------

  /** HR and Super Admin read everything; others see their own actions. */
  @Roles(Role.HR_ADMIN, Role.SUPER_ADMIN, Role.MANAGER, Role.EMPLOYEE)
  @Get('audit-logs')
  audit(@CurrentUser() user: AuthUser, @Query() q: AuditLogQuery) {
    return this.auditLogs.search(user, q);
  }

  // ---- Notifications (FR-10.1, FR-10.5) ---------------------------------

  @Get('notifications')
  list(
    @CurrentUser() user: AuthUser,
    @Query() q: { page?: number; pageSize?: number; unread?: string },
  ) {
    return this.notifications.list(user, q);
  }

  @SkipThrottle()
  @Get('notifications/unread-count')
  async unread(@CurrentUser() user: AuthUser) {
    return { count: await this.notifications.unreadCount(user) };
  }

  @Post('notifications/read-all')
  @HttpCode(200)
  async readAll(@CurrentUser() user: AuthUser) {
    await this.notifications.markAllRead(user);
    return { done: true };
  }

  @Post('notifications/:id/read')
  @HttpCode(200)
  async read(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    await this.notifications.markRead(user, id);
    return { done: true };
  }
}
