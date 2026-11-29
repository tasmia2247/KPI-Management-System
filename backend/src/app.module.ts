import { Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { ScheduleModule } from '@nestjs/schedule';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AllExceptionsFilter } from './common/http-exception.filter.js';
import { EnvelopeInterceptor, RequestLogInterceptor } from './common/http.js';
import { CoreModule } from './core.module.js';
import { dataSourceOptions } from './database/data-source.js';
import { AuthController } from './modules/auth/auth.controller.js';
import { JwtAuthGuard, RolesGuard } from './modules/auth/guards.js';
import { ResultsService } from './modules/calculation/results.service.js';
import { CyclesController } from './modules/cycles/cycles.controller.js';
import { CyclesService } from './modules/cycles/cycles.service.js';
import { SystemController } from './modules/health/system.controller.js';
import { HrAuditController } from './modules/hr-audit/hr-audit.controller.js';
import { HrAuditService } from './modules/hr-audit/hr-audit.service.js';
import { JobsService } from './modules/jobs/jobs.service.js';
import { LibraryController } from './modules/library/library.controller.js';
import { LibraryService } from './modules/library/library.service.js';
import { MasterDataController } from './modules/master-data/master-data.controller.js';
import { MasterDataService } from './modules/master-data/master-data.service.js';
import { ProgressController } from './modules/progress/progress.controller.js';
import { ProgressService } from './modules/progress/progress.service.js';
import { StorageService } from './modules/progress/storage.service.js';
import { DashboardService } from './modules/reports/dashboard.service.js';
import { ExportService } from './modules/reports/export.service.js';
import { ReportsController } from './modules/reports/reports.controller.js';
import { ReportsService } from './modules/reports/reports.service.js';
import { TaskStateService } from './modules/tasks/task-state.service.js';
import { TasksController } from './modules/tasks/tasks.controller.js';
import { TasksService } from './modules/tasks/tasks.service.js';
import { RbacService } from './modules/users/rbac.service.js';
import { UsersController, UsersService } from './modules/users/users.controller.js';
import { VerificationController } from './modules/verification/verification.controller.js';
import { VerificationService } from './modules/verification/verification.service.js';

/**
 * Application root. Domains are kept in separate folders under `modules/`
 * (identity, master data, library, cycles, tasks, progress, verification,
 * HR audit, calculation, reporting, notifications, jobs) and share the
 * infrastructure exported by CoreModule.
 */
@Module({
  imports: [
    TypeOrmModule.forRoot(dataSourceOptions),
    ScheduleModule.forRoot(),
    // Baseline rate limit; sensitive auth routes tighten it per-route.
    ThrottlerModule.forRoot([{ ttl: 60_000, limit: 300 }]),
    CoreModule,
  ],
  controllers: [
    AuthController,
    UsersController,
    MasterDataController,
    LibraryController,
    CyclesController,
    TasksController,
    ProgressController,
    VerificationController,
    HrAuditController,
    ReportsController,
    SystemController,
  ],
  providers: [
    UsersService,
    RbacService,
    MasterDataService,
    LibraryService,
    CyclesService,
    TaskStateService,
    TasksService,
    StorageService,
    ProgressService,
    VerificationService,
    HrAuditService,
    ResultsService,
    ReportsService,
    ExportService,
    DashboardService,
    JobsService,
    // Guards run in this order: rate limit → authentication → role check.
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
    { provide: APP_INTERCEPTOR, useClass: RequestLogInterceptor },
    { provide: APP_INTERCEPTOR, useClass: EnvelopeInterceptor },
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
  ],
})
export class AppModule {}
