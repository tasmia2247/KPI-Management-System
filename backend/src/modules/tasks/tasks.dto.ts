import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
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
  ValidateNested,
} from 'class-validator';
import { RequestStatus } from '../../common/enums.js';

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const dateMsg = { message: 'Use the date format YYYY-MM-DD' };

export class TaskInputDto {
  /** Present when editing an existing task; absent for a new one. */
  @IsOptional()
  @IsUUID()
  id?: string;

  @IsOptional()
  @ValidateIf((_o, v) => v !== null)
  @IsUUID()
  kpiId?: string | null;

  @IsOptional()
  @ValidateIf((_o, v) => v !== null)
  @IsString()
  @MaxLength(80)
  exceptionCategory?: string | null;

  @IsString()
  @MinLength(3)
  @MaxLength(200)
  title: string;

  @IsOptional()
  @IsString()
  @MaxLength(4000)
  description?: string;

  @Matches(ISO_DATE, dateMsg)
  startDate: string;

  @Matches(ISO_DATE, dateMsg)
  dueDate: string;

  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(100000)
  marks: number;

  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(100)
  weightage: number;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  expectedOutcome?: string;

  @IsOptional()
  @IsBoolean()
  evidenceRequired?: boolean;

  /** Revision only: cancel this task (its weightage must be redistributed). */
  @IsOptional()
  @IsBoolean()
  cancel?: boolean;
}

export class SaveDraftDto {
  @IsArray()
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => TaskInputDto)
  tasks: TaskInputDto[];
}

export class ReviseDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => TaskInputDto)
  tasks: TaskInputDto[];

  @IsString()
  @MinLength(5)
  @MaxLength(1000)
  reason: string;

  @Matches(ISO_DATE, dateMsg)
  effectiveDate: string;
}

export class BulkAssignDto {
  @IsUUID()
  cycleId: string;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @IsUUID('all', { each: true })
  employeeIds: string[];

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => TaskInputDto)
  tasks: TaskInputDto[];

  /** Activate each task set immediately if it totals exactly 100%. */
  @IsOptional()
  @IsBoolean()
  activate?: boolean;
}

export class CarryForwardDto {
  @IsUUID()
  targetCycleId: string;

  /** Required when HR policy is to reassign weightage in the next cycle. */
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(100)
  weightage?: number;
}

export class DecideTaskChangeDto {
  @IsIn([RequestStatus.APPROVED, RequestStatus.REJECTED])
  decision: RequestStatus.APPROVED | RequestStatus.REJECTED;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  comment?: string;
}

/** Employee-authored "other" task under the HR-reserved share. */
export class AddOtherTaskDto {
  @IsUUID()
  kpiId: string;

  @IsString()
  @MinLength(3)
  @MaxLength(200)
  title: string;

  @IsOptional()
  @IsString()
  @MaxLength(4000)
  description?: string;

  @Matches(ISO_DATE, dateMsg)
  startDate: string;

  @Matches(ISO_DATE, dateMsg)
  dueDate: string;
}
