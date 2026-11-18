import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Res,
  StreamableFile,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  IsEnum,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
} from 'class-validator';
import type { Response } from 'express';
import { type AuthUser, CurrentUser, Roles } from '../../common/auth.js';
import { DecisionType, Role } from '../../common/enums.js';
import { AuditLogService } from '../audit-log/audit-log.service.js';
import { ResultsService } from '../calculation/results.service.js';
import { DashboardService } from './dashboard.service.js';
import { ExportService } from './export.service.js';
import { ReportsService } from './reports.service.js';

class ReportQueryDto {
  @IsOptional() @IsUUID()
  cycleId?: string;

  @IsOptional() @IsUUID()
  departmentId?: string;

  @IsOptional() @IsUUID()
  employeeId?: string;

  @IsOptional() @IsIn(['organisation', 'department', 'employee'])
  scope?: 'organisation' | 'department' | 'employee';
}

class ExportQueryDto extends ReportQueryDto {
  @IsIn(['xlsx', 'pdf'])
  format: 'xlsx' | 'pdf';
}

class DecisionDto {
  @IsEnum(DecisionType)
  decisionType: DecisionType;

  @IsString()
  @MinLength(5)
  @MaxLength(2000)
  note: string;
}

const RESULT_ROLES = [Role.HR_ADMIN, Role.MANAGEMENT, Role.MANAGER, Role.EMPLOYEE];

@ApiTags('Results, reports and dashboards')
@Controller()
export class ReportsController {
  constructor(
    private readonly reports: ReportsService,
    private readonly exporter: ExportService,
    private readonly results: ResultsService,
    private readonly dashboard: DashboardService,
    private readonly audit: AuditLogService,
  ) {}

  /** Role-specific landing-page summary. */
  @Get('dashboard')
  getDashboard(
    @CurrentUser() user: AuthUser,
    @Query('cycleId', new ParseUUIDPipe({ optional: true })) cycleId?: string,
  ) {
    return this.dashboard.get(user, cycleId);
  }

  // ---- KPI results -------------------------------------------------------

  @Roles(...RESULT_ROLES)
  @Get('results')
  listResults(@CurrentUser() user: AuthUser, @Query() q: ReportQueryDto) {
    return this.results.list(user, q);
  }

  @Roles(...RESULT_ROLES)
  @Get('results/mine')
  myResults(@CurrentUser() user: AuthUser) {
    return this.results.mine(user);
  }

  @Roles(Role.HR_ADMIN, Role.MANAGEMENT)
  @Get('management-decisions')
  decisions(
    @CurrentUser() user: AuthUser,
    @Query('cycleId', new ParseUUIDPipe({ optional: true })) cycleId?: string,
  ) {
    return this.results.listDecisions(user, cycleId);
  }

  @Roles(...RESULT_ROLES)
  @Get('results/:id')
  result(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.results.detail(user, id);
  }

  /** Management only; a decision never changes a score (BR-7). */
  @Roles(Role.MANAGEMENT)
  @Post('results/:id/decisions')
  addDecision(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: DecisionDto,
  ) {
    return this.results.addDecision(user, id, dto.decisionType, dto.note);
  }

  // ---- Reports -----------------------------------------------------------

  @Roles(...RESULT_ROLES)
  @Get('reports')
  available(@CurrentUser() user: AuthUser) {
    return this.reports.available(user);
  }

  @Roles(...RESULT_ROLES)
  @Get('reports/:name')
  report(
    @CurrentUser() user: AuthUser,
    @Param('name') name: string,
    @Query() q: ReportQueryDto,
  ) {
    return this.reports.build(user, name, q);
  }

  /**
   * PDF/Excel export. Built from the same scoped report as the on-screen
   * view, so the exporter's own permissions always apply (FR-9.5).
   */
  @Roles(...RESULT_ROLES)
  @Get('reports/:name/export')
  async export(
    @CurrentUser() user: AuthUser,
    @Param('name') name: string,
    @Query() query: ExportQueryDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { format, ...q } = query;
    const report = await this.reports.build(user, name, q);
    const buffer =
      format === 'xlsx'
        ? await this.exporter.toExcel(report)
        : await this.exporter.toPdf(report);
    await this.audit.log({
      actor: user,
      action: 'REPORT_EXPORTED',
      entityType: 'Report',
      entityId: name,
      newValue: { format, ...q, rows: report.rows.length },
    });
    res.set({
      'Content-Type':
        format === 'xlsx'
          ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
          : 'application/pdf',
      'Content-Disposition': `attachment; filename="${name}-${new Date().toISOString().slice(0, 10)}.${format}"`,
      'Cache-Control': 'private, no-store',
    });
    return new StreamableFile(buffer);
  }
}
