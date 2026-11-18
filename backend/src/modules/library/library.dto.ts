import { PartialType } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsIn,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';
import {
  ChangeRequestType,
  MeasurementType,
  RequestStatus,
} from '../../common/enums.js';

const CODE = /^[A-Za-z0-9_-]{2,30}$/;
const codeMsg = {
  message: 'Code must be 2–30 letters, digits, hyphens or underscores',
};

export class KraDto {
  @Matches(CODE, codeMsg)
  code: string;

  @IsString()
  @MinLength(2)
  @MaxLength(200)
  name: string;

  @IsOptional()
  @IsString()
  @MaxLength(4000)
  description?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @IsUUID('all', { each: true })
  departmentIds?: string[];

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  changeNote?: string;
}
export class UpdateKraDto extends PartialType(KraDto) {}

export class KpiDto {
  @Matches(CODE, codeMsg)
  code: string;

  @IsUUID()
  kraId: string;

  @IsString()
  @MinLength(2)
  @MaxLength(200)
  name: string;

  @IsOptional()
  @IsString()
  @MaxLength(4000)
  description?: string;

  @IsOptional()
  @IsString()
  @MaxLength(4000)
  measurementDefinition?: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  unit?: string;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  target?: string;

  @IsOptional()
  @IsEnum(MeasurementType)
  measurementType?: MeasurementType;

  @IsOptional()
  @IsBoolean()
  evidenceRequired?: boolean;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @IsUUID('all', { each: true })
  departmentIds?: string[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(200)
  @IsUUID('all', { each: true })
  designationIds?: string[];

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  changeNote?: string;
}
export class UpdateKpiDto extends PartialType(KpiDto) {}

export class ChangeRequestDto {
  @IsEnum(ChangeRequestType)
  type: ChangeRequestType;

  /** KRA/KPI being changed; for NEW_KPI, optionally the parent KRA. */
  @IsOptional()
  @IsUUID()
  targetId?: string;

  /** Proposed definition fields (same shape as the KRA/KPI forms). */
  @IsObject()
  payload: Record<string, unknown>;

  @IsString()
  @MinLength(10)
  @MaxLength(2000)
  justification: string;
}

export class DecideRequestDto {
  @IsIn([RequestStatus.APPROVED, RequestStatus.REJECTED])
  decision: RequestStatus.APPROVED | RequestStatus.REJECTED;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  comment?: string;
}
