import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  IsEnum,
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { type AuthUser, CurrentUser, Roles } from '../../common/auth.js';
import { Role, UpdateStatus, VerificationDecision } from '../../common/enums.js';
import { VerificationService } from './verification.service.js';

export class QueueQuery {
  @IsOptional() @IsUUID()
  cycleId?: string;

  @IsOptional() @IsUUID()
  employeeId?: string;

  @IsOptional() @IsUUID()
  taskId?: string;

  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/)
  weekStart?: string;

  @IsOptional() @IsEnum(UpdateStatus)
  status?: UpdateStatus;

  /** `pending` (default) = awaiting verification; `all` = full history. */
  @IsOptional() @IsIn(['pending', 'all'])
  scope?: 'pending' | 'all';
}

export class DecideDto {
  @IsEnum(VerificationDecision)
  decision: VerificationDecision;

  /** Required for REVISED: the percentage the reviewer verifies. */
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100)
  verifiedPercent?: number;

  /** Feedback shown to the employee. Required when sending back. */
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  remarks?: string;

  /** Required for REVISED: why verified differs from reported. */
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  reason?: string;
}

/** Managers verify; HR Admin only as a designated alternate reviewer. */
@ApiTags('Progress verification')
@Roles(Role.MANAGER, Role.HR_ADMIN)
@Controller('verifications')
export class VerificationController {
  constructor(private readonly service: VerificationService) {}

  @Get('queue')
  queue(@CurrentUser() user: AuthUser, @Query() q: QueueQuery) {
    return this.service.queue(user, q);
  }

  @Get('team-summary')
  teamSummary(
    @CurrentUser() user: AuthUser,
    @Query('cycleId', ParseUUIDPipe) cycleId: string,
  ) {
    return this.service.teamSummary(user, cycleId);
  }

  @Post(':updateId/start')
  @HttpCode(200)
  start(
    @CurrentUser() user: AuthUser,
    @Param('updateId', ParseUUIDPipe) updateId: string,
  ) {
    return this.service.startReview(user, updateId);
  }

  @Post(':updateId/decision')
  @HttpCode(200)
  decide(
    @CurrentUser() user: AuthUser,
    @Param('updateId', ParseUUIDPipe) updateId: string,
    @Body() dto: DecideDto,
  ) {
    return this.service.decide(user, updateId, dto);
  }
}
