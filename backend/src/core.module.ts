import { Global, Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AccessService } from './common/access.service.js';
import { CacheService } from './common/cache.service.js';
import { env } from './config/env.js';
import { ALL_ENTITIES } from './entities/index.js';
import { AuditLogService } from './modules/audit-log/audit-log.service.js';
import { AuthService } from './modules/auth/auth.service.js';
import { NotificationsService } from './modules/notifications/notifications.service.js';
import { SettingsService } from './modules/settings/settings.service.js';

/**
 * Cross-cutting infrastructure shared by every feature module: repositories,
 * caching, audit trail, notifications, settings, access rules and auth.
 */
@Global()
@Module({
  imports: [
    TypeOrmModule.forFeature(ALL_ENTITIES),
    JwtModule.register({
      secret: env.auth.jwtSecret,
      signOptions: { algorithm: 'HS256', issuer: 'kpi-api' },
      verifyOptions: { algorithms: ['HS256'], issuer: 'kpi-api' },
    }),
  ],
  providers: [
    CacheService,
    AuditLogService,
    SettingsService,
    NotificationsService,
    AccessService,
    AuthService,
  ],
  exports: [
    TypeOrmModule,
    JwtModule,
    CacheService,
    AuditLogService,
    SettingsService,
    NotificationsService,
    AccessService,
    AuthService,
  ],
})
export class CoreModule {}
