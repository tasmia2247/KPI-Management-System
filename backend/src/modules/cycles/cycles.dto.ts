import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
} from 'class-validator';
import {
  CarryForwardPolicy,
  CycleStatus,
  CycleType,
  DepartmentAggregation,
  ExtensionType,
  MissingDataPolicy,
} from '../../common/enums.js';

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const dateMsg = { message: 'Use the date format YYYY-MM-DD' };

export class CycleDto {
  @IsString()
  @MinLength(3)
  @MaxLength(120)
  name: string;

  @IsEnum(CycleType)
  type: CycleType;

  @Matches(ISO_DATE, dateMsg)
  startDate: string;

  @Matches(ISO_DATE, dateMsg)
  endDate: string;

  @Matches(ISO_DATE, dateMsg)
  assignmentDeadline: string;

  /** 0 = Sunday … 6 = Saturday */
  @IsInt()
  @Min(0)
  @Max(6)
  weeklySubmissionDay: number;

  @Matches(ISO_DATE, dateMsg)
  verificationDeadline: string;

  @Matches(ISO_DATE, dateMsg)
  auditDeadline: string;

  @Matches(ISO_DATE, dateMsg)
  finalisationDate: string;
}

export class UpdateCycleDto {
  @IsOptional() @IsString() @MinLength(3) @MaxLength(120)
  name?: string;

  @IsOptional() @IsEnum(CycleType)
  type?: CycleType;

  @IsOptional() @Matches(ISO_DATE, dateMsg)
  startDate?: string;

  @IsOptional() @Matches(ISO_DATE, dateMsg)
  endDate?: string;

  @IsOptional() @Matches(ISO_DATE, dateMsg)
  assignmentDeadline?: string;

  @IsOptional() @IsInt() @Min(0) @Max(6)
  weeklySubmissionDay?: number;

  @IsOptional() @Matches(ISO_DATE, dateMsg)
  verificationDeadline?: string;

  @IsOptional() @Matches(ISO_DATE, dateMsg)
  auditDeadline?: string;

  @IsOptional() @Matches(ISO_DATE, dateMsg)
  finalisationDate?: string;

  /** Mandatory once the cycle has been opened (FR-3.8). */
  @IsOptional() @IsString() @MaxLength(1000)
  reason?: string;
}

export class CopyCycleDto {
  @IsString()
  @MinLength(3)
  @MaxLength(120)
  name: string;

  @Matches(ISO_DATE, dateMsg)
  startDate: string;

  @Matches(ISO_DATE, dateMsg)
  endDate: string;
}

export class TransitionDto {
  @IsEnum(CycleStatus)
  status: CycleStatus;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  reason?: string;
}

export class ReasonDto {
  @IsString()
  @MinLength(5)
  @MaxLength(1000)
  reason: string;
}

export class ExtensionDto {
  @IsEnum(ExtensionType)
  type: ExtensionType;

  @IsOptional()
  @ValidateIf((_o, v) => v !== null)
  @IsUUID()
  employeeId?: string | null;

  /** SUBMISSION only: the reporting week (Monday) to reopen; empty = any. */
  @IsOptional()
  @ValidateIf((_o, v) => v !== null)
  @Matches(ISO_DATE, dateMsg)
  weekStart?: string | null;

  @Matches(ISO_DATE, dateMsg)
  validUntil: string;

  @IsString()
  @MinLength(5)
  @MaxLength(1000)
  reason: string;
}

export class PolicyDto {
  @IsNumber({ maxDecimalPlaces: 2 }) @Min(0.01) @Max(100)
  minTaskWeightage: number;

  @IsNumber({ maxDecimalPlaces: 2 }) @Min(0.01) @Max(100)
  maxTaskWeightage: number;

  @IsOptional()
  @ValidateIf((_o, v) => v !== null)
  @IsNumber({ maxDecimalPlaces: 2 }) @Min(1) @Max(100000)
  maxMarksPerTask?: number | null;

  @IsBoolean()
  requireKpiLink: boolean;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(99)
  otherTasksShare?: number;

  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @MaxLength(80, { each: true })
  exceptionCategories: string[];

  @IsEnum(MissingDataPolicy)
  missingDataPolicy: MissingDataPolicy;

  @IsEnum(DepartmentAggregation)
  departmentAggregation: DepartmentAggregation;

  @IsEnum(CarryForwardPolicy)
  carryForwardPolicy: CarryForwardPolicy;

  @IsBoolean()
  taskChangeNeedsHrApproval: boolean;

  @IsBoolean()
  employeeCanViewResults: boolean;

  @IsInt() @Min(0) @Max(14)
  lateSubmissionGraceDays: number;

  @IsString()
  @MinLength(5)
  @MaxLength(1000)
  changeReason: string;
}
