import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { type AuthUser, CurrentUser, Roles } from '../../common/auth.js';
import { CycleStatus, Role } from '../../common/enums.js';
import { HrAuditService } from '../hr-audit/hr-audit.service.js';
import {
  CopyCycleDto,
  CycleDto,
  ExtensionDto,
  PolicyDto,
  ReasonDto,
  TransitionDto,
  UpdateCycleDto,
} from './cycles.dto.js';
import { CyclesService } from './cycles.service.js';

const NON_ADMIN = [Role.HR_ADMIN, Role.MANAGER, Role.EMPLOYEE, Role.MANAGEMENT];

@ApiTags('Evaluation cycles')
@Controller()
export class CyclesController {
  constructor(
    private readonly service: CyclesService,
    private readonly hrAudit: HrAuditService,
  ) {}

  // ---- Scoring policy ----------------------------------------------------

  @Roles(...NON_ADMIN)
  @Get('scoring-policies')
  policies() {
    return this.service.listPolicies();
  }

  @Roles(...NON_ADMIN)
  @Get('scoring-policies/current')
  currentPolicy() {
    return this.service.currentPolicy();
  }

  /** HR only: Super Admin has no authority over scoring policy (AC-16). */
  @Roles(Role.HR_ADMIN)
  @Post('scoring-policies')
  publishPolicy(@CurrentUser() user: AuthUser, @Body() dto: PolicyDto) {
    return this.service.publishPolicy(user, dto);
  }

  // ---- Cycles ------------------------------------------------------------

  @Get('cycles')
  list(@CurrentUser() user: AuthUser) {
    return this.service.listFor(user);
  }

  @Roles(Role.HR_ADMIN)
  @Post('cycles')
  create(@CurrentUser() user: AuthUser, @Body() dto: CycleDto) {
    return this.service.create(user, dto);
  }

  @Roles(Role.HR_ADMIN)
  @Patch('cycles/:id')
  update(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateCycleDto,
  ) {
    return this.service.update(user, id, dto);
  }

  @Roles(Role.HR_ADMIN)
  @Post('cycles/:id/copy')
  copy(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CopyCycleDto,
  ) {
    return this.service.copy(user, id, dto);
  }

  @Roles(Role.HR_ADMIN)
  @Post('cycles/:id/transition')
  @HttpCode(200)
  async transition(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: TransitionDto,
  ) {
    const cycle = await this.service.transition(user, id, dto.status, dto.reason);
    if (dto.status === CycleStatus.UNDER_EVALUATION) {
      // Entering evaluation runs the automated compliance checks (FR-7.3).
      await this.hrAudit.refreshCompliance(id);
    }
    return cycle;
  }

  @Roles(Role.HR_ADMIN)
  @Post('cycles/:id/apply-current-policy')
  @HttpCode(200)
  applyPolicy(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReasonDto,
  ) {
    return this.service.applyCurrentPolicy(user, id, dto.reason);
  }

  @Roles(Role.HR_ADMIN)
  @Post('cycles/:id/publish-results')
  @HttpCode(200)
  publish(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.publishResults(user, id);
  }

  @Roles(Role.HR_ADMIN)
  @Get('cycles/:id/extensions')
  extensions(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.listExtensions(id);
  }

  @Roles(Role.HR_ADMIN)
  @Post('cycles/:id/extensions')
  createExtension(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ExtensionDto,
  ) {
    return this.service.createExtension(user, id, dto);
  }
}
