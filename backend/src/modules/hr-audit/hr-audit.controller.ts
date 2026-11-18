import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseEnumPipe,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { type AuthUser, CurrentUser, Roles } from '../../common/auth.js';
import { AuditStatus, EvaluationStatus, Role } from '../../common/enums.js';
import { HrAuditService } from './hr-audit.service.js';

class ZeroRuleDto {
  @IsUUID()
  taskId: string;

  @IsString()
  @MinLength(10)
  @MaxLength(1000)
  reason: string;
}

export class FinaliseDto {
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  comment?: string;

  /**
   * Tasks HR explicitly scores as zero because no verified progress exists.
   * Only accepted when the scoring policy allows it; each needs a reason.
   */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => ZeroRuleDto)
  zeroRules?: ZeroRuleDto[];
}

export class MarkDto {
  @IsIn([EvaluationStatus.INCOMPLETE, EvaluationStatus.NOT_EVALUATED])
  status: EvaluationStatus.INCOMPLETE | EvaluationStatus.NOT_EVALUATED;

  @IsString()
  @MinLength(10)
  @MaxLength(2000)
  reason: string;
}

class ReturnDto {
  @IsString()
  @MinLength(5)
  @MaxLength(2000)
  comment: string;

  @IsOptional()
  @IsUUID()
  taskId?: string;
}

class ReopenDto {
  @IsString()
  @MinLength(10)
  @MaxLength(2000)
  reason: string;
}

/** HR audit and finalisation — HR Admin only (SRS §4). */
@ApiTags('HR audit')
@Roles(Role.HR_ADMIN)
@Controller('hr-audit')
export class HrAuditController {
  constructor(private readonly service: HrAuditService) {}

  @Get('queue')
  queue(
    @Query('cycleId', ParseUUIDPipe) cycleId: string,
    @Query('departmentId', new ParseUUIDPipe({ optional: true })) departmentId?: string,
    @Query('auditStatus', new ParseEnumPipe(AuditStatus, { optional: true }))
    auditStatus?: AuditStatus,
  ) {
    return this.service.queue(cycleId, departmentId, auditStatus);
  }

  /** Re-runs the automated compliance checks for a cycle. */
  @Post('refresh')
  @HttpCode(200)
  refresh(@Query('cycleId', ParseUUIDPipe) cycleId: string) {
    return this.service.refreshCompliance(cycleId);
  }

  @Get(':id')
  detail(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.detail(id);
  }

  @Post(':id/return')
  @HttpCode(200)
  returnToManager(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReturnDto,
  ) {
    return this.service.returnToManager(user, id, dto.comment.trim(), dto.taskId);
  }

  @Post(':id/finalise')
  @HttpCode(200)
  finalise(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: FinaliseDto,
  ) {
    return this.service.finalise(user, id, dto);
  }

  @Post(':id/mark')
  @HttpCode(200)
  mark(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: MarkDto,
  ) {
    return this.service.mark(user, id, dto);
  }

  @Post(':id/reopen')
  @HttpCode(200)
  reopen(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReopenDto,
  ) {
    return this.service.reopen(user, id, dto.reason.trim());
  }
}
